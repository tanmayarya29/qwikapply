import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Page } from 'playwright';
import { PrismaService } from '../prisma/prisma.service';
import { asJsonObject, parseJsonArray } from '../matching/matching.logic';
import { StorageService } from '../storage/storage.service';
import { screenshotKey } from '../storage/storage-keys';
import { LlmService } from '../llm/llm.service';
import { LlmError } from '../llm/llm.types';
import { withPayPlace } from '../profile/answer-resolver';
import type { ResolverQAEntry } from '../profile/answer-resolver';
import { ApplicationProfileService } from '../profile/application-profile.service';
import type { ApplyField, ApplyPlan, AtsAdapter, AtsJobRef, FilledValue } from '../ats/ats.types';
import type { ConfirmResult } from '../ats/ats.types';
import { AtsRegistry } from '../ats/ats.registry';
import { EDUCATION } from '../ats/ashby.adapter';
import { GmailService } from '../gmail/gmail.service';
import { RunAbort, RunOutcome, SUBMIT_UNCONFIRMED, shortReason } from './run-outcome';
import { ParkApp, ParkingService, SUBMIT_UNCONFIRMED_TEXT } from './parking.service';
import type { InboxQuestion } from '../inbox/inbox.types';
import { notAQuestion } from '../../common/form-rules/question-text';
import { joinChoices, splitChoices } from '../../common/form-rules/multi-choice';
import { PersonalAnswersService } from '../personal-answers/personal-answers.service';
import type { PersonalContext } from '../personal-answers/personal-answers';
import { SubmitGateService } from './submit-gate.service';
import { TelegramCodesService } from '../telegram-inbox/telegram-codes.service';
import { detectCaptchaChallenge, detectLoginWall } from './page-checks';
import { HumanCheckService, type HumanCheckResult } from './human-check.service';
import { resumeFacts, resumeSkills, type ResumeFacts } from '../profile/resume-facts';
import { DRAFT_SCHEMA, WRITE_SYSTEM, checkedAnswer, isSafeAnswer, mayWrite, writePrompt, type Draft } from './answer-drafts';
import {
  FIELD_DECISION_SCHEMA,
  FIELD_DECISION_SYSTEM,
  LlmAnswer,
  acceptLlmAnswers,
  buildFieldDecisionPrompt,
  fileRole,
  formatQa,
  resolveFields,
  fromInboxQuestion,
  toFilledValue,
  toInboxQuestion,
  toPersonalQuestion,
  isUserOnlyField,
  isLlmEligible,
  skipText,
  type AgreedTo,
} from './field-values';
import { questionIdentity } from '../profile/answer-resolver';

export interface AtsApplication extends ParkApp {
  userId: string;
  resumeId?: string | null;
  job: ParkApp['job'] & { description: string; location?: string | null; countries?: string[]; externalId?: string | null };
}

export interface AtsRunInput {
  application: AtsApplication;
  adapter: AtsAdapter;
  ref: AtsJobRef;
  /** Started explicitly by the user ("apply now"): skips the approval gate, still honors dryRun. */
  userInitiated: boolean;
  /** Opens a fresh page in the run's browser context; the caller tracks it and closes it in `finally`. */
  newPage: () => Promise<Page>;
  /** Records the attempt in the DB BEFORE the irreversible submit click (same hook the generic path uses). */
  markSubmitAttempt: () => Promise<void>;
  timeline: (status: string, details?: string, metadata?: Record<string, unknown>) => Promise<unknown>;
  emit: (status: string, message: string) => void;
  /** Wall-clock budget for the whole run (ms) and when the run started (epoch ms). Checked between steps. */
  budgetMs?: number;
  startedAt?: number;
  /** Filled in by the runner for the run summary. */
  stats: { fieldsTotal: number; fieldsFilled: number };
}

/** How long a run waits for the emailed security code (further bounded by the run budget). */
export const SECURITY_CODE_WAIT_MS = 3 * 60_000;
/** A person needs longer than a mailbox, and is asked only once the email should have arrived. */
const ASK_USER_AFTER_MS = 40_000;
const USER_CODE_WAIT_MS = 6 * 60_000;
/** A form's questions seldom change within this time, and the resume seldom does. */
const KEEP_ANSWERS_MS = 7 * 24 * 3600_000;
interface KeptAnswer { key: string; label: string; value: string; written?: boolean }
/** Reason recorded on the Inbox item. The run itself parks as submit_unconfirmed (see parkSecurityCode). */
export const SECURITY_CODE_REASON = 'security_code';
export const SECURITY_CODE_TITLE = 'Enter the security code Greenhouse emailed you';

const isDocumentKey = (key?: string | null): key is string =>
  !!key && !/^https?:/i.test(key) && /\.(pdf|docx?)$/i.test(key);

/**
 * ServerRunner: applies through a known ATS adapter (Greenhouse / Lever / Ashby) using a deterministic
 * plan -> decide -> fill -> approve -> submit -> confirm flow. Nothing is typed before every required
 * field has a decided value, so a parked run never leaves a half-filled form. Anything needing the user becomes an
 * Inbox item (via ParkingService) and the run ends. Only an emailed code or a CAPTCHA picture, which would be useless
 * later, keeps the form open for the user's answer on Telegram, for a few minutes.
 * Every park is a thrown RunAbort; success returns `{ kind: 'submitted' }`.
 */
