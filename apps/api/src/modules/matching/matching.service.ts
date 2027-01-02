import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { POST_PLATFORM } from '../../common/manual-apply';
import { usersWhoPaused } from '../team/agent-pauses';
import { PrismaService } from '../prisma/prisma.service';
import { homeOf } from '../jobs/only-sponsored';
import { isHome, placeRank } from '../jobs/place-rank';
import { AppState } from '../agents/core/state-machine';
import { AppStatus, skippedUpdate, TOO_OLD } from '../applications/statuses';
import { LlmService } from '../llm/llm.service';
import { LlmError, RouteEntry } from '../llm/llm.types';
import { LlmConfigService } from '../llm/llm-config.service';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import {
  CandidateJob, FALLBACK_MIN_SIM, FALLBACK_REASON, RERANK_DESCRIPTION_CHARS, RERANK_SCHEMA, RERANK_SYSTEM,
  MAX_HOME_POST_AGE_DAYS, MAX_POST_AGE_DAYS, RerankItem, filterCandidates, jobEmbeddingText, parseJsonArray, resumeEmbeddingText, validateRerank, vectorLiteral, windowDays,
} from './matching.logic';
import { buildRulesProfile, roleFit, RulesProfile, scoreByRules } from './rules-match';

/** How many jobs AI scores in one hourly run, closest first. */
export const VECTOR_PREFILTER_LIMIT = 160;
/** Of those, how many places jobs in the user's own country take first. The rest go to the closest matches anywhere. */
export const HOME_PLACES = 120;
export const RERANK_BATCH_SIZE = 8;
/** The small model on the owner's computer loses track of more than a few jobs at once. */
export const SMALL_MODEL_BATCH = 3;
const EMBED_CHUNK = 20;
/** How another model's scores compare with the ones given before. */
export interface ScoreComparison {
  jobs: number;
  /** Fewer than `jobs` when the model left some out. */
  scored: number;
  /** The score from which a job counts as fitting. */
  passes: number;
  averageGap: number;
  /** Jobs that both models let through, or both turned down. */
  sameSide: number;
  /** Jobs only the new model lets through: these would get an application they should not. */
  tooKind: number;
  secondsPerJob: number;
}

/** Longest provider-requested pause we wait out inside one run before stopping with partial progress. */
const MAX_EMBED_RATE_WAIT_MS = 65_000;
const MAX_EMBED_PER_RUN = 400;
/** After this many refusals in a row AI has run out for now: the rest keep their place for the next run. */
const MAX_RERANK_FAILURES = 2;
/** Longer than the slowest run, which the model on the owner's computer does. */
const MATCH_LOCK_SECONDS = 50 * 60;
const MAX_CANDIDATES = 5000;
/** Most matches one rules-only run adds, so a first run does not bury the best ones. */
const RULES_MIN_SCORE = 45;
const MAX_RULES_MATCHES = 100;
/** Sources whose score AI replaces as soon as it is available. */
const PROVISIONAL_SOURCES = ['rules', 'similarity'];
/** Passed by the small model on the owner's computer only: it is too kind to weak jobs, so a stronger one looks again before autopilot applies. */
const LOCAL_SOURCE = 'local';
const DEFAULT_MIN_SCORE = 60;
const SEEN_TTL_SECONDS = 14 * 24 * 3600;
const RUN_COOLDOWN_SECONDS = 10 * 60;
const RESUME_HASH_TTL_SECONDS = 30 * 24 * 3600;

export interface MatchSummary {
  userId: string;
  candidates: number;
  scored: number;
  created: number;
  skipped?: 'locked' | 'no_follows' | 'no_resume' | 'embedding_unavailable' | 'nothing_new';
  llmUnavailable?: boolean;
  /** True when no embedding provider was usable and plain rules scored the jobs instead. */
  byRules?: boolean;
}

