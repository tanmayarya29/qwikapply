import { ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import * as fs from 'fs';
import { assertPublicHttpUrl } from '../../common/security/url-guard';
import { AppState } from '../agents/core/state-machine';
import { QALearnerAgent } from '../agents/specialized/qa-learner.agent';
import { SUBMITTED_FAMILY_STATUSES, SUBMIT_UNCONFIRMED, buildTerminalUpdate } from '../automation/run-outcome';
import { isShownAnswer, mayWrite } from '../automation/answer-drafts';
import { parseLocations, pickResumeFile, resumeCompanies, resumeFileName } from '../automation/ats-runner.service';
import { StorageService } from '../storage/storage.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MatchingService } from '../matching/matching.service';
import { PrismaService } from '../prisma/prisma.service';
import { AppStatus } from '../applications/statuses';
import { type NewAnswer, saveAnswers } from '../profile/saved-answers';
import { isUserOnly, onlyPromises } from '../../common/form-rules/user-only';
import { resumeFacts, resumeSkills } from '../profile/resume-facts';
import { answerPersonal, handsFreeTerms } from '../personal-answers/personal-answers';
import { PersonalAnswersService } from '../personal-answers/personal-answers.service';
import { isExcludedCompany } from '../linkedin-connections/excluded-company';
import { formUrlOf } from '../ats/apply-sites';
import { resolveAnswer } from '../profile/answer-resolver';
import type { ResolverField, ResolverProfile } from '../profile/answer-resolver';
import type { InboxQuestion } from '../inbox/inbox.types';
import { splitChoices } from '../../common/form-rules/multi-choice';
import { AnswerFieldDto } from './dto/extension.dto';
import { LOGIN_WALLED_PLATFORMS, detectPlatform } from './device-token';

export interface TaskResultResponse {
  ok: boolean;
  status: string;
  alreadySubmitted?: boolean;
}

export const REQUIRES_EXTENSION = 'requires_extension';
/** Pending `needs_input` reasons that are safe to auto-fill when the user opens the job URL directly in Chrome. */
export const AUTOFILLABLE_NEEDS_INPUT: string[] = [REQUIRES_EXTENSION, 'captcha', 'fill_failed', 'question_unanswered', 'user_only_questions'];

export interface SavedJob {
  url: string;
  title?: string;
  company?: string;
  location?: string;
  countries?: string[];
  /** A score made in the browser, where the description stayed. */
  fit?: { score: number; reason: string | null };
  note?: string;
}
/** Statuses an extension "submitted" report may move to submitted. */
export const SUBMITTABLE_STATUSES: string[] = [AppStatus.NEEDS_INPUT, AppStatus.MATCHED, AppStatus.QUEUED];

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

@Injectable()
export class ExtensionTasksService {
  private readonly logger = new Logger(ExtensionTasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly matching?: MatchingService,
    @Optional() private readonly personal?: PersonalAnswersService,
    @Optional() private readonly qaLearner?: QALearnerAgent,
  ) {}

  /** Jobs waiting for the user to apply in their own browser. */
  async listTasks(userId: string) {
    const rows = await this.prisma.application.findMany({
      // A recorded submit attempt is never offered again: it may already have gone through.
      where: { userId, status: AppStatus.NEEDS_INPUT, lastError: { in: AUTOFILLABLE_NEEDS_INPUT }, submitAttemptedAt: null },
      orderBy: { updatedAt: 'desc' },
      take: 300,
      select: {
        id: true,
        inboxItems: { where: { kind: 'captcha', status: 'open' }, take: 1, select: { id: true } },
        timeline: { where: { status: 'NEEDS_INPUT', details: { contains: SUBMIT_UNCONFIRMED } }, take: 1, select: { id: true } },
        job: { select: { title: true, url: true, platform: true, externalId: true, company: { select: { name: true, atsBoardToken: true } } } },
      },
    });
    const settings = rows.some((a) => a.inboxItems?.length) ? await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { excludeCompanies: true } }) : null;
    return {
      tasks: rows.map((a) => ({
        applicationId: a.id,
        jobTitle: a.job.title,
        company: a.job.company?.name ?? '',
        url: a.job.url,
        platform: a.job.platform,
        // Waits only for a human check, on a site where Submit may be pressed: the form to open for it. One whose
        // earlier Submit was never confirmed is left out, because it may have arrived.
        checkUrl: a.inboxItems?.length && !a.timeline?.length && !isExcludedCompany(settings?.excludeCompanies, a.job.company?.name ?? '') ? formUrlOf({ ...a.job, boardToken: a.job.company?.atsBoardToken }) : null,
      })),
    };
  }

  /** The resume file the extension should attach for this application (tailored PDF first, else the original). */
  async getResumeFile(userId: string, applicationId: string): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
    if (!this.storage) throw new NotFoundException('File storage is not available');
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId, status: { in: SUBMITTABLE_STATUSES } },
      select: { resumeId: true },
    });
    if (!app) throw new NotFoundException('Application not found');
    const [applicationResume, masters, profile] = await Promise.all([
      app.resumeId ? this.prisma.resume.findFirst({ where: { id: app.resumeId, userId } }) : Promise.resolve(null),
      this.prisma.resume.findMany({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, take: 5 }),
      this.prisma.applicationProfile.findUnique({ where: { userId } }),
    ]);
    const picked = pickResumeFile(applicationResume, masters);
    if (!picked.fileKey) throw new NotFoundException('No resume file is available');
    const ext = (picked.fileKey.match(/\.(pdf|docx?|rtf|txt)$/i)?.[0] ?? '.pdf').toLowerCase();
    const fileName = resumeFileName(profile, ext);
    const tmp = await this.storage.downloadToTempFile(picked.fileKey, fileName);
    try {
      const buffer = await fs.promises.readFile(tmp.path);
      const contentType =
        ext === '.pdf'
          ? 'application/pdf'
          : ext === '.docx'
            ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            : ext === '.doc'
              ? 'application/msword'
              : 'application/octet-stream';
      return { buffer, fileName, contentType };
    } finally {
      await tmp.cleanup();
    }
  }

  async saveAnswers(userId: string, answers: NewAnswer[]) {
    return { saved: await saveAnswers(this.prisma, userId, answers) };
  }

  async answers(userId: string, url: string, fields: AnswerFieldDto[], from: { applicationId?: string; round?: boolean } = {}) {
    const [profile, qa, found, resume, prefs] = await Promise.all([
      this.prisma.applicationProfile.findUnique({ where: { userId } }),
      this.prisma.qAEntry.findMany({ where: { userId, source: { in: ['user', 'resume'] } }, orderBy: { updatedAt: 'desc' }, select: { question: true, answer: true } }),
      this.prisma.application.findFirst({
        where: from.applicationId ? { userId, id: from.applicationId } : { userId, job: { url } },
        select: {
          // What the server worked out before it stopped at the check, and that it got as far as filling the form.
          ...(from.round ? { inboxItems: { where: { kind: 'captcha' }, orderBy: { createdAt: 'desc' as const }, take: 1, select: { payload: true } }, timeline: { where: { status: 'FILLING' }, take: 1, select: { id: true } } } : {}),
          job: { select: { title: true, url: true, platform: true, externalId: true, location: true, countries: true, company: { select: { name: true, atsBoardToken: true } } } },
        },
      }),
      this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { rawText: true, contentJson: true } }),
      this.prisma.jobPreference?.findUnique ? this.prisma.jobPreference.findUnique({ where: { userId }, select: { locations: true } }) : Promise.resolve(null),
    ]);
    // A page that names an application has to be on the site of that job's form.
    const formUrl = found && from.applicationId ? formUrlOf({ ...found.job, boardToken: found.job.company?.atsBoardToken }) : null;
    const app = from.applicationId && (!formUrl || new URL(formUrl).origin !== originOf(url)) ? null : found;
    const rp: ResolverProfile = (profile ?? {}) as ResolverProfile;
    const resumeText = resume ? (resume.rawText?.trim() ? `${resume.rawText}\n${JSON.stringify(resume.contentJson ?? {})}` : JSON.stringify(resume.contentJson ?? {})) : '';
    const ctx = {
      companyName: app?.job?.company?.name ?? null,
      jobLocation: app?.job?.location ?? null,
      jobCountries: app?.job?.countries ?? [],
      resumeText,
      resumeSkills: resumeSkills(resume?.contentJson),
      resumeCompanies: resume ? resumeCompanies(resume.contentJson) : [],
      preferredLocations: parseLocations(prefs?.locations),
      facts: resumeFacts(resume?.contentJson),
    };

    // Only on a form of the user's own application: another page could ask just to collect them. Promises stay with the user.
    const personal = app && this.personal ? await this.personal.context(userId, app.job, profile?.country, [profile?.firstName, profile?.lastName].filter(Boolean).join(' ')) : null;
    const mayAnswerAlone = !!personal?.use.handsFree;
    // A form autopilot had filled already, all of its terms read, and that the user now sends from their own browser.
    const seen = app as { inboxItems?: { payload: unknown }[]; timeline?: unknown[] } | null;
    const asAutopilot = !!from.round && mayAnswerAlone && !!seen?.inboxItems?.length && !!seen.timeline?.length;
    const keptRows = asAutopilot ? (seen!.inboxItems![0].payload as { kept?: unknown } | null)?.kept : null;
    const kept = (Array.isArray(keptRows) ? keptRows : []) as { label: string; value: string }[];
    const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (personal && !asAutopilot) personal.use = { ...personal.use, privacyNotices: false, surveyConsent: false, jobContact: false, noAiInterviews: false, truthful: false, askTerms: false, handsFree: false };

    const answers: { key: string; value: string | null; source: string | null; userOnly: boolean }[] = fields.map((f) => {
      const field: ResolverField = {
        key: f.key,
        label: f.label,
        // Boxes to tick under one question are a list of choices.
        fieldType: f.fieldType === 'checkbox' && (f.options?.length ?? 0) > 2 ? 'select' : f.fieldType,
        required: f.required,
        ...(f.options?.length ? { options: f.options } : {}),
        ...(f.multiple ? { multiple: true } : {}),
      };
      const own = personal ? answerPersonal(field, personal) : null;
      if (own) return { key: f.key, value: own, source: 'qa' as const, userOnly: false };
      const terms = asAutopilot && f.required ? handsFreeTerms(field, personal!) : null;
      if (terms && terms.do !== 'skip') return { key: f.key, value: terms.value, source: 'qa' as const, userOnly: false };
      const had = isUserOnly(f.label, f.key) ? undefined : kept.find((k) => plain(k.label) === plain(f.label));
      if (had && (!f.options?.length || f.options.includes(had.value))) return { key: f.key, value: had.value, source: 'qa' as const, userOnly: false };
      const r = resolveAnswer(field, rp, qa, ctx);
      return { key: f.key, value: r.answer ?? null, source: r.answer ? r.source : null, userOnly: isUserOnly(f.label, f.key) || onlyPromises(field.options, f.label) };
    });

    // What the app wrote or chose for this form while its questions waited in the Inbox.
    if (app && mayAnswerAlone && from.applicationId) {
      const items = await this.prisma.inboxItem.findMany({ where: { userId, applicationId: from.applicationId, kind: 'question' }, orderBy: { createdAt: 'desc' }, take: 5, select: { payload: true } });
      const before = items.flatMap((i) => (i.payload as { questions?: InboxQuestion[] } | null)?.questions ?? []).filter((q) => q.written && q.draft && !q.personal);
      fields.forEach((f, i) => {
        const had = answers[i].value || answers[i].userOnly ? undefined : before.find((q) => plain(q.label) === plain(f.label))?.draft;
        if (had && (!f.options?.length || splitChoices(had).every((c) => f.options!.includes(c)))) answers[i] = { key: f.key, value: had, source: 'ai', userOnly: false };
      });
    }

    // Up to 3 required open questions nobody answered yet, on the user's own application only. The form can be sent
    // without anyone reading it, so this needs the user's "Answer, agree and sign for me" switch, and an answer is
    // dropped when it names a tool, employer or number that is not in the resume or in the user's own answers.
    if (this.qaLearner && app && mayAnswerAlone && resumeText) {
      const corpus = { resume: resumeText, answers: qa.map((e) => `${e.question}\n${e.answer}`).join('\n') };
      const job = { title: app.job.title, company: app.job.company?.name ?? '' };
      const profileFactRe = /\b(?:name|email|phone|mobile|cell|address|city|state|zip|postal|country|linkedin|github|portfolio|website|salary|compensation|ctc|pay|notice|start date|years? of experience|current (?:company|title|role))\b/i;
      const pending = fields
        .map((f, idx) => ({ f, idx }))
        .filter(({ f, idx }) => !answers[idx].value && !answers[idx].userOnly && f.required && (f.fieldType === 'text' || f.fieldType === 'textarea') && f.label.trim().length >= 8 && !profileFactRe.test(f.label) && mayWrite(f))
        .slice(0, 3);
      await Promise.all(
        pending.map(async ({ f, idx }) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const timeout = new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), 6000);
            });
            const lookup = this.qaLearner!.answerQuestion(userId, f.label, f.fieldType).catch(() => null);
            const learned = await Promise.race([lookup, timeout]);
            if (learned && learned.source !== 'needs_human' && learned.confidence >= 0.7 && learned.answer?.trim() && isShownAnswer(learned.answer.trim(), f, corpus, job)) {
              answers[idx] = { key: f.key, value: learned.answer.trim(), source: 'ai', userOnly: false };
            }
          } catch {
            // Non-blocking fallback: leave unanswered so it routes to Inbox without stalling the form.
          } finally {
            if (timer) clearTimeout(timer);
          }
        }),
      );
    }

    return {
      answers,
      profile: {
        firstName: profile?.firstName ?? null,
        lastName: profile?.lastName ?? null,
        email: profile?.email ?? null,
        phone: profile?.phone ?? null,
      },
    };
  }

  async reportResult(
    userId: string,
    applicationId: string,
    outcome: 'submitted' | 'abandoned',
    pageUrl?: string,
  ): Promise<TaskResultResponse> {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId },
      select: {
        id: true,
        status: true,
        matchScore: true,
        matchSource: true,
        matchReason: true,
        submitAttemptedAt: true,
        job: { select: { title: true, url: true, platform: true, company: { select: { name: true } } } },
      },
    });
    if (!app) throw new NotFoundException('Application not found');

    if (outcome === 'abandoned') {
      if (!SUBMITTED_FAMILY_STATUSES.includes(app.status)) {
        await this.timeline(applicationId, 'NOTE', 'Skipped in your browser; still waiting in your Inbox');
      }
      return { ok: true, status: app.status };
    }

    if (SUBMITTED_FAMILY_STATUSES.includes(app.status)) return { ok: true, status: app.status, alreadySubmitted: true };

    // Atomic: only the first caller moves the row; never from a terminal/other state.
    const res = await this.prisma.application.updateMany({
      where: { id: applicationId, userId, status: { in: SUBMITTABLE_STATUSES } },
      data: { ...buildTerminalUpdate({ kind: 'submitted' }, AppState.SUBMITTED) },
    });
    if (res.count === 0) {
      const now = await this.prisma.application.findFirst({ where: { id: applicationId, userId }, select: { status: true } });
      if (now && SUBMITTED_FAMILY_STATUSES.includes(now.status)) return { ok: true, status: now.status, alreadySubmitted: true };
      throw new ConflictException(`Application cannot be marked submitted from status "${now?.status ?? 'unknown'}"`);
    }

    await this.timeline(applicationId, 'SUBMITTED', 'Submitted from your browser' + (pageUrl ? ` (${pageUrl.slice(0, 200)})` : ''));
    await this.prisma.inboxItem.updateMany({
      where: { applicationId, userId, kind: { in: ['login', 'captcha'] }, status: 'open' },
      data: { status: 'answered', resolvedAt: new Date(), response: { acknowledged: true, via: 'extension' } as any },
    });
    await this.notifications.notify(userId, {
      kind: 'applied',
      applicationId,
      title: 'Applied from your browser',
      body: app.job ? `${app.job.title}${app.job.company?.name ? ` at ${app.job.company.name}` : ''}` : undefined,
      link: '/applications',
    });
    return { ok: true, status: 'submitted' };
  }

  /** Adds the job the user has open. */
  async saveJob(userId: string, input: SavedJob) {
    const parsed = await assertPublicHttpUrl(input.url);
    parsed.hash = '';
    const url = parsed.toString();
    const platform = detectPlatform(url);

    let job = await this.prisma.jobListing.findUnique({ where: { url }, include: { company: true } });
    if (!job) {
      const companyName = input.company?.trim() || parsed.hostname.replace(/^www\./, '');
      let company = await this.prisma.company.findFirst({ where: { name: { equals: companyName, mode: 'insensitive' } } });
      if (!company) company = await this.prisma.company.create({ data: { name: companyName } });
      job = await this.prisma.jobListing.upsert({
        where: { url },
        create: { companyId: company.id, title: input.title?.trim() || 'Saved job', url, platform, description: '', location: input.location ?? null, countries: input.countries ?? [] },
        update: {},
        include: { company: true },
      });
    }

    const existing = await this.prisma.application.findUnique({ where: { userId_jobId: { userId, jobId: job.id } } });
    if (existing) return { applicationId: existing.id, created: false, status: existing.status, platform: job.platform };

    let app: Awaited<ReturnType<typeof this.prisma.application.create>>;
    try {
      app = await this.prisma.application.create({ data: { userId, jobId: job.id, status: AppStatus.MATCHED, ...(input.fit ? { matchScore: input.fit.score, matchReason: input.fit.reason, matchSource: 'rules' } : {}) } });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const again = await this.prisma.application.findUnique({ where: { userId_jobId: { userId, jobId: job.id } } });
        if (again) return { applicationId: again.id, created: false, status: again.status, platform: job.platform };
      }
      throw err;
    }
    await this.timeline(app.id, 'MATCHED', input.note ?? 'Saved from your browser');
    // A saved job has no score yet, and autopilot ignores unscored applications: score it in the background.
    if (this.matching && !input.fit) {
      void this.matching.scoreUnscoredApplications(userId).catch((err) => this.logger.warn(`Scoring saved job failed: ${(err as Error).message}`));
    }
    return { applicationId: app.id, created: true, status: app.status, platform: job.platform };
  }

  private async timeline(applicationId: string, status: string, details: string) {
    try {
      await this.prisma.applicationTimeline.create({ data: { applicationId, status, details, automated: false } });
    } catch (err) {
      this.logger.warn(`timeline write failed: ${(err as Error).message}`);
    }
  }
}

export { LOGIN_WALLED_PLATFORMS };