@Injectable()
export class AtsRunnerService {
  private readonly logger = new Logger('AtsRunner');

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AtsRegistry,
    private readonly profiles: ApplicationProfileService,
    private readonly llm: LlmService,
    private readonly storage: StorageService,
    private readonly parking: ParkingService,
    private readonly gate: SubmitGateService,
    @Optional() private readonly gmail?: GmailService,
    @Optional() private readonly personal?: PersonalAnswersService,
    @Optional() private readonly telegramCodes?: TelegramCodesService,
    @Optional() private readonly humanCheck?: HumanCheckService,
  ) {}

  /** The adapter + posting reference for a job URL, or null when the generic page loop must handle it. */
  resolveTarget(
    url: string,
    externalId?: string | null,
    known?: { platform?: string | null; atsProvider?: string | null; atsBoardToken?: string | null },
  ): { adapter: AtsAdapter; ref: AtsJobRef } | null {
    const adapter = this.registry.forUrl(url);
    if (adapter) {
      const parsed = adapter.parseUrl(url);
      const jobId = parsed?.jobId ?? externalId ?? undefined;
      if (parsed && jobId) return { adapter, ref: { ats: adapter.id, boardToken: parsed.boardToken, jobId } };
    }
    // Custom career domains (e.g. rubrik.com/...?gh_jid=123) hide the ATS in the URL, but discovery
    // already recorded the company's board and the posting id: use those.
    const ats = known?.atsProvider ?? known?.platform ?? null;
    if (ats && known?.atsBoardToken && externalId) {
      const byId = this.registry.all().find((a) => a.id === ats);
      if (byId) return { adapter: byId, ref: { ats: byId.id, boardToken: known.atsBoardToken, jobId: externalId } };
    }
    return null;
  }

  /**
   * Required questions only the user may answer, read before anything is spent on the job (AI, a browser page). Ashby
   * shows its questions only on the page itself. Any problem here means "none known": the run finds out for itself.
   */
  async onlyYouQuestions(
    adapter: AtsAdapter,
    ref: AtsJobRef,
    newPage: () => Promise<Page>,
    who: { userId: string; job?: { location?: string | null; countries?: string[]; company?: { name: string } | null } | null },
  ): Promise<{ onPage: string[]; ask: InboxQuestion[]; skip?: { reason: string; text: string } }> {
    try {
      let plan = await adapter.plan(ref);
      if (adapter.id === 'ashby' && adapter.discoverFields) {
        const page = await newPage();
        await page.goto(plan.applyUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        plan = await adapter.discoverFields(page, plan);
      }
      const ctx = await this.personalContext(who.userId, who.job);
      const { userOnly, personal, skip } = resolveFields(plan.fields.filter((f) => f.fieldType !== 'file' && isUserOnlyField(f)), {}, [], null, undefined, ctx);
      if (skip) return { onPage: [], ask: [], skip: { reason: skip.why, text: skipText(skip) } };
      return { onPage: userOnly.map((f) => f.label || f.key), ask: personal.map((f) => toPersonalQuestion(f, ctx!)) };
    } catch (err: any) {
      this.logger.warn(`Could not read the ${adapter.id} form ahead of the run: ${err?.message ?? err}`);
      return { onPage: [], ask: [] };
    }
  }

  /** The user's own work permit, legal and personal answers, as far as they allow their use. */
  private async personalContext(userId: string, job?: { location?: string | null; countries?: string[]; company?: { name: string } | null } | null): Promise<PersonalContext | null> {
    if (!this.personal) return null;
    const profile = await this.profiles.get(userId);
    return this.personal.context(userId, job, profile?.country, [profile?.firstName, profile?.lastName].filter(Boolean).join(' '));
  }

  async run(input: AtsRunInput): Promise<RunOutcome> {
    const { application: app, adapter, ref } = input;
    const userId = app.userId;
    const label = `${app.job.title} at ${app.job.company.name}`;
    let cleanupResume: (() => Promise<void>) | null = null;
    let page: Page | undefined;
    /** What was worked out for this form, so another try after a CAPTCHA starts from it. */
    let kept: KeptAnswer[] = [];

    /** Between-step budget check: over budget parks needs_input/timeout (finalizeOutcome makes it submit_unconfirmed if the marker is set). */
    const checkBudget = () => {
      if (input.budgetMs === undefined || input.startedAt === undefined) return;
      if (Date.now() - input.startedAt > input.budgetMs) {
        this.logger.warn(`Run budget (${input.budgetMs}ms) exceeded for ${app.id}`);
        throw new RunAbort({ kind: 'needs_input', reason: 'timeout' });
      }
    };

    try {
      // a. plan, open the apply page, complete the field list from the DOM when the adapter needs it
      input.emit('NAVIGATING', `Opening the ${adapter.id} application form...`);
      checkBudget();
      let plan: ApplyPlan = await adapter.plan(ref);
      await input.timeline('NAVIGATING', `Planned ${plan.fields.length} fields on ${adapter.id}; opening ${plan.applyUrl}`);

      checkBudget();
      page = await input.newPage();
      await page.goto(plan.applyUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      // ATS forms are client-side apps: widgets (e.g. Greenhouse's resume uploader) only work once their
      // scripts have loaded. Bounded: some pages never go fully idle.
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);

      if (await detectLoginWall(page)) throw await this.parking.parkRequiresExtension(userId, app);
      await this.passCaptcha(input, page, kept);

      if (adapter.discoverFields) plan = await adapter.discoverFields(page, plan);
      input.stats.fieldsTotal = plan.fields.length;
      if (plan.fields.length === 0) {
        throw new RunAbort({ kind: 'failed', reason: 'form_not_found' });
      }

      checkBudget();
      // b. decide every value BEFORE touching the form
      input.emit('FILLING', 'Deciding answers...');
      const { values, resumeCleanup, personalKeys, agreed, written, fromAi } = await this.decideValues(input, plan);
      cleanupResume = resumeCleanup;
      kept = plan.fields.flatMap((f) => {
        const value = fromAi.includes(f.key) ? values.find((v) => v.key === f.key)?.value : undefined;
        return typeof value === 'string' ? [{ key: f.key, label: f.label, value, ...(written.includes(f.key) ? { written: true } : {}) }] : [];
      });

      // c. fill
      checkBudget();
      input.emit('FILLING', 'Filling the application form...');
      const report = await adapter.fill(page, plan, values);
      input.stats.fieldsFilled = report.filled.length;
      await input.timeline(
        'FILLING',
        JSON.stringify({ message: `Filled ${report.filled.length}/${values.length} fields`, filled: report.filled, failed: report.failed }),
      );
      const requiredByKey = new Map(plan.fields.filter((f) => f.required).map((f) => [f.key, f]));
      const requiredFailed = report.failed.filter((x) => requiredByKey.has(x.key));
      if (requiredFailed.length > 0) {
        const labels = requiredFailed.map((x) => requiredByKey.get(x.key)!.label);
        throw await this.parking.parkInfo(userId, app, 'fill_failed', {
          title: `Couldn't fill ${labels.length} required field${labels.length === 1 ? '' : 's'}: ${labels.slice(0, 4).join(', ')}${labels.length > 4 ? '...' : ''}`,
          body: `We could not fill: ${labels.join(', ')}. Nothing was submitted.`,
          payload: { fields: requiredFailed.map((x) => ({ key: x.key, label: requiredByKey.get(x.key)!.label, error: shortReason(x.error) })) },
        });
      }

      checkBudget();
      // d. dry run / approval gate: never click submit unless allowed (parks, never waits)
      const preview = buildSubmissionPreview(plan, values, report.filled, personalKeys, agreed, written);
      await this.gate.assertMaySubmit(app, { site: plan.applyUrl, userInitiated: input.userInitiated, filledCount: report.filled.length, preview });

      // e. submit. A captcha is only ever answered by the user.
      checkBudget(); // last chance: after the marker is set the click and confirm always run to completion
      await this.passCaptcha(input, page, kept);

      input.emit('SUBMITTING', 'Submitting the application...');
      await input.markSubmitAttempt(); // persisted BEFORE the irreversible click
      const submitStartedAt = new Date();
      try {
        await adapter.submit(page);
      } catch (err: any) {
        // We cannot know whether the click landed: never re-click; the attempt marker stays set.
        this.logger.warn(`Submit threw for ${app.id}: ${err?.message ?? err}`);
        throw await this.parking.parkInfo(userId, app, 'submit_unconfirmed', {
          title: SUBMIT_UNCONFIRMED_TEXT,
          payload: { error: shortReason(err) },
        });
      }
      await input.timeline('SUBMITTING', 'Final submission button clicked');

      // The challenge holds the submission back until it is answered; the site then sends the form itself.
      await this.passCaptcha(input, page, kept, { submitNotSent: true });

      let result = await adapter.confirm(page);
      if (result.status === 'security_code') {
        // The site emailed a code and the application is NOT complete until it is entered. The submit click is
        // already in flight (marker set): never click it again; only enter the code in the challenge.
        result = await this.resolveSecurityCode(input, page, submitStartedAt, label);
      }
      // A picture challenge can open seconds after the click, and it holds the submission back.
      for (let i = 0; i < 3 && result.status === 'unknown' && (await this.passCaptcha(input, page, kept, { submitNotSent: true })); i++) {
        result = await adapter.confirm(page);
      }
      if (result.status === 'submitted') {
        // The submit is confirmed: a failing bookkeeping write must never undo it.
        try {
          await input.timeline('SUBMITTED', `Application submitted via ${adapter.id}`, { submittedAnswers: preview });
          input.emit('SUCCESS', 'Application submitted successfully!');
        } catch (err: any) {
          this.logger.warn(`Post-confirm bookkeeping failed for ${app.id} (${err?.message ?? err}); keeping the submitted outcome`);
        }
        return { kind: 'submitted' };
      }
      if (result.status === 'error') {
        // Field-level validation errors were still showing after the deadline. We still cannot PROVE the POST
        // never went out, so submitAttemptedAt is KEPT (no submitNotSent): a later retry needs an explicit
        // user "apply now" with force (allowed only for rows parked as submit_rejected / submit_unconfirmed).
        const messages = (result.messages ?? []).map((m) => shortReason(m, 160)).filter(Boolean);
        throw await this.parking.parkInfo(userId, app, 'submit_rejected', {
          title: `The site rejected the application: ${label}`,
          body: messages.length ? messages.join('; ') : 'The site reported errors on the form.',
          payload: { messages },
        });
      }
      throw await this.parking.parkInfo(userId, app, 'submit_unconfirmed', {
        title: SUBMIT_UNCONFIRMED_TEXT,
        payload: { messages: result.messages ?? [] },
      });
    } catch (err) {
      // Every throw out of the run body is a failure or a park (success returns above), so the page is
      // captured here, before the caller closes it. Never after a confirmed submission.
      if (page) await this.captureFailureScreenshot(input, page);
      throw err;
    } finally {
      await cleanupResume?.().catch(() => undefined);
    }
  }

  /** True when a challenge was up and the user answered it from its picture; parks the run when they did not. */
  private async passCaptcha(input: AtsRunInput, page: Page, kept: KeptAnswer[], extra: { submitNotSent?: boolean } = {}): Promise<boolean> {
    if (!(await detectCaptchaChallenge(page))) return false;
    const { application: app } = input;
    let result: HumanCheckResult = 'cannot_ask';
    if (this.humanCheck) {
      input.emit('CAPTCHA', 'The site asks for a check that you’re human. Look at Telegram.');
      const left = input.budgetMs !== undefined && input.startedAt !== undefined ? input.budgetMs - (Date.now() - input.startedAt) : undefined;
      result = await this.humanCheck.ask(page, { userId: app.userId, applicationId: app.id, label: `${app.job.title} at ${app.job.company.name}`, record: (r) => input.timeline('CHECK', `Human check on Telegram: ${r.pictures} shown, ${r.answers} answered`, { ...r }) }, left);
      if (result === 'passed') {
        await input.timeline('USER', 'You did the site’s human check on Telegram');
        return true;
      }
    }
    throw await this.parking.parkCaptcha(app.userId, app, extra, { why: result, kept });
  }

  /** What an earlier try worked out, when it stopped at a CAPTCHA. */
  private async keptAnswers(applicationId: string): Promise<KeptAnswer[]> {
    const item = await this.prisma.inboxItem.findFirst({
      where: { applicationId, kind: 'captcha', createdAt: { gt: new Date(Date.now() - KEEP_ANSWERS_MS) } },
      orderBy: { createdAt: 'desc' },
      select: { payload: true },
    });
    const kept = (item?.payload as { kept?: unknown } | null)?.kept;
    return Array.isArray(kept) ? (kept as KeptAnswer[]).filter((k) => k && typeof k.value === 'string') : [];
  }

  /**
   * Full-page screenshot of where the run stopped, stored at screenshots/<userId>/<applicationId>/<timestamp>.png
   * and recorded on a timeline entry. Best effort: it never changes the run's outcome.
   */
  private async captureFailureScreenshot(input: AtsRunInput, page: Page): Promise<void> {
    const app = input.application;
    try {
      if (page.isClosed?.()) return;
      const png = await page.screenshot({ fullPage: true, type: 'png', timeout: 10_000 });
      const key = screenshotKey(app.userId, app.id);
      await this.storage.uploadFile(key, png, 'image/png');
      await this.prisma.applicationTimeline.create({
        data: { applicationId: app.id, status: 'SCREENSHOT', details: 'Saved a screenshot of the page where the run stopped', metadata: { screenshotKey: key } },
      });
    } catch (err: any) {
      this.logger.warn(`Could not save a failure screenshot for ${app.id}: ${shortReason(err, 120)}`);
    }
  }

  /**
   * Tries to finish a security-code challenge from the user's connected mailbox. Returns the re-confirmed result,
   * or throws the park when the code cannot be obtained / entered. Never logs the code.
   */
  private async resolveSecurityCode(input: AtsRunInput, page: Page, sinceDate: Date, label: string): Promise<ConfirmResult> {
    const { application: app, adapter } = input;
    const userId = app.userId;
    let connected = false;
    try {
      const st = await this.gmail?.getStatus(userId);
      connected = !!st && st.configured && st.mode !== 'none';
    } catch {
      connected = false;
    }
    let rejected = false;
    if (adapter.enterSecurityCode) {
      const remaining = input.budgetMs !== undefined && input.startedAt !== undefined
        ? input.budgetMs - (Date.now() - input.startedAt)
        : Infinity;
      const code = remaining > 0 ? await this.waitForCode(input, connected, sinceDate, label, remaining) : null;
      if (code) {
        let res: ConfirmResult;
        try {
          res = await adapter.enterSecurityCode(page, code);
        } catch (err: any) {
          this.logger.warn(`Entering the security code failed for ${app.id}: ${shortReason(err, 120)}`);
          throw await this.parkSecurityCode(userId, app, label, connected, false);
        }
        await input.timeline('SUBMITTING', 'Security code entered');
        if (res.status !== 'security_code') return res;
        rejected = true;
      }
    }
    throw await this.parkSecurityCode(userId, app, label, connected, rejected);
  }

  /** The code from the connected mailbox, or from the user on Telegram when none turns up there. */
  private async waitForCode(input: AtsRunInput, connected: boolean, sinceDate: Date, label: string, remaining: number): Promise<string | null> {
    const { id, userId, job } = input.application;
    let code: string | null = null;
    let done = false;
    let mailOver = !connected;
    if (connected) {
      input.emit('SUBMITTING', 'Waiting for the security code email...');
      void this.gmail!
        .waitForSecurityCode(userId, { sinceDate, from: /greenhouse/i, timeoutMs: Math.min(SECURITY_CODE_WAIT_MS, remaining), company: job.company.name, stop: () => done })
        .then((c) => { code ??= c ?? null; })
        .catch((err: any) => this.logger.warn(`Security code lookup failed for ${id}: ${shortReason(err, 120)}`))
        .finally(() => { mailOver = true; });
    }
    const startedAt = Date.now();
    let asked: boolean | null = this.telegramCodes ? null : false;
    try {
      for (;;) {
        await new Promise((r) => setTimeout(r, code || mailOver ? 0 : 250));
        if (code) return code;
        const waited = Date.now() - startedAt;
        const maxWait = Math.min(USER_CODE_WAIT_MS, remaining);
        if (asked === null && waited < maxWait && (mailOver || waited >= ASK_USER_AFTER_MS)) {
          asked = await this.telegramCodes!.ask(userId, id, label).catch(() => false);
          if (asked) await input.timeline('SUBMITTING', 'Asked you for the code on Telegram');
        }
        if (asked) {
          code ??= await this.telegramCodes!.take(id).catch(() => null);
          if (code) return code;
          if (waited >= maxWait) return null;
          await new Promise((r) => setTimeout(r, 1000));
        } else if (mailOver && (asked === false || waited >= maxWait)) return code;
      }
    } finally {
      done = true;
      if (asked) await this.telegramCodes!.close(userId, id, code ? 'The code is in. Nothing to do here.' : 'The form stopped waiting for a code. It’s in your Inbox.').catch(() => undefined);
    }
  }

  /**
   * Parks the run for a security code. The outcome reason stays submit_unconfirmed (marker set, finalizeOutcome
   * keeps it and the Inbox item we create here, so no duplicate item); the item's payload.reason is 'security_code'.
   */
  private parkSecurityCode(userId: string, app: AtsApplication, label: string, gmailConnected: boolean, rejected = false) {
    const body =
      `${label}: the site emailed you a security code and the application is not complete until it is entered. ` +
      'Open the job link, enter the code from your email and submit again. ' +
      (rejected
        ? 'The code read from Gmail was rejected by the site (it may have expired or belonged to another concurrent application).'
        : gmailConnected
          ? "We couldn't read the code from your connected Gmail in time."
          : 'Connect Gmail in Settings so we can read these codes and finish automatically next time.');
    return this.parking.parkInfo(
      userId,
      app,
      SUBMIT_UNCONFIRMED,
      { title: SECURITY_CODE_TITLE, body, payload: { reason: SECURITY_CODE_REASON, gmailConnected } },
    );
  }

  /** Which waiting questions could be answered now, by rule and without AI. The form itself is filled afresh by a new run. */
  async knownAnswers(userId: string): Promise<(job: { location?: string | null; countries?: string[]; company?: { name: string } | null }, questions: InboxQuestion[]) => Set<string>> {
    const [profile, qa, resume, preferredLocations, personal] = await Promise.all([
      this.profiles.get(userId),
      this.savedAnswers(userId),
      this.loadResume(userId, null),
      this.loadPreferredLocations(userId),
      this.personalContext(userId),
    ]);
    return (job, questions) => {
      const ctx = {
        companyName: job.company?.name ?? null, resumeText: resume.text, resumeCompanies: resume.companies, resumeSkills: resume.skills, facts: resume.facts,
        fromCareersPage: true, jobLocation: job.location, jobCountries: job.countries, preferredLocations,
      };
      // An employer's terms are settled only by the user's answer to that text, never from the question alone.
      const handsFree = !!personal?.use.handsFree;
      const { values, skip } = resolveFields(questions.filter((q) => handsFree || !q.terms).map(fromInboxQuestion), profile as any, qa, null, ctx, personal && { ...personal, jobLocation: job.location ?? null, jobCountries: job.countries ?? [], company: job.company?.name ?? null });
      // Ashby's education block was once asked as a single question; the form is now read box by box.
      // A form with terms the app never accepts is opened once more, which ends it.
      const idle = notReallyAsked(questions);
      return new Set([...values.map((v) => v.key), ...idle.map((q) => q.key), ...(skip ? questions.map((q) => q.key) : []), ...questions.filter((q) => q.key === EDUCATION).map((q) => q.key)]);
    };
  }

  async resumeText(userId: string): Promise<string> {
    return (await this.loadResume(userId, null)).text;
  }

  /** What an answer about the user may rest on. */
  async writingFrom(userId: string): Promise<{ resume: string; answers: string }> {
    const [resume, qa] = await Promise.all([this.resumeText(userId), this.savedAnswers(userId)]);
    return { resume, answers: formatQa(qa) };
  }

  /** The choices a waiting question's own list has for what the resume and earlier answers show, one per line when several. */
  async chooseFrom(userId: string, questions: InboxQuestion[]): Promise<Map<string, string>> {
    const fields = questions.map(fromInboxQuestion);
    const [profile, qa, resume] = await Promise.all([this.profiles.get(userId), this.savedAnswers(userId), this.loadResume(userId, null)]);
    const { accepted } = await this.askModel({ userId, job: { title: 'several jobs', company: { name: 'several companies' } } } as AtsApplication, fields, resume.text, profile, qa);
    return new Map(accepted.map((a) => [a.key, Array.isArray(a.value) ? joinChoices(a.value) : String(a.value)]));
  }

  /** Answers to open questions, from what the app wrote for this form before, else in one call. Each has passed every check. */
  private async writeAnswers(app: AtsApplication, fields: ApplyField[], corpus: { resume: string; answers: string }): Promise<FilledValue[]> {
    const open = fields.filter((f) => isLlmEligible(f) && (mayWrite(toInboxQuestion(f)) || f.options?.length));
    if (!open.length || !corpus.resume.trim()) return [];
    const job = { title: app.job.title, company: app.job.company.name };
    const earlier = await this.prisma.inboxItem.findMany({ where: { applicationId: app.id, kind: 'question' }, orderBy: { createdAt: 'desc' }, take: 5, select: { payload: true } });
    const before = new Map<string, string>();
    for (const q of earlier.flatMap((i) => (i.payload as { questions?: InboxQuestion[] } | null)?.questions ?? [])) {
      const id = questionIdentity(q.label, q.key);
      if (q.draft && !before.has(id)) before.set(id, q.draft);
    }
    const out: FilledValue[] = [];
    const ask: ApplyField[] = [];
    for (const f of open) {
      const had = before.get(questionIdentity(f.label, f.key));
      if (f.options?.length) {
        if (had && splitChoices(had).every((c) => f.options!.some((o) => o.label === c))) out.push(toFilledValue(f, had));
        continue;
      }
      if (had && isSafeAnswer(had, toInboxQuestion(f), corpus, job)) out.push({ key: f.key, value: had });
      else ask.push(f);
    }
    if (!ask.length) return out;
    try {
      const questions = ask.map(toInboxQuestion);
      const res = await this.llm.generateJSON<{ drafts: Draft[] }>('draft', WRITE_SYSTEM, writePrompt(questions, corpus, { ...job, description: app.job.description ?? '' }), DRAFT_SCHEMA, { userId: app.userId });
      for (const q of questions) {
        const text = checkedAnswer((Array.isArray(res?.drafts) ? res.drafts : []).find((d) => d.key === q.key), q, corpus, job);
        if (text) out.push({ key: q.key, value: text });
      }
    } catch (err: any) {
      if (err instanceof LlmError && err.kind === 'rate_limit') throw err;
      this.logger.warn(`Could not write answers for ${app.id}: ${err?.message ?? err}`);
    }
    return out;
  }

  private savedAnswers(userId: string) {
    return this.prisma.qAEntry.findMany({ where: { userId, answer: { not: '' }, source: { in: ['user', 'resume'] } }, orderBy: { updatedAt: 'desc' }, select: { question: true, answer: true } });
  }

  /** Resolve every field; ask the model once for grounded answers; park on whatever is still unknown. */
  private async decideValues(
    input: AtsRunInput,
    plan: ApplyPlan,
  ): Promise<{ values: FilledValue[]; resumeCleanup: (() => Promise<void>) | null; personalKeys: string[]; agreed: Record<string, AgreedTo>; written: string[]; fromAi: string[] }> {
    const { application: app } = input;
    const userId = app.userId;

    const [profile, qaRows] = await Promise.all([
      this.profiles.get(userId),
      this.savedAnswers(userId),
    ]);

    // The resume file is only fetched when the form actually has a resume upload.
    const wantsResume = plan.fields.some((f) => f.fieldType === 'file' && fileRole(f) === 'resume');
    const resume = await this.loadResume(userId, app.resumeId);
    let resumePath: string | null = null;
    let resumeCleanup: (() => Promise<void>) | null = null;
    if (wantsResume && resume.fileKey) {
      try {
        const ext = /\.[a-z0-9]+$/i.exec(resume.fileKey)?.[0] ?? '.pdf';
        const tmp = await this.storage.downloadToTempFile(resume.fileKey, resumeFileName(profile, ext));
        resumePath = tmp.path;
        resumeCleanup = tmp.cleanup;
        await input
          .timeline('RESUME', resume.source === 'tailored' ? `Resume attached: tailored version "${resume.resumeName ?? 'Tailored resume'}" (PDF)` : `Resume attached: your original file${resume.resumeName ? ` "${resume.resumeName}"` : ''}`)
          .catch(() => undefined);
      } catch (err: any) {
        this.logger.warn(`Could not download resume ${resume.fileKey}: ${err?.message ?? err}`);
      }
    }

    try {
      const derivedCtx = {
        companyName: app.job.company?.name ?? null,
        resumeText: resume.text,
        resumeCompanies: resume.companies,
        resumeSkills: resume.skills,
        facts: resume.facts,
        fromCareersPage: true,
        jobLocation: app.job.location,
        jobCountries: app.job.countries,
        preferredLocations: await this.loadPreferredLocations(userId),
      };
      const personalCtx = await this.personalContext(userId, app.job);
      const resolved = resolveFields(plan.fields, profile as any, qaRows, resumePath, derivedCtx, personalCtx);

      if (resolved.skip) throw new RunAbort({ kind: 'skipped', reason: resolved.skip.why, details: skipText(resolved.skip) });

      if (resolved.userOnly.length > 0) {
        throw await this.parking.parkForUserOnly(userId, app, [...resolved.userOnly, ...resolved.personal].map((f) => f.label || f.key));
      }

      if (resolved.missingFiles.length > 0) {
        const missingResume = resolved.missingFiles.some((f) => fileRole(f) === 'resume');
        const names = resolved.missingFiles.map((f) => f.label || f.key);
        throw await this.parking.parkInfo(userId, app, missingResume ? 'resume_missing' : 'document_required', {
          title: missingResume ? 'Upload your resume to apply' : `This job needs a file we don't have: ${names.join(', ')}`,
          body: missingResume
            ? 'We need your resume as a PDF or DOCX file. Upload it under Resumes, then apply again.'
            : `Required upload: ${names.join(', ')}. Add it on the job site, or apply from your browser.`,
          payload: { fields: names },
        });
      }

      const values = [...resolved.values];
      const written: string[] = [];
      const fromAi: string[] = [];
      const handsFree = !!personalCtx?.use.handsFree;
      const corpus = { resume: resume.text, answers: formatQa(qaRows) };
      const earlier = resolved.needsLlm.length + resolved.mustAsk.length ? await this.keptAnswers(app.id) : [];
      const reuse = (f: ApplyField): boolean => {
        const had = earlier.find((k) => k.key === f.key && k.label === f.label);
        if (!had || (f.options?.length && !f.options.some((o) => o.label === had.value || o.value === had.value))) return false;
        if (had.written && !(handsFree && isSafeAnswer(had.value, toInboxQuestion(f), corpus, { title: app.job.title, company: app.job.company.name }))) return false;
        values.push({ key: f.key, value: had.value });
        fromAi.push(f.key);
        if (had.written) written.push(f.key);
        return true;
      };
      let stillUnknown: ApplyField[] = resolved.mustAsk.filter((f) => !reuse(f));
      const needsLlm = resolved.needsLlm.filter((f) => !reuse(f));

      // One grounded model call for the whole batch of required, non-sensitive unknowns.
      if (needsLlm.length > 0) {
        const accepted = await this.askModel(app, needsLlm, resume.text, profile, qaRows);
        values.push(...accepted.accepted);
        fromAi.push(...accepted.accepted.map((a) => a.key));
        const rejected = new Set(accepted.rejectedKeys);
        stillUnknown = [...stillUnknown, ...needsLlm.filter((f) => rejected.has(f.key))];
      }

      if (handsFree && stillUnknown.length > 0) {
        const answers = await this.writeAnswers(app, stillUnknown, corpus);
        values.push(...answers);
        fromAi.push(...answers.map((a) => a.key));
        written.push(...answers.map((a) => a.key));
        stillUnknown = stillUnknown.filter((f) => !written.includes(f.key));
      }

      const questions = [...resolved.personal.map((f) => toPersonalQuestion(f, personalCtx!)), ...stillUnknown.map((f) => toInboxQuestion(withPayPlace(f, derivedCtx, profile?.country)))];
      if (questions.length > 0) throw await this.parking.parkQuestions(userId, app, questions);
      return { values, resumeCleanup, personalKeys: resolved.personalKeys, agreed: resolved.agreed, written, fromAi };
    } catch (err) {
      await resumeCleanup?.().catch(() => undefined);
      throw err;
    }
  }

  private async askModel(app: AtsApplication, fields: ApplyField[], resumeText: string, profile: unknown, qa: ResolverQAEntry[] = []) {
    try {
      const profileJson = JSON.parse(JSON.stringify(profile ?? {}));
      const res = await this.llm.generateJSON<{ answers: LlmAnswer[] }>(
        'field_decision',
        FIELD_DECISION_SYSTEM,
        buildFieldDecisionPrompt({
          jobTitle: app.job.title,
          company: app.job.company.name,
          jobDescription: app.job.description ?? '',
          resumeText,
          profile: profileJson,
          fields,
          qa,
        }),
        FIELD_DECISION_SCHEMA,
        { userId: app.userId },
      );
      return acceptLlmAnswers(fields, res?.answers, `${resumeText}\n${JSON.stringify(profileJson)}\n${formatQa(qa)}`);
    } catch (err: any) {
      // Provider outage: the orchestrator reschedules the run instead of asking the user.
      if (err instanceof LlmError && err.kind === 'rate_limit') throw err;
      this.logger.warn(`field_decision failed (${err?.message ?? err}); falling back to asking the user`);
      return { accepted: [] as FilledValue[], rejectedKeys: fields.map((f) => f.key) };
    }
  }

  /** JobPreference.locations is a Json column (tolerates a legacy string). A read failure just means "no evidence". */
  private async loadPreferredLocations(userId: string): Promise<string[]> {
    try {
      const row = await this.prisma.jobPreference?.findUnique({ where: { userId }, select: { locations: true } });
      return parseLocations(row?.locations);
    } catch (err: any) {
      this.logger.warn(`Could not load preferred locations: ${err?.message ?? err}`);
      return [];
    }
  }

  /**
   * The resume to upload and the text the model may ground answers in. When the application points at a
   * tailored resume that has a rendered PDF, that PDF is uploaded; otherwise the original master file.
   */
  private async loadResume(
    userId: string,
    resumeId?: string | null,
  ): Promise<{ fileKey: string | null; text: string; companies: string[]; skills: string[]; facts: ResumeFacts; source: ResumeSource; resumeName: string | null }> {
    const applicationResume = resumeId
      ? await this.prisma.resume.findFirst({ where: { id: resumeId, userId } })
      : null;
    const masters = await this.prisma.resume.findMany({
      where: { userId, type: 'master' },
      orderBy: { updatedAt: 'desc' },
      take: 5,
    });
    const picked = pickResumeFile(applicationResume, masters);
    const master = masters[0] ?? applicationResume;
    const companies = [...new Set([master, applicationResume].flatMap((r) => (r ? resumeCompanies(r.contentJson) : [])))];
    return {
      companies,
      skills: resumeSkills(master?.contentJson),
      facts: resumeFacts(master?.contentJson),
      fileKey: picked.fileKey,
      source: picked.source,
      resumeName: picked.name,
      text: master ? (master.rawText?.trim() ? `${master.rawText}\n${JSON.stringify(master.contentJson)}` : JSON.stringify(master.contentJson)) : '',
    };
  }
}