export interface ResumeEmbedding {
  model: string;
  literal: string;
  hash: string;
  text: string;
}

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly llmConfig: LlmConfigService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  private runLocked(name: string, ttlSeconds: number, fn: () => Promise<void>) {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, name, ttlSeconds, fn);
  }

  /** Cron: match every user that has a resume. Hourly. */
  @Cron(CronExpression.EVERY_HOUR)
  async runScheduledMatching() {
    await this.runLocked('matching-hourly', 50 * 60, async () => {
      const paused = await usersWhoPaused(this.prisma, 'finder');
      const rows = await this.prisma.resume.findMany({
        where: { type: 'master' },
        distinct: ['userId'],
        select: { userId: true },
      });
      this.logger.log(`Scheduled matching for ${rows.length} user(s)`);
      const results = await this.matchForUsers(rows.map((r) => r.userId).filter((id) => !paused.has(id)));
      const without = results.filter((r) => r.llmUnavailable).length;
      if (without) this.logger.warn(`AI scoring was unavailable for ${without} of ${rows.length} user(s); their jobs wait for the next run`);
    });
  }

  async matchForUsers(userIds: string[]): Promise<MatchSummary[]> {
    const out: MatchSummary[] = [];
    for (const userId of [...new Set(userIds)]) {
      try {
        out.push(await this.matchAndRescore(userId));
      } catch (err: any) {
        this.logger.error(`Matching failed for user ${userId}: ${err.message}`);
      }
    }
    return out;
  }

  /** Finds new matches, then lets AI replace scores that rules or similarity gave. That needs no embeddings, so it also runs after a rules-only match. */
  private async matchAndRescore(userId: string): Promise<MatchSummary> {
    const result = await this.matchForUser(userId);
    if (result.llmUnavailable || result.skipped === 'locked') return result;
    const { unavailable } = await this.scoreUnscoredApplications(userId);
    return unavailable ? { ...result, llmUnavailable: true } : result;
  }

  /** Starts matching in the background after the user changes what they are matched on. */
  matchSoon(userId: string): void {
    void this.matchAndRescore(userId).catch((err: any) => this.logger.error(`Matching failed for user ${userId}: ${err.message}`));
  }

  /** On-demand trigger. Returns false when the user already ran it within the last 10 minutes. */
  async requestRun(userId: string): Promise<boolean> {
    const ok = await this.ephemeral.acquireLock(`matching-run:${userId}`, RUN_COOLDOWN_SECONDS);
    if (!ok) return false;
    void this.matchAndRescore(userId).catch((err: any) => this.logger.error(`On-demand matching failed for ${userId}: ${err.message}`));
    return true;
  }

  // ---- embeddings ----------------------------------------------------

  /** Model we expect new embeddings to come from (head of the embedding route). */
  private async currentEmbedModel(): Promise<string | null> {
    try {
      const route = await this.llmConfig.getEmbedRoute();
      return route?.[0]?.model ?? null;
    } catch {
      return null;
    }
  }

  /** Overridable in tests. */
  sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  /**
   * Embeds jobs whose embedding is missing or was made by a different model than the current one.
   * Uses the user's own AI key when they have one (postings are public, so nothing private is shared through the vectors).
   * Takes them in the order given, up to a limit per run. Returns how many were written. Throws LlmError when no embedding provider is usable.
   */
  async ensureJobEmbeddings(jobIds: string[], userId?: string): Promise<{ embedded: number; model: string | null }> {
    if (!jobIds.length) return { embedded: 0, model: null };
    const current = await this.currentEmbedModel();
    const rows = await this.prisma.$queryRaw<{ id: string; title: string; location: string | null; description: string }[]>`
      SELECT id, title, location, description FROM job_listings
      WHERE id = ANY(${jobIds}) AND (embedding IS NULL OR "embeddingModel" IS DISTINCT FROM ${current})
      ORDER BY array_position(${jobIds}::text[], id)
      LIMIT ${MAX_EMBED_PER_RUN}`;
    if (!rows.length) return { embedded: 0, model: current };

    let embedded = 0;
    let model: string | null = current;
    for (let i = 0; i < rows.length; i += EMBED_CHUNK) {
      const chunk = rows.slice(i, i + EMBED_CHUNK);
      let res: Awaited<ReturnType<LlmService['embed']>>;
      try {
        res = await this.llm.embed(chunk.map(jobEmbeddingText), { userId });
      } catch (err: any) {
        // Per-minute limits: wait once as asked and retry this chunk; otherwise keep what we have.
        const waitMs = err instanceof LlmError && err.kind === 'rate_limit' ? (err.retryAfterMs ?? 60_000) : null;
        if (waitMs !== null && waitMs <= MAX_EMBED_RATE_WAIT_MS) {
          this.logger.log(`Embedding rate-limited; waiting ${Math.round(waitMs / 1000)}s (${embedded}/${rows.length} done)`);
          await this.sleep(waitMs + 500);
          try {
            res = await this.llm.embed(chunk.map(jobEmbeddingText), { userId });
          } catch (err2) {
            if (embedded > 0) break;
            throw err2;
          }
        } else {
          if (embedded > 0) break; // partial progress is still useful for this run
          throw err;
        }
      }
      model = res.model;
      for (let j = 0; j < chunk.length; j++) {
        const lit = vectorLiteral(res.vectors[j]);
        await this.prisma.$executeRaw`UPDATE job_listings SET embedding = ${lit}::vector, "embeddingModel" = ${res.model} WHERE id = ${chunk[j].id}`;
        embedded++;
      }
    }
    return { embedded, model };
  }

  /** Embeds the user's latest master resume if its content or the model changed. Null when there is no usable resume. */
  async ensureResumeEmbedding(userId: string): Promise<ResumeEmbedding | null> {
    const resume = await this.prisma.resume.findFirst({
      where: { userId, type: 'master' },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, contentJson: true },
    });
    if (!resume) return null;
    const content: unknown = resume.contentJson;
    if (content == null) return null;
    const text = resumeEmbeddingText(content);
    if (text.length < 20) return null;
    const hash = createHash('sha256').update(text).digest('hex').slice(0, 16);

    const cacheKey = `resume-emb:${resume.id}`;
    const [stored] = await this.prisma.$queryRaw<{ emb: string | null; model: string | null }[]>`
      SELECT embedding::text AS emb, "embeddingModel" AS model FROM resumes WHERE id = ${resume.id}`;
    const cached = await this.ephemeral.get(cacheKey).catch(() => null);
    const current = await this.currentEmbedModel();
    if (stored?.emb && stored.model && cached === `${hash}:${stored.model}` && (!current || current === stored.model)) {
      return { model: stored.model, literal: stored.emb, hash, text };
    }

    const res = await this.llm.embed([text], { userId });
    const literal = vectorLiteral(res.vectors[0]);
    await this.prisma.$executeRaw`UPDATE resumes SET embedding = ${literal}::vector, "embeddingModel" = ${res.model} WHERE id = ${resume.id}`;
    await this.ephemeral.set(cacheKey, `${hash}:${res.model}`, RESUME_HASH_TTL_SECONDS).catch(() => undefined);
    return { model: res.model, literal, hash, text };
  }

  // ---- matching ------------------------------------------------------

  async matchForUser(userId: string): Promise<MatchSummary> {
    const summary: MatchSummary = { userId, candidates: 0, scored: 0, created: 0 };
    const lockKey = `match-user:${userId}`;
    if (!(await this.ephemeral.acquireLock(lockKey, MATCH_LOCK_SECONDS))) return { ...summary, skipped: 'locked' };
    try {
      return await this.matchLocked(userId, summary);
    } finally {
      await this.ephemeral.releaseLock(lockKey).catch(() => undefined);
    }
  }

  /**
   * Candidate jobs: active listings with no application yet that pass the hard preference filters. A followed company's
   * jobs pass on the follow's own keywords; any other company's only when the title fully fits a role the user wants.
   */
  async findCandidates(userId: string): Promise<CandidateJob[]> {
    const monitors = await this.prisma.careerMonitor.findMany({
      where: { userId, isActive: true },
      select: { companyId: true, keywords: true },
    });
    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId } });
    const wantedRoles = parseJsonArray(prefs?.keywords);
    if (!monitors.length && !wantedRoles.length) return [];
    const home = await homeOf(this.prisma, userId);
    const newest = windowDays(prefs?.postedWithin);
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 3600 * 1000);
    // Titles first: the table holds far more jobs than any user wants, and descriptions are large.
    const followed = new Set(monitors.map((m) => m.companyId));
    const titles = await this.prisma.jobListing.findMany({
      where: {
        isActive: true,
        platform: { not: POST_PLATFORM },
        ...(wantedRoles.length ? {} : { companyId: { in: monitors.map((m) => m.companyId) } }),
        applications: { none: { userId } },
        OR: newest !== null ? [{ postedAt: { gte: daysAgo(newest) } }] : [
          { postedAt: null },
          { postedAt: { gte: daysAgo(MAX_POST_AGE_DAYS) } },
          ...(home.length ? [{ postedAt: { gte: daysAgo(MAX_HOME_POST_AGE_DAYS) }, countries: { hasSome: home } }] : []),
        ],
      },
      select: { id: true, companyId: true, title: true },
      orderBy: { postedAt: { sort: 'desc', nulls: 'last' } },
    });
    const ids = titles.filter((j) => followed.has(j.companyId) || roleFit(j.title, wantedRoles) === 1).slice(0, MAX_CANDIDATES).map((j) => j.id);
    if (!ids.length) return [];
    const jobs = await this.prisma.jobListing.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, companyId: true, title: true, location: true, description: true, postedAt: true,
        sponsorship: true, remote: true, countries: true,
        company: { select: { name: true, sponsorCountries: true } },
      },
      orderBy: { postedAt: { sort: 'desc', nulls: 'last' } },
    });
    const wanted = new Set(ids);
    const inScope = (jobs as CandidateJob[]).filter((j) => wanted.has(j.id));
    return filterCandidates(
      inScope,
      [
        ...monitors.map((m) => ({ companyId: m.companyId, keywords: parseJsonArray(m.keywords) })),
        ...[...new Set(inScope.map((j) => j.companyId))].filter((id) => !followed.has(id)).map((companyId) => ({ companyId, keywords: [] })),
      ],
      {
        excludeCompanies: parseJsonArray(prefs?.excludeCompanies),
        remoteOnly: !!prefs?.remoteOnly,
        locations: parseJsonArray(prefs?.locations),
        abroadIfSponsored: !!prefs?.abroadIfSponsored,
        home,
        excludeKeywords: parseJsonArray(prefs?.excludeKeywords),
        maxYearsRequired: prefs?.maxYearsRequired ?? null,
        graduationYears: Array.isArray(prefs?.graduationYears) ? prefs.graduationYears : [],
        maxPostAgeDays: newest,
      },
    );
  }

  /**
   * Keeps the list fresh: matches nobody acted on leave it once their post is older than the user's "Posted within"
   * setting, and come back when the user widens it. Started, sent and approved applications stay as they are. A post
   * without a date counts from the day it was found.
   */
  async clearOld(userId: string, now = new Date()): Promise<{ cleared: number; restored: number }> {
    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId }, select: { postedWithin: true } });
    const days = windowDays(prefs?.postedWithin);
    const since = new Date(now.getTime() - (days ?? MAX_POST_AGE_DAYS) * 24 * 3600 * 1000);
    const back = await this.prisma.application.updateMany({
      where: { userId, status: AppStatus.SKIPPED, lastError: TOO_OLD, OR: [{ job: { postedAt: { gte: since } } }, { createdAt: { gte: since }, job: { postedAt: null } }] },
      data: { status: AppStatus.MATCHED, stateMachineState: AppState.IDLE, lastError: null },
    });
    if (days === null) return { cleared: 0, restored: back.count };
    const old = await this.prisma.application.updateMany({
      where: {
        userId, status: AppStatus.MATCHED, submitAttemptedAt: null,
        inboxItems: { none: { kind: 'approval', status: 'answered' } },
        OR: [{ job: { postedAt: { lt: since } } }, { createdAt: { lt: since }, job: { postedAt: null } }],
      },
      data: skippedUpdate(TOO_OLD),
    });
    if (old.count || back.count) this.logger.log(`Matches of ${userId}: ${old.count} too old and cleared, ${back.count} back`);
    return { cleared: old.count, restored: back.count };
  }

  private seenKey(userId: string, resumeHash: string, jobId: string) {
    return `match-seen:${userId}:${resumeHash.slice(0, 8)}:${jobId}`;
  }

  private async matchLocked(userId: string, summary: MatchSummary): Promise<MatchSummary> {
    await this.clearOld(userId);
    const candidates = await this.findCandidates(userId);
    summary.candidates = candidates.length;
    if (!candidates.length) return { ...summary, skipped: 'no_follows' };

    let resume: ResumeEmbedding | null;
    try {
      resume = await this.ensureResumeEmbedding(userId);
    } catch (err: any) {
      this.logger.warn(`Resume embedding unavailable for ${userId}: ${err.message}; matching by rules`);
      return this.matchByRules(userId, candidates, summary);
    }
    if (!resume) return { ...summary, skipped: 'no_resume' };

    // Jobs already scored below the threshold for this resume are not re-scored every hour.
    const seenFlags = await this.mapChunked(candidates, 100, async (j) =>
      !!(await this.ephemeral.get(this.seenKey(userId, resume!.hash, j.id)).catch(() => null)));
    const home = await homeOf(this.prisma, userId);
    const fresh = candidates.filter((_, i) => !seenFlags[i]).sort((a, b) => placeRank(a, home) - placeRank(b, home));
    if (!fresh.length) return { ...summary, skipped: 'nothing_new' };

    try {
      await this.ensureJobEmbeddings(fresh.map((j) => j.id), userId);
    } catch (err: any) {
      this.logger.warn(`Job embeddings unavailable: ${err.message}; matching by rules`);
      return this.matchByRules(userId, fresh, summary);
    }

    const ids = fresh.map((j) => j.id);
    const vec = resume.literal;
    const model = resume.model;
    const bySimilarity = await this.prisma.$queryRaw<{ id: string; sim: number }[]>`
      SELECT id, 1 - (embedding <=> ${vec}::vector) AS sim FROM job_listings
      WHERE id = ANY(${ids}) AND "embeddingModel" = ${model}
      ORDER BY embedding <=> ${vec}::vector`;
    if (!bySimilarity.length) return { ...summary, skipped: 'nothing_new' };

    const byId = new Map(fresh.map((j) => [j.id, j]));
    const atHome = bySimilarity.filter((r) => isHome(byId.get(r.id) ?? {}, home)).slice(0, HOME_PLACES);
    const first = new Set(atHome.map((r) => r.id));
    const ranked = [...atHome, ...bySimilarity.filter((r) => !first.has(r.id))].slice(0, VECTOR_PREFILTER_LIMIT);
    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId } });
    const settings = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { minMatchScore: true } });
    const threshold = settings?.minMatchScore ?? DEFAULT_MIN_SCORE;
    const prefsText = this.prefsText(prefs);

    const toCreate: { userId: string; jobId: string; status: string; matchScore: number; matchReason: string; matchSource: string }[] = [];
    const belowThreshold: string[] = [];
    const localSource = await this.localSource(userId);

    let failures = 0;
    for (let i = 0; i < ranked.length && failures < MAX_RERANK_FAILURES; i += RERANK_BATCH_SIZE) {
      const batch = ranked.slice(i, i + RERANK_BATCH_SIZE).filter((r) => byId.has(r.id));
      if (!batch.length) continue;
      let results: (RerankItem & { local: boolean })[] | null = null;
      try {
        results = await this.rerank(userId, resume.text, prefsText, batch.map((r) => byId.get(r.id)!));
        failures = 0;
      } catch (err: any) {
        failures++;
        summary.llmUnavailable = true;
        this.logger.warn(`Rerank unavailable (${err.message}); using similarity fallback for this batch`);
      }
      if (results) {
        for (const r of results) {
          summary.scored++;
          if (r.score >= threshold) {
            toCreate.push({ userId, jobId: r.jobId, status: AppStatus.MATCHED, matchScore: r.score, matchReason: r.reason || 'Matches your resume', matchSource: r.local ? localSource : 'ai' });
          } else {
            belowThreshold.push(r.jobId);
          }
        }
      } else {
        for (const row of batch) {
          // Honest fallback: only strong semantic matches, clearly labelled; the rest retry next cycle.
          if (row.sim >= FALLBACK_MIN_SIM) {
            toCreate.push({ userId, jobId: row.id, status: AppStatus.MATCHED, matchScore: Math.round(row.sim * 100), matchReason: FALLBACK_REASON, matchSource: 'similarity' });
          }
        }
      }
    }

    if (toCreate.length) {
      const res = await this.prisma.application.createMany({ data: toCreate, skipDuplicates: true });
      summary.created = res.count;
    }
    await this.mapChunked(belowThreshold, 100, (jobId) =>
      this.ephemeral.set(this.seenKey(userId, resume!.hash, jobId), '1', SEEN_TTL_SECONDS).catch(() => undefined));
    this.logger.log(`Matching ${userId}: ${candidates.length} candidates, ${summary.scored} scored, ${summary.created} matched`);
    return summary;
  }

  /** Suggestions scored by rules follow the user's current resume and wishes; ones AI scored are left alone. */
  private async refreshRulesMatches(userId: string, profile: RulesProfile): Promise<void> {
    const rows = await this.prisma.application.findMany({
      where: { userId, status: AppStatus.MATCHED, matchSource: 'rules' },
      select: { id: true, matchScore: true, matchReason: true, job: { select: { title: true, description: true } } },
    });
    for (const row of rows) {
      const { score, reason } = scoreByRules(row.job, profile) ?? { score: 0, reason: 'Nothing in this job matches your resume.' };
      if (score === row.matchScore && reason === row.matchReason) continue;
      await this.prisma.application.updateMany({
        where: { id: row.id, userId, status: AppStatus.MATCHED, matchSource: 'rules' },
        data: { matchScore: score, matchReason: reason },
      });
    }
  }

  /** Scores candidates without any AI. These matches are marked 'rules': they always need the user's approval. */
  private async matchByRules(userId: string, candidates: CandidateJob[], summary: MatchSummary): Promise<MatchSummary> {
    const resume = await this.prisma.resume.findFirst({
      where: { userId, type: 'master' },
      orderBy: { updatedAt: 'desc' },
      select: { contentJson: true, rawText: true },
    });
    if (!resume) return { ...summary, skipped: 'no_resume' };
    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId } });
    const settings = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { minMatchScore: true } });
    const threshold = settings?.minMatchScore ?? DEFAULT_MIN_SCORE;
    const profile = buildRulesProfile(resume.contentJson, resume.rawText, parseJsonArray(prefs?.keywords), new Date());
    if (!profile.skills.size && !profile.roles.length) return { ...summary, byRules: true, skipped: 'no_resume' };
    await this.refreshRulesMatches(userId, profile);
    const home = await homeOf(this.prisma, userId);

    const scored = candidates.flatMap((j) => {
      const r = scoreByRules(j, profile);
      return r ? [{ jobId: j.id, place: placeRank(j, home), ...r }] : [];
    });
    // Rules see less than AI does and never lead to an unattended application, so show more and let the user judge.
    const best = scored.filter((r) => r.score >= Math.min(threshold, RULES_MIN_SCORE)).sort((a, b) => a.place - b.place || b.score - a.score).slice(0, MAX_RULES_MATCHES);
    const res = best.length
      ? await this.prisma.application.createMany({
          data: best.map((r) => ({ userId, jobId: r.jobId, status: AppStatus.MATCHED, matchScore: r.score, matchReason: r.reason, matchSource: 'rules' })),
          skipDuplicates: true,
        })
      : { count: 0 };
    this.logger.log(`Matching ${userId} by rules: ${candidates.length} candidates, ${scored.length} scored, ${res.count} matched`);
    return { ...summary, scored: scored.length, created: res.count, byRules: true };
  }

  private prefsText(prefs: any): string {
    return JSON.stringify({
      keywords: parseJsonArray(prefs?.keywords),
      experienceLevel: prefs?.experienceLevel ?? null,
      locations: parseJsonArray(prefs?.locations),
      remoteOnly: !!prefs?.remoteOnly,
      ...(prefs?.abroadIfSponsored ? { alsoAbroad: 'Will move abroad for a job that can sponsor a visa: do not lower the score for such a location.' } : {}),
      workModes: parseJsonArray(prefs?.workModes),
      employmentTypes: parseJsonArray(prefs?.employmentTypes),
      salaryMin: prefs?.salaryMin ?? null,
      preferKeywords: parseJsonArray(prefs?.includeKeywords),
      avoidKeywords: parseJsonArray(prefs?.excludeKeywords),
    });
  }

  /**
   * Scores the user's matched applications that AI has not scored yet: jobs saved or found in the browser rather than
   * discovered through a followed company, and ones scored by rules or similarity while AI was unavailable. Writes only the score and reason; nothing is created or removed, and a
   * job that cannot be scored (no resume, no embedding/LLM provider) stays unscored rather than getting a made-up number.
   */
  async scoreUnscoredApplications(userId: string, limit = 40): Promise<{ scored: number; unavailable?: boolean }> {
    const lockKey = `score-unscored:${userId}`;
    // Long enough for the model on the owner's computer, which takes minutes where the others take seconds.
    if (!(await this.ephemeral.acquireLock(lockKey, 20 * 60))) return { scored: 0 };
    try {
      const localSource = await this.localSource(userId);
      // Asking the small model again would say the same: its passes wait until another one can take them.
      const again = (await this.llm.next(userId, 'job_match'))?.provider === 'ollama' ? PROVISIONAL_SOURCES : [...PROVISIONAL_SOURCES, LOCAL_SOURCE];
      const provisional: Prisma.ApplicationWhereInput[] = [{ matchScore: null }, { matchSource: { in: again } }];
      const threshold = (await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { minMatchScore: true } }))?.minMatchScore ?? DEFAULT_MIN_SCORE;
      const read = (inPlace: Prisma.ApplicationWhereInput, take: number) => this.prisma.application.findMany({
        where: { ...inPlace, userId, status: AppStatus.MATCHED, job: { isActive: true }, OR: provisional },
        // Jobs with no score at all first, then the most promising: a free AI plan may not get through all of them today.
        orderBy: [{ matchScore: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
        take,
        select: {
          id: true,
          job: { select: { id: true, companyId: true, title: true, location: true, description: true, postedAt: true, company: { select: { name: true } } } },
        },
      });
      // The user's own country before the rest: that is where autopilot applies first.
      const home = await homeOf(this.prisma, userId);
      const atHome: Prisma.ApplicationWhereInput = { job: { countries: { hasSome: home } } };
      const first = home.length ? await read({ AND: [atHome] }, limit) : [];
      const apps = first.length < limit ? [...first, ...(await read(home.length ? { NOT: [atHome] } : {}, limit - first.length))] : first;
      if (!apps.length) return { scored: 0 };
      const master = await this.prisma.resume.findFirst({
        where: { userId, type: 'master' },
        orderBy: { updatedAt: 'desc' },
        select: { contentJson: true },
      });
      const resumeText = master?.contentJson == null ? '' : resumeEmbeddingText(master.contentJson);
      if (resumeText.length < 20) return { scored: 0 };
      const prefsText = this.prefsText(await this.prisma.jobPreference.findUnique({ where: { userId } }));
      let scored = 0;
      for (let i = 0; i < apps.length; i += RERANK_BATCH_SIZE) {
        const batch = apps.slice(i, i + RERANK_BATCH_SIZE);
        let results: (RerankItem & { local: boolean })[];
        try {
          results = await this.rerank(userId, resumeText, prefsText, batch.map((a) => a.job as CandidateJob));
        } catch (err: any) {
          this.logger.warn(`Scoring saved jobs unavailable for ${userId}: ${err.message}`);
          return { scored, unavailable: true };
        }
        const byJob = new Map(batch.map((a) => [a.job.id, a.id]));
        for (const r of results) {
          const applicationId = byJob.get(r.jobId);
          if (!applicationId) continue;
          const res = await this.prisma.application.updateMany({
            where: { id: applicationId, userId, status: AppStatus.MATCHED, OR: provisional },
            data: { matchScore: r.score, matchReason: r.reason || 'Matches your resume', matchSource: r.local && r.score >= threshold ? localSource : 'ai' },
          });
          scored += res.count;
        }
      }
      return { scored };
    } finally {
      await this.ephemeral.releaseLock(lockKey).catch(() => undefined);
    }
  }

  /** Scores jobs that already have an AI score once more with another model, and says how far apart they are. Changes nothing. */
  async compareScores(userId: string, entry: RouteEntry, jobs = 12): Promise<ScoreComparison | null> {
    const rows = await this.prisma.application.findMany({
      where: { userId, matchSource: 'ai', matchScore: { not: null } },
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: { matchScore: true, job: { select: { id: true, companyId: true, title: true, location: true, description: true, postedAt: true, company: { select: { name: true } } } } },
    });
    // Spread evenly from the worst to the best, or a model that praises everything would look right.
    const byScore = rows.sort((a, b) => a.matchScore! - b.matchScore!);
    const picked = byScore.length <= jobs ? byScore : Array.from({ length: jobs }, (_, i) => byScore[Math.round((i * (byScore.length - 1)) / (jobs - 1))]);
    const master = await this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { contentJson: true } });
    const resumeText = master?.contentJson == null ? '' : resumeEmbeddingText(master.contentJson);
    if (picked.length < 3 || resumeText.length < 20) return null;
    const [prefs, settings] = await Promise.all([
      this.prisma.jobPreference.findUnique({ where: { userId } }),
      this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { minMatchScore: true } }),
    ]);
    const passes = settings?.minMatchScore ?? DEFAULT_MIN_SCORE;
    const started = Date.now();
    const results: RerankItem[] = [];
    // Shuffled, so that the order does not give the answer away; the same each time, so that models can be compared.
    const asked = [...picked].sort((a, b) => a.job.id.localeCompare(b.job.id));
    for (let i = 0; i < asked.length; i += RERANK_BATCH_SIZE) {
      results.push(...(await this.rerank(userId, resumeText, this.prefsText(prefs), asked.slice(i, i + RERANK_BATCH_SIZE).map((r) => r.job as CandidateJob), [entry])));
    }
    const before = new Map(picked.map((r) => [r.job.id, r.matchScore!]));
    const pairs = results.map((r) => ({ before: before.get(r.jobId)!, now: r.score }));
    return {
      jobs: picked.length, scored: pairs.length, passes,
      averageGap: pairs.length ? Math.round(pairs.reduce((n, p) => n + Math.abs(p.before - p.now), 0) / pairs.length) : 0,
      sameSide: pairs.filter((p) => p.before >= passes === p.now >= passes).length,
      tooKind: pairs.filter((p) => p.before < passes && p.now >= passes).length,
      secondsPerJob: Math.round((Date.now() - started) / 100 / picked.length) / 10,
    };
  }

  /** How a pass by the small local model is kept: provisional, unless the owner uses no other model for scoring. */
  private async localSource(userId: string): Promise<string> {
    return (await this.llm.hasOther(userId, 'job_match', 'ollama')) ? LOCAL_SOURCE : 'ai';
  }

  private async rerank(userId: string, resumeText: string, prefsText: string, jobs: CandidateJob[], route?: RouteEntry[]): Promise<(RerankItem & { local: boolean })[]> {
    const first = route?.[0] ?? (jobs.length > SMALL_MODEL_BATCH ? await this.llm.next(userId, 'job_match') : null);
    if (first?.provider === 'ollama' && jobs.length > SMALL_MODEL_BATCH) {
      const out: (RerankItem & { local: boolean })[] = [];
      for (let i = 0; i < jobs.length; i += SMALL_MODEL_BATCH) out.push(...(await this.rerank(userId, resumeText, prefsText, jobs.slice(i, i + SMALL_MODEL_BATCH), route)));
      return out;
    }
    const payload = jobs.map((j) => ({
      jobId: j.id,
      title: j.title,
      company: j.company.name,
      location: j.location ?? 'unspecified',
      description: (j.description ?? '').slice(0, RERANK_DESCRIPTION_CHARS),
    }));
    const user = `CANDIDATE RESUME:\n${resumeText}\n\nCANDIDATE PREFERENCES (JSON):\n${prefsText}\n\nJOBS (JSON):\n${JSON.stringify(payload)}`;
    let local = false;
    const raw = await this.llm.generateJSON<unknown>('job_match', RERANK_SYSTEM, user, RERANK_SCHEMA as any, { userId, minTimeoutMs: 180_000, onAnswer: (by) => { local = by.provider === 'ollama'; }, ...(route ? { route } : {}) });
    return validateRerank(raw, new Set(jobs.map((j) => j.id))).map((r) => ({ ...r, local }));
  }

  private async mapChunked<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
    const out: R[] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
    }
    return out;
  }
}
