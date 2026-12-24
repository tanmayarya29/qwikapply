import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AppStatus } from '../applications/statuses';
import { LlmService } from '../llm/llm.service';
import { LlmError } from '../llm/llm.types';
import { LlmConfigService } from '../llm/llm-config.service';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import {
  CandidateJob, FALLBACK_MIN_SIM, FALLBACK_REASON, RERANK_DESCRIPTION_CHARS, RERANK_SCHEMA, RERANK_SYSTEM,
  RerankItem, filterCandidates, jobEmbeddingText, parseJsonArray, resumeEmbeddingText, validateRerank, vectorLiteral,
} from './matching.logic';

export const VECTOR_PREFILTER_LIMIT = 40;
export const RERANK_BATCH_SIZE = 8;
const EMBED_CHUNK = 20;
/** Longest provider-requested pause we wait out inside one run before stopping with partial progress. */
const MAX_EMBED_RATE_WAIT_MS = 65_000;
const MAX_EMBED_PER_RUN = 200;
const MAX_CANDIDATES = 2000;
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

  /** Runs `fn` only if this instance wins the lock, so a cron fires once across instances. */
  private async runLocked(name: string, ttlSeconds: number, fn: () => Promise<void>) {
    const got = await this.ephemeral.acquireLock(`cron:${name}`, ttlSeconds);
    if (!got) {
      this.logger.debug(`Cron "${name}" is held by another instance; skipping`);
      return;
    }
    try {
      await fn();
    } catch (err: any) {
      this.logger.error(`Cron "${name}" failed: ${err.message}`);
    }
    // Intentionally NOT released: the TTL (shorter than the interval) stops a slower instance re-running the tick.
  }

  /** Cron: match every user that follows at least one company. Hourly. */
  @Cron(CronExpression.EVERY_HOUR)
  async runScheduledMatching() {
    await this.runLocked('matching-hourly', 50 * 60, async () => {
      const rows = await this.prisma.careerMonitor.findMany({
        where: { isActive: true },
        distinct: ['userId'],
        select: { userId: true },
      });
      this.logger.log(`Scheduled matching for ${rows.length} user(s)`);
      await this.matchForUsers(rows.map((r) => r.userId));
    });
  }

  async matchForUsers(userIds: string[]): Promise<MatchSummary[]> {
    const out: MatchSummary[] = [];
    for (const userId of [...new Set(userIds)]) {
      try {
        out.push(await this.matchForUser(userId));
      } catch (err: any) {
        this.logger.error(`Matching failed for user ${userId}: ${err.message}`);
      }
    }
    return out;
  }

  /** On-demand trigger. Returns false when the user already ran it within the last 10 minutes. */
  async requestRun(userId: string): Promise<boolean> {
    const ok = await this.ephemeral.acquireLock(`matching-run:${userId}`, RUN_COOLDOWN_SECONDS);
    if (!ok) return false;
    void this.matchForUser(userId).catch((err: any) => this.logger.error(`On-demand matching failed for ${userId}: ${err.message}`));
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
   * Returns how many were written. Throws LlmError when no embedding provider is usable.
   */
  async ensureJobEmbeddings(jobIds: string[]): Promise<{ embedded: number; model: string | null }> {
    if (!jobIds.length) return { embedded: 0, model: null };
    const current = await this.currentEmbedModel();
    const rows = await this.prisma.$queryRaw<{ id: string; title: string; location: string | null; description: string }[]>`
      SELECT id, title, location, description FROM job_listings
      WHERE id = ANY(${jobIds}) AND (embedding IS NULL OR "embeddingModel" IS DISTINCT FROM ${current})
      LIMIT ${MAX_EMBED_PER_RUN}`;
    if (!rows.length) return { embedded: 0, model: current };

    let embedded = 0;
    let model: string | null = current;
    for (let i = 0; i < rows.length; i += EMBED_CHUNK) {
      const chunk = rows.slice(i, i + EMBED_CHUNK);
      let res: Awaited<ReturnType<LlmService['embed']>>;
      try {
        res = await this.llm.embed(chunk.map(jobEmbeddingText));
      } catch (err: any) {
        // Per-minute limits: wait once as asked and retry this chunk; otherwise keep what we have.
        const waitMs = err instanceof LlmError && err.kind === 'rate_limit' ? (err.retryAfterMs ?? 60_000) : null;
        if (waitMs !== null && waitMs <= MAX_EMBED_RATE_WAIT_MS) {
          this.logger.log(`Embedding rate-limited; waiting ${Math.round(waitMs / 1000)}s (${embedded}/${rows.length} done)`);
          await this.sleep(waitMs + 500);
          try {
            res = await this.llm.embed(chunk.map(jobEmbeddingText));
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
    if (!(await this.ephemeral.acquireLock(lockKey, 10 * 60))) return { ...summary, skipped: 'locked' };
    try {
      return await this.matchLocked(userId, summary);
    } finally {
      await this.ephemeral.releaseLock(lockKey).catch(() => undefined);
    }
  }

  /** Candidate jobs: active listings of followed companies, no application yet, passing keyword + hard preference filters. */
  async findCandidates(userId: string): Promise<CandidateJob[]> {
    const monitors = await this.prisma.careerMonitor.findMany({
      where: { userId, isActive: true },
      select: { companyId: true, keywords: true },
    });
    if (!monitors.length) return [];
    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId } });
    const since = new Date(Date.now() - 60 * 24 * 3600 * 1000);
    const jobs = await this.prisma.jobListing.findMany({
      where: {
        isActive: true,
        companyId: { in: monitors.map((m) => m.companyId) },
        applications: { none: { userId } },
        OR: [{ postedAt: null }, { postedAt: { gte: since } }],
      },
      select: {
        id: true, companyId: true, title: true, location: true, description: true, postedAt: true,
        company: { select: { name: true } },
      },
      orderBy: { postedAt: { sort: 'desc', nulls: 'last' } },
      take: MAX_CANDIDATES,
    });
    return filterCandidates(
      jobs as CandidateJob[],
      monitors.map((m) => ({ companyId: m.companyId, keywords: parseJsonArray(m.keywords) })),
      {
        excludeCompanies: parseJsonArray(prefs?.excludeCompanies),
        remoteOnly: !!prefs?.remoteOnly,
        locations: parseJsonArray(prefs?.locations),
        excludeKeywords: parseJsonArray(prefs?.excludeKeywords),
        maxYearsRequired: prefs?.maxYearsRequired ?? null,
        graduationYears: Array.isArray(prefs?.graduationYears) ? prefs.graduationYears : [],
      },
    );
  }

  private seenKey(userId: string, resumeHash: string, jobId: string) {
    return `match-seen:${userId}:${resumeHash.slice(0, 8)}:${jobId}`;
  }

  private async matchLocked(userId: string, summary: MatchSummary): Promise<MatchSummary> {
    const candidates = await this.findCandidates(userId);
    summary.candidates = candidates.length;
    if (!candidates.length) return { ...summary, skipped: 'no_follows' };

    let resume: ResumeEmbedding | null;
    try {
      resume = await this.ensureResumeEmbedding(userId);
    } catch (err: any) {
      this.logger.warn(`Resume embedding unavailable for ${userId}: ${err.message}`);
      return { ...summary, skipped: 'embedding_unavailable' };
    }
    if (!resume) return { ...summary, skipped: 'no_resume' };

    // Jobs already scored below the threshold for this resume are not re-scored every hour.
    const seenFlags = await this.mapChunked(candidates, 100, async (j) =>
      !!(await this.ephemeral.get(this.seenKey(userId, resume!.hash, j.id)).catch(() => null)));
    const fresh = candidates.filter((_, i) => !seenFlags[i]);
    if (!fresh.length) return { ...summary, skipped: 'nothing_new' };

    try {
      await this.ensureJobEmbeddings(fresh.map((j) => j.id));
    } catch (err: any) {
      this.logger.warn(`Job embeddings unavailable: ${err.message}`);
      return { ...summary, skipped: 'embedding_unavailable' };
    }

    const ids = fresh.map((j) => j.id);
    const vec = resume.literal;
    const model = resume.model;
    const ranked = await this.prisma.$queryRaw<{ id: string; sim: number }[]>`
      SELECT id, 1 - (embedding <=> ${vec}::vector) AS sim FROM job_listings
      WHERE id = ANY(${ids}) AND "embeddingModel" = ${model}
      ORDER BY embedding <=> ${vec}::vector LIMIT ${VECTOR_PREFILTER_LIMIT}`;
    if (!ranked.length) return { ...summary, skipped: 'nothing_new' };

    const byId = new Map(fresh.map((j) => [j.id, j]));
    const prefs = await this.prisma.jobPreference.findUnique({ where: { userId } });
    const settings = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { minMatchScore: true } });
    const threshold = settings?.minMatchScore ?? DEFAULT_MIN_SCORE;
    const prefsText = this.prefsText(prefs);

    const toCreate: { userId: string; jobId: string; status: string; matchScore: number; matchReason: string }[] = [];
    const belowThreshold: string[] = [];

    for (let i = 0; i < ranked.length; i += RERANK_BATCH_SIZE) {
      const batch = ranked.slice(i, i + RERANK_BATCH_SIZE).filter((r) => byId.has(r.id));
      if (!batch.length) continue;
      let results: RerankItem[] | null = null;
      try {
        results = await this.rerank(userId, resume.text, prefsText, batch.map((r) => byId.get(r.id)!));
      } catch (err: any) {
        summary.llmUnavailable = true;
        this.logger.warn(`Rerank unavailable (${err.message}); using similarity fallback for this batch`);
      }
      if (results) {
        for (const r of results) {
          summary.scored++;
          if (r.score >= threshold) {
            toCreate.push({ userId, jobId: r.jobId, status: AppStatus.MATCHED, matchScore: r.score, matchReason: r.reason || 'Matches your resume' });
          } else {
            belowThreshold.push(r.jobId);
          }
        }
      } else {
        for (const row of batch) {
          // Honest fallback: only strong semantic matches, clearly labelled; the rest retry next cycle.
          if (row.sim >= FALLBACK_MIN_SIM) {
            toCreate.push({ userId, jobId: row.id, status: AppStatus.MATCHED, matchScore: Math.round(row.sim * 100), matchReason: FALLBACK_REASON });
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

  private prefsText(prefs: any): string {
    return JSON.stringify({
      keywords: parseJsonArray(prefs?.keywords),
      experienceLevel: prefs?.experienceLevel ?? null,
      locations: parseJsonArray(prefs?.locations),
      remoteOnly: !!prefs?.remoteOnly,
      workModes: parseJsonArray(prefs?.workModes),
      employmentTypes: parseJsonArray(prefs?.employmentTypes),
      salaryMin: prefs?.salaryMin ?? null,
      preferKeywords: parseJsonArray(prefs?.includeKeywords),
      avoidKeywords: parseJsonArray(prefs?.excludeKeywords),
    });
  }

  /**
   * Scores the user's matched applications that have no score yet (jobs saved or found in the browser rather than
   * discovered through a followed company). Writes only the score and reason; nothing is created or removed, and a
   * job that cannot be scored (no resume, no embedding/LLM provider) stays unscored rather than getting a made-up number.
   */
  async scoreUnscoredApplications(userId: string, limit = 40): Promise<{ scored: number }> {
    const lockKey = `score-unscored:${userId}`;
    if (!(await this.ephemeral.acquireLock(lockKey, 5 * 60))) return { scored: 0 };
    try {
      const apps = await this.prisma.application.findMany({
        where: { userId, status: AppStatus.MATCHED, matchScore: null, job: { isActive: true } },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: {
          id: true,
          job: { select: { id: true, companyId: true, title: true, location: true, description: true, postedAt: true, company: { select: { name: true } } } },
        },
      });
      if (!apps.length) return { scored: 0 };
      let resume: ResumeEmbedding | null;
      try {
        resume = await this.ensureResumeEmbedding(userId);
      } catch (err: any) {
        this.logger.warn(`Resume embedding unavailable for ${userId}: ${err.message}`);
        return { scored: 0 };
      }
      if (!resume) return { scored: 0 };
      const prefsText = this.prefsText(await this.prisma.jobPreference.findUnique({ where: { userId } }));
      let scored = 0;
      for (let i = 0; i < apps.length; i += RERANK_BATCH_SIZE) {
        const batch = apps.slice(i, i + RERANK_BATCH_SIZE);
        let results: RerankItem[];
        try {
          results = await this.rerank(userId, resume.text, prefsText, batch.map((a) => a.job as CandidateJob));
        } catch (err: any) {
          this.logger.warn(`Scoring saved jobs unavailable for ${userId}: ${err.message}`);
          break;
        }
        const byJob = new Map(batch.map((a) => [a.job.id, a.id]));
        for (const r of results) {
          const applicationId = byJob.get(r.jobId);
          if (!applicationId) continue;
          const res = await this.prisma.application.updateMany({
            where: { id: applicationId, userId, status: AppStatus.MATCHED, matchScore: null },
            data: { matchScore: r.score, matchReason: r.reason || 'Matches your resume' },
          });
          scored += res.count;
        }
      }
      return { scored };
    } finally {
      await this.ephemeral.releaseLock(lockKey).catch(() => undefined);
    }
  }

  private async rerank(userId: string, resumeText: string, prefsText: string, jobs: CandidateJob[]): Promise<RerankItem[]> {
    const payload = jobs.map((j) => ({
      jobId: j.id,
      title: j.title,
      company: j.company.name,
      location: j.location ?? 'unspecified',
      description: (j.description ?? '').slice(0, RERANK_DESCRIPTION_CHARS),
    }));
    const user = `CANDIDATE RESUME:\n${resumeText}\n\nCANDIDATE PREFERENCES (JSON):\n${prefsText}\n\nJOBS (JSON):\n${JSON.stringify(payload)}`;
    const raw = await this.llm.generateJSON<unknown>('job_match', RERANK_SYSTEM, user, RERANK_SCHEMA as any, { userId });
    return validateRerank(raw, new Set(jobs.map((j) => j.id)));
  }

  private async mapChunked<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
    const out: R[] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
    }
    return out;
  }
}