/**
 * Stored questions that were none: what a job site's chat says first, its offer to take a resume later, and choices once
 * kept one by one without the question above them. The form is read afresh when the application is tried again.
 */
export function notReallyAsked(questions: InboxQuestion[]): InboxQuestion[] {
  const loneChoice = (q: InboxQuestion) => /^(?:yes|no)$/i.test(q.label.trim()) || (q.options?.length === 1 && q.options[0].trim() === q.label.trim());
  const lostHeading = questions.some(loneChoice);
  return questions.filter((q) =>
    notAQuestion(q.label) === 'greeting'
    || (/\b(?:upload|attach)\b.*\b(?:resume|cv)\b/i.test(q.label) && !!q.options?.some((o) => /\blater\b/i.test(o)))
    || loneChoice(q)
    || (lostHeading && q.fieldType === 'checkbox' && !q.options?.length));
}

export type ResumeSource = 'tailored' | 'original' | null;
interface ResumeFileRow { type?: string | null; name?: string | null; fileUrl?: string | null; renderedFileKey?: string | null }

/**
 * Which stored file to upload. A tailored resume the application points at wins when it has a rendered PDF;
 * otherwise the application's own original file, then the newest master that has one.
 */
export function pickResumeFile(
  applicationResume: ResumeFileRow | null | undefined,
  masters: ResumeFileRow[],
): { fileKey: string | null; source: ResumeSource; name: string | null } {
  if (applicationResume?.type === 'tailored' && isDocumentKey(applicationResume.renderedFileKey)) {
    return { fileKey: applicationResume.renderedFileKey, source: 'tailored', name: applicationResume.name ?? null };
  }
  const holder = [applicationResume, ...masters].find((r) => r && isDocumentKey(r.fileUrl));
  return { fileKey: holder?.fileUrl ?? null, source: holder ? 'original' : null, name: holder?.name ?? null };
}

/** experience[].company from a resume's contentJson. */
export function resumeCompanies(contentJson: unknown): string[] {
  const exp = asJsonObject(contentJson)?.experience;
  if (!Array.isArray(exp)) return [];
  return exp.map((e) => (typeof e?.company === 'string' ? e.company.trim() : '')).filter(Boolean);
}

/** JobPreference.locations: a JSON array string, or (legacy) a comma-separated list. */
export function parseLocations(raw: unknown): string[] {
  return parseJsonArray(raw);
}

/** One line per filled field, exactly as it will be submitted, for the dry-run / approval Inbox item. */
export interface SubmissionPreviewRow {
  label: string;
  value: string;
  required: boolean;
  /** What the app did without asking first: agreed to terms, typed the user's name, or wrote the answer. */
  by?: 'agreed' | 'signed' | 'written';
  /** The terms as the form showed them. */
  text?: string;
}

export function buildSubmissionPreview(plan: ApplyPlan, values: FilledValue[], filledKeys: string[], personalKeys: string[] = [], agreed: Record<string, AgreedTo> = {}, written: string[] = []): SubmissionPreviewRow[] {
  const filled = new Set(filledKeys);
  const byKey = new Map(plan.fields.map((f) => [f.key, f]));
  return values
    .filter((v) => filled.has(v.key))
    .map((v) => {
      const f = byKey.get(v.key);
      const raw = v.value;
      const terms = agreed[v.key];
      if (terms) return { label: f?.label ?? v.key, value: terms.value, required: !!f?.required, by: terms.by, ...(terms.text ? { text: terms.text } : {}) };
      const value = personalKeys.includes(v.key) ? 'Your saved answer'
        : typeof raw === 'string' ? raw
        : Array.isArray(raw) ? raw.join(', ')
        : `file: ${(raw.filePath.split('/').pop() ?? 'upload').replace(/^[0-9a-f-]{36}-/, '')}`;
      const mine = written.includes(v.key);
      const longest = mine ? 2000 : 500;
      return { label: f?.label ?? v.key, value: value.length > longest ? `${value.slice(0, longest)}…` : value, required: !!f?.required, ...(mine ? { by: 'written' as const } : {}) };
    });
}

/** The file name the employer sees, e.g. "Priya_Kapoor_Resume.pdf" (falls back to "Resume.pdf"). */
export function resumeFileName(profile: { firstName?: string | null; lastName?: string | null } | null, ext: string): string {
  const parts = [profile?.firstName, profile?.lastName]
    .map((p) => (p ?? '').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '').trim())
    .filter(Boolean);
  return `${[...parts, 'Resume'].join('_')}${ext}`;
}
