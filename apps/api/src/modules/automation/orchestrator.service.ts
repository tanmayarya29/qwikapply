import { Optional, Injectable, Logger } from "@nestjs/common";
import { AppStatus } from "../applications/statuses";
import { PrismaService } from "../prisma/prisma.service";
import { BrowserService } from "../browser/browser.service";
import { RateLimiterService, rateSiteId } from "../browser/rate-limiter.service";
import {
  PageAnalyzerAgent,
  PageAnalysis,
} from "../agents/specialized/page-analyzer.agent";
import { FormFillerAgent, looksLikeFinalSubmit } from "../agents/specialized/form-filler.agent";
import { ResumeTailorAgent } from "../agents/specialized/resume-tailor.agent";
import { ApplicationStateMachine, AppState } from "../agents/core/state-machine";
import { APPLICATION_INCLUDE, shapeApplication } from "../applications/applications.service";
import { runBudgetMs } from "../agents/core/hitl";
import {
  RunAbort,
  RunOutcome,
  buildTerminalUpdate,
  finalizeOutcome,
  needsInputOutcomeForWaitState,
  outcomeToState,
  shortReason,
  SUBMIT_UNCONFIRMED,
  terminalWriteWhere,
} from "./run-outcome";
import { isStaleApplying } from "../applications/stale-run";
import { KnowledgeService } from "./knowledge.service";
import { DiscoveredQuestionsService } from "./discovered-questions.service";
import { JobApplicationPatternService } from "./job-application-pattern.service";
import { ModalDecisionService } from "./modal-decision.service";
import { EventsGateway } from "../websockets/events.gateway";
import { LlmError } from "../llm/llm.types";
import { NotificationsService } from "../notifications/notifications.service";
import { MAX_AUTO_RETRIES } from "../applications/retry-policy";
import { AtsRunnerService } from "./ats-runner.service";
import { hasNeedsYouRoom } from "./needs-you-room";
import { PersonalAnswersService } from "../personal-answers/personal-answers.service";
import { ParkingService } from "./parking.service";
import { SubmitGateService } from "./submit-gate.service";
import { requiresUserSession } from "./page-checks";
import { pendingToInboxQuestion } from "./field-values";

/**
 * Statuses from which a run may be claimed. NOT 'skipped': enqueueApply claims a skipped row to 'queued' first
 * (only for an explicit user-initiated run), so a stray/duplicate job can never run a skipped application.
 */
export const RUNNABLE_STATUSES = [AppStatus.QUEUED, AppStatus.FAILED, AppStatus.NEEDS_INPUT, AppStatus.MATCHED] as const;

export interface ApplicationRun {
  applicationId: string;
  status: "success" | "needs_human" | "rate_limited" | "error" | "skipped";
  state: AppState;
  pagesProcessed: number;
  fieldsTotal: number;
  fieldsFilled: number;
  needsHuman: string[];
  error?: string;
  durationMs: number;
}

/**
 * Application Orchestrator — end-to-end job application flow.
 *
 * Coordinates all agents and services:
 * 1. Check rate limits
 * 2. Tailor resume for the job
 * 3. Open browser to application URL
 * 4. Analyze page → Fill fields → Submit → Repeat for multi-page forms
 * 5. Handle CAPTCHAs, OTPs, errors (HITL triggers)
 * 6. Save session, record results
 */

/** A short, plain-language explanation of a failure reason for notifications. */
export function plainFailureReason(reason: string): string {
  switch (reason) {
    case "site_error_page":
      return "The job site returned an error page. We tried several times and stopped.";
    case "form_not_found":
      return "We couldn't find the application form on the job page.";
    case "stale_run":
      return "The run was interrupted and didn't finish.";
    default:
      return reason.startsWith("invalid_transition")
        ? "Something went wrong on our side while applying."
        : `We tried several times and stopped: ${reason}`;
  }
}

/** Question -> answer pairs the generic filler submitted, for the "what we sent" list in the app. */
function submittedAnswersMeta(pages: Array<{ filledData: { question: string; answer: string }[] }>): Record<string, unknown> | undefined {
  const rows = pages
    .flatMap((p) => p.filledData)
    .filter((r) => r?.question && r.answer != null)
    .slice(0, 80)
    .map((r) => ({ label: String(r.question).slice(0, 200), value: String(r.answer).slice(0, 500), required: false }));
  return rows.length ? { submittedAnswers: rows } : undefined;
}

const TAILORING = "tailoring";
/** Failures of AI that pass by themselves. */
const PASSING = ["rate_limit", "server", "timeout", "network"];
/** At least this long between tries: a model that is back for a minute may be used up again at once. About 24 hours in all. */
const TAILORING_WAITS_MIN = [5, 30, 120, 360, 480, 480];

@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger("Orchestrator");

  constructor(
    private readonly prisma: PrismaService,
    private readonly browser: BrowserService,
    private readonly rateLimiter: RateLimiterService,
    private readonly pageAnalyzer: PageAnalyzerAgent,
    private readonly formFiller: FormFillerAgent,
    private readonly resumeTailor: ResumeTailorAgent,
    private readonly eventsGateway: EventsGateway,
    private readonly knowledge: KnowledgeService,
    private readonly discoveredQuestions: DiscoveredQuestionsService,
    private readonly jobApplicationPattern: JobApplicationPatternService,
    private readonly modalDecision: ModalDecisionService,
    private readonly atsRunner: AtsRunnerService,
    private readonly parking: ParkingService,
    private readonly gate: SubmitGateService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly personal?: PersonalAnswersService,
  ) {}

  /** Whether to run the LLM tailoring pass: the user's setting (default on) and no version tailored for this job yet. */
  private async shouldTailor(userId: string, jobId: string, resumeId: string | null): Promise<boolean> {
    const [settings, current] = await Promise.all([
      this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { tailorResume: true } }),
      resumeId
        ? this.prisma.resume.findUnique({ where: { id: resumeId }, select: { targetJobId: true } })
        : Promise.resolve(null),
    ]);
    if (settings && !settings.tailorResume) return false;
    return current?.targetJobId !== jobId;
  }

  /**
   * How long to wait for AI to be back before tailoring again, or null to go on with the original resume: when the
   * failure would not pass by itself, or after waiting long enough for daily limits to have reset.
   */
  private async tailoringWaitMs(applicationId: string, err: LlmError): Promise<number | null> {
    if (!PASSING.includes(err.kind)) return null;
    const waits = await this.prisma.applicationTimeline.count({
      where: { applicationId, status: "RATE_LIMITED", metadata: { path: ["waitsFor"], equals: TAILORING }, createdAt: { gte: new Date(Date.now() - 3 * 24 * 3600_000) } },
    });
    if (waits >= TAILORING_WAITS_MIN.length) return null;
    return Math.min(Math.max(err.retryAfterMs ?? 0, TAILORING_WAITS_MIN[waits] * 60_000), 24 * 3600_000);
  }

  private emitStatus(
    userId: string,
    applicationId: string,
    status: string,
    message: string,
  ) {
    this.eventsGateway.sendToUser(userId, "agent:status", {
      applicationId,
      status,
      message,
      timestamp: new Date().toISOString(),
    });
  }

  private async clickWithRealtimeDecision(
    page: any,
    analysis: PageAnalysis,
    intent: string,
    applicationId: string,
    platform?: string,
    currentUrl?: string,
  ): Promise<boolean> {
    const candidates: Array<{
      selector?: string | null;
      text?: string | null;
      source: string;
    }> = [
      { selector: analysis.actionSelector, source: "analysis.selector" },
      { text: analysis.actionText, source: "analysis.text" },
    ];

    try {
      const aiTarget = await this.pageAnalyzer.chooseActionTarget(
        analysis,
        intent,
      );
      candidates.push({
        selector: aiTarget.selector,
        text: aiTarget.text,
        source: `realtime-ai (${aiTarget.reasoning || "no reasoning"})`,
      });
    } catch (err: any) {
      this.logger.warn(`Realtime target selection failed: ${err.message}`);
    }

    for (const candidate of candidates) {
      if (candidate.selector) {
        try {
          await page.click(candidate.selector, { timeout: 5000, force: true });
          if (platform && currentUrl) {
            await this.knowledge.recordSelectorOutcome(
              platform,
              currentUrl,
              candidate.selector,
              true,
            );
          }
          await this.addTimelineEvent(
            applicationId,
            "FILLING",
            `Clicked by selector from ${candidate.source}: ${candidate.selector}`,
          );
          return true;
        } catch (err: any) {
          if (platform && currentUrl) {
            await this.knowledge.recordSelectorOutcome(
              platform,
              currentUrl,
              candidate.selector,
              false,
            );
          }
          this.logger.warn(
            `Selector click failed (${candidate.source}): ${candidate.selector} — ${err.message}`,
          );
        }
      }

      if (candidate.text) {
        try {
          await page
            .locator(
              'button, a, [role="button"], input[type="button"], input[type="submit"]',
            )
            .filter({ hasText: candidate.text })
            .first()
            .click({ timeout: 5000, force: true });
          await this.addTimelineEvent(
            applicationId,
            "FILLING",
            `Clicked by text from ${candidate.source}: ${candidate.text}`,
          );
          return true;
        } catch (err: any) {
          this.logger.warn(
            `Text click failed (${candidate.source}): ${candidate.text} — ${err.message}`,
          );
        }
      }
    }

    return false;
  }

  /**
   * Handle modal dialogs intelligently
   * E.g., "Autofill with Resume", "Apply Manually", "Use My Last Application"
   * Makes smart decisions based on learning and heuristics
   */
  private async handleModalDialog(
    page: any,
    analysis: PageAnalysis,
    applicationId: string,
    userId: string,
    jobUrl: string,
  ): Promise<boolean> {
    try {
      const html = await page.content().catch(() => "");
      const title = this.modalDecision.extractModalTitle(html);
      const options = this.modalDecision.extractModalOptions(html);

      if (options.length === 0) {
        this.logger.debug(`Modal detected but no options found`);
        return false;
      }

      this.logger.debug(
        `Modal detected with ${options.length} options: ${options.map((o) => o.text).join(", ")}`,
      );

      // Use ModalDecisionService to choose the best option
      const context = {
        title: title || undefined,
        options,
        jobUrl,
        platform: analysis.platform,
        company: undefined,
      };

      const selectedOption = await this.modalDecision.decideAction(context);
      if (!selectedOption) {
        this.logger.warn(`No suitable modal option found`);
        return false;
      }

      // Check if it's a risky action
      if (this.modalDecision.isRiskyAction(selectedOption)) {
        this.logger.warn(`Skipping risky action: ${selectedOption.text}`);
        return false;
      }

      this.logger.log(`Selected modal action: "${selectedOption.text}"`);
      await this.addTimelineEvent(
        applicationId,
        "FILLING",
        `Modal dialog: selected "${selectedOption.text}"`,
      );

      // Click the selected option
      try {
        await page.click(selectedOption.selector, {
          timeout: 5000,
          force: true,
        });
        await this.browser.pause(2250);

        // Record the decision outcome
        this.modalDecision.recordOutcome(
          analysis.platform,
          title || "unknown",
          selectedOption,
          true,
        );

        return true;
      } catch (err: any) {
        this.logger.error(
          `Failed to click modal option: ${err.message}`,
        );

        // Record the failure
        this.modalDecision.recordOutcome(
          analysis.platform,
          title || "unknown",
          selectedOption,
          false,
        );

        return false;
      }
    } catch (error: any) {
      this.logger.error(`Error handling modal dialog: ${error.message}`);
      return false;
    }
  }

  /**
   * Detect if a modal/dialog is present on the page
   */
  private async detectModalPresence(page: any): Promise<boolean> {
    try {
      const html = await page.content().catch(() => "");
      
      // Check for common modal patterns
      const modalPatterns = [
        /<dialog[^>]*>/i,
        /<[^>]*role="dialog"[^>]*>/i,
        /<div[^>]*class="[^"]*modal[^"]*"[^>]*>/i,
        /<div[^>]*class="[^"]*popup[^"]*"[^>]*>/i,
        /<[^>]*class="[^"]*backdrop[^"]*"[^>]*>/i,
      ];

      for (const pattern of modalPatterns) {
        if (pattern.test(html)) {
          return true;
        }
      }

      return false;
    } catch (error) {
      this.logger.error(`Error detecting modal: ${error.message}`);
      return false;
    }
  }

  /**
   * Execute a full application flow for a job.
   *
   * Every run ends in exactly one persisted outcome: submitted | failed | needs_input.
   * No run may leave the application in `applying`.
   */
  async applyToJob(
    applicationId: string,
    opts: { force?: boolean; userInitiated?: boolean } = {},
  ): Promise<ApplicationRun> {
    const start = Date.now();

    // 0. Atomically claim the run. If someone else already claimed it (or it's in a
    // non-runnable status), do nothing: this is what makes duplicate jobs harmless.
    const claim = await this.prisma.application.updateMany({
      where: {
        id: applicationId,
        status: { in: [...RUNNABLE_STATUSES] },
        // A recorded-but-unconfirmed submit click blocks a re-run unless the user forced it.
        ...(opts.force ? {} : { submitAttemptedAt: null }),
      },
      // A forced run starts with a clean marker; it is set again right before the next submit click.
      data: { status: AppStatus.APPLYING, ...(opts.force ? { submitAttemptedAt: null } : {}) },
    });
    if (claim.count === 0) {
      // BullMQ re-delivering a stalled job while the row is still `applying`: the sweeper owns
      // recovery, so only log here (never re-claim).
      const row = await this.prisma.application
        .findUnique({
          where: { id: applicationId },
          select: { status: true, updatedAt: true, submitAttemptedAt: true },
        })
        .catch(() => null);
      if (row && isStaleApplying(row, new Date(), runBudgetMs())) {
        this.logger.warn(
          `Application ${applicationId} is still 'applying' past the run budget (likely a stalled job re-delivered); leaving recovery to the stale-run sweeper`,
        );
      } else if (row?.submitAttemptedAt && !opts.force) {
        this.logger.warn(
          `Application ${applicationId} has an unconfirmed submit attempt; refusing to re-run without force`,
        );
      }
      this.logger.warn(
        `Application ${applicationId} is not in a runnable status or is already claimed; skipping`,
      );
      return {
        applicationId,
        status: "skipped",
        state: AppState.IDLE,
        pagesProcessed: 0,
        fieldsTotal: 0,
        fieldsFilled: 0,
        needsHuman: [],
        durationMs: Date.now() - start,
      };
    }

    let pagesProcessed = 0;
    let totalFields = 0;
    let totalFilled = 0;
    const allNeedsHuman: string[] = [];
    const flowPages: Array<{
      url: string;
      pageType: string;
      fields: any[];
      filledData: { question: string; answer: string }[];
      selectorsUsed: string[];
      buttonsClicked: string[];
    }> = [];
    let unchangedIterations = 0;
    let previousObservation = "";

    // Every page opened during the run (including new tabs); all are closed in `finally`.
    const openPages = new Set<any>();
    const trackPage = (p: any) => {
      if (!p || openPages.has(p)) return;
      openPages.add(p);
      try {
        p.on?.("popup", trackPage);
      } catch {
        // ignore
      }
    };
    /** Where the run is now: the newest tab that is still open. */
    const trackedUrl = (): string => [...openPages].filter((p) => !p.isClosed?.()).at(-1)?.url?.() ?? jobUrl;
    let contextKey: string | null = null;

    let sm = new ApplicationStateMachine(AppState.IDLE);
    let platform = "unknown";
    /** Rate-limit key: per employer board on multi-tenant ATSs (e.g. "greenhouse:rubrik"). */
    let rateSite = "unknown";
    let jobUrl = "unknown";
    let userId = "";
    let application: any = null;
    let bestStrategy: { strategy: string; confidence: number } | null = null;
    /** The run's verdict, set as soon as it is known (before any awaited side effect). */
    let outcome: RunOutcome | null = null;
    /** True once the final submit click has been recorded in the DB. */
    let submitAttempted = false;
    /** True once the terminal outcome has been written; after that nothing may overwrite it. */
    let persisted = false;
    let persistedRun: ApplicationRun | null = null;

    /** Records the attempt atomically BEFORE the irreversible final submit click. */
    const markSubmitAttempt = async () => {
      if (submitAttempted) return;
      await this.prisma.application.update({
        where: { id: applicationId },
        data: { submitAttemptedAt: new Date() },
      });
      submitAttempted = true;
    };

    /**
     * The generic page loop's submit hook: the dry-run / approval gate runs first (it parks the run,
     * never waits), then the attempt is recorded, then the caller clicks.
     */
    const gatedMarkSubmitAttempt = async () => {
      if (submitAttempted) return;
      await this.gate.assertMaySubmit(application, { site: trackedUrl(), userInitiated: opts.userInitiated === true });
      await markSubmitAttempt();
    };

    /** Checked state transition: on false, log (from-state + action) and fail the run cleanly. */
    const step = (action: string) => {
      const from = sm.state;
      if (!sm.transition(action)) {
        this.logger.error(
          `Invalid state transition for ${applicationId}: ${from} --[${action}]--> ???`,
        );
        throw new RunAbort({
          kind: "failed",
          reason: `invalid_transition:${from}:${action}`,
        });
      }
    };

    try {
      // 1. Load the application record
      application = await this.prisma.application.findUnique({
        where: { id: applicationId },
        include: {
          job: { include: { company: true } },
          user: true,
        },
      });

      if (!application)
        throw new Error(`Application ${applicationId} not found`);

      const normalized = ApplicationStateMachine.forNewRun(
        application.stateMachineState,
      );
      sm = normalized.machine;
      if (normalized.normalizedFrom) {
        this.logger.log(
          `Normalized state "${normalized.normalizedFrom}" -> "${sm.state}" for a new run of ${applicationId}`,
        );
      }

      userId = application.userId;
      platform = application.job.platform;
      rateSite = rateSiteId(platform, application.job.company.atsBoardToken);
      jobUrl = application.job.url;

      // Login-required platforms are applied to from the user's own browser session (extension),
      // never from the server: park immediately with an Inbox item, before any browsing or LLM work.
      if (requiresUserSession(platform, jobUrl)) {
        const abort = await this.parking.parkRequiresExtension(userId, application);
        await this.persistOutcome(applicationId, userId, AppState.NEEDS_INPUT, abort.outcome);
        persisted = true;
        return {
          applicationId,
          status: "needs_human",
          state: AppState.NEEDS_INPUT,
          pagesProcessed: 0,
          fieldsTotal: 0,
          fieldsFilled: 0,
          needsHuman: ["requires_extension"],
          durationMs: Date.now() - start,
        };
      }
      // Known ATS goes through the deterministic ServerRunner; everything else uses the generic page loop.
      const atsTarget = this.atsRunner.resolveTarget(jobUrl, application.job.externalId, {
        platform: application.job.platform,
        atsProvider: application.job.company.atsProvider,
        atsBoardToken: application.job.company.atsBoardToken,
      });

      // Queued before the user said they need a visa sponsor abroad, or before the employer turned out not to be one.
      if (!opts.userInitiated && (await this.personal?.sponsorshipCheck(userId))?.(application.job)) {
        await this.prisma.application.updateMany({
          where: { id: applicationId, status: { in: [AppStatus.QUEUED, AppStatus.APPLYING] } },
          data: { status: AppStatus.MATCHED, stateMachineState: AppState.IDLE, lastError: null, nextRetryAt: null },
        });
        persisted = true;
        await this.addTimelineEvent(applicationId, "SET_ASIDE", "This job is abroad and nothing shows that the company sponsors visas. It stays in your matches.");
        return { applicationId, status: "skipped", state: AppState.IDLE, pagesProcessed: 0, fieldsTotal: 0, fieldsFilled: 0, needsHuman: [], durationMs: Date.now() - start };
      }

      // Autopilot reads the form first: no AI is spent on one it cannot send, and only a few a day go to the user.
      if (atsTarget && !opts.userInitiated) {
        const { onPage: onlyYou, ask, skip } = await this.atsRunner.onlyYouQuestions(atsTarget.adapter, atsTarget.ref, async () => {
          const p = await this.browser.getPage(`user:${application.userId}`, platform);
          trackPage(p);
          return p;
        }, { userId, job: application.job });
        if (skip) {
          await this.persistOutcome(applicationId, userId, AppState.SKIPPED, { kind: "skipped", reason: skip.reason, details: skip.text });
          persisted = true;
          await this.parking.closeOutdated(userId, applicationId, new Date(start), false).catch(() => undefined);
          return { applicationId, status: "skipped", state: AppState.SKIPPED, pagesProcessed: 0, fieldsTotal: 0, fieldsFilled: 0, needsHuman: [], durationMs: Date.now() - start };
        }
        // The user lets us ask these here: one answer covers every form that asks the same.
        if (ask.length && !onlyYou.length) {
          const abort = await this.parking.parkQuestions(userId, application, ask);
          await this.persistOutcome(applicationId, userId, AppState.NEEDS_INPUT, abort.outcome);
          persisted = true;
          return { applicationId, status: "needs_human", state: AppState.NEEDS_INPUT, pagesProcessed: 0, fieldsTotal: 0, fieldsFilled: 0, needsHuman: ["question_unanswered"], durationMs: Date.now() - start };
        }
        if (onlyYou.length) {
          onlyYou.push(...ask.map((q) => q.label));
          const result = {
            applicationId,
            pagesProcessed: 0,
            fieldsTotal: 0,
            fieldsFilled: 0,
            needsHuman: ["requires_extension"],
          };
          const settings = await this.prisma.autopilotSettings.findUnique({ where: { userId } });
          if (await hasNeedsYouRoom(this.prisma, userId, settings, new Date())) {
            const abort = await this.parking.parkForUserOnly(userId, application, onlyYou);
            await this.persistOutcome(applicationId, userId, AppState.NEEDS_INPUT, abort.outcome);
            persisted = true;
            return { ...result, status: "needs_human", state: AppState.NEEDS_INPUT, durationMs: Date.now() - start };
          }
          await this.prisma.application.updateMany({
            where: { id: applicationId, status: { in: [AppStatus.QUEUED, AppStatus.APPLYING] } },
            data: { status: AppStatus.MATCHED, stateMachineState: AppState.IDLE, lastError: null, nextRetryAt: null, needsYouCheckedAt: new Date() },
          });
          persisted = true;
          await this.addTimelineEvent(
            applicationId,
            "SET_ASIDE",
            `The form has ${onlyYou.length === 1 ? "a question" : `${onlyYou.length} questions`} only you should answer, and enough of those are waiting for you already. The job stays in your matches.`,
          );
          return { ...result, status: "skipped", state: AppState.IDLE, durationMs: Date.now() - start };
        }
      }
      bestStrategy = await this.knowledge.getBestStrategy(platform);
      const replayFlow = await this.knowledge.getReplayFlow(platform, jobUrl);

      this.logger.log(
        `Starting application: ${application.job.title} at ${application.job.company.name}`,
      );
      if (bestStrategy) {
        await this.addTimelineEvent(
          applicationId,
          "STARTING",
          `Loaded strategy (${bestStrategy.strategy}) with confidence ${Math.round(bestStrategy.confidence * 100)}%`,
        );
      }
      if (replayFlow) {
        await this.addTimelineEvent(
          applicationId,
          "STARTING",
          "Replayable platform flow found. Prioritizing known-good actions.",
        );
      }
      this.emitStatus(
        userId,
        applicationId,
        "STARTING",
        "Agent initialized...",
      );
      await this.addTimelineEvent(
        applicationId,
        "STARTING",
        "Automation workflow triggered",
      );

      // 2. Check rate limit
      const rateStatus = await this.rateLimiter.checkRate(userId, rateSite);
      if (!rateStatus.allowed) {
        this.emitStatus(
          userId,
          applicationId,
          "RATE_LIMITED",
          `Rate limited on ${platform}`,
        );
        await this.addTimelineEvent(
          applicationId,
          "RATE_LIMITED",
          `Rate limit exceeded for ${platform}. Retrying later.`,
        );
        this.logger.warn(
          `Rate limited on ${platform}. Next allowed: ${rateStatus.nextAllowedAt}`,
        );

        // Failed + lastError=rate_limited + nextRetryAt; retryCount is NOT incremented for this.
        const nextRetryAt =
          rateStatus.nextAllowedAt ?? new Date(Date.now() + 60 * 60 * 1000);
        // Always failed/rate_limited, even for a run claimed from needs_input: its Inbox item is already
        // answered, so re-parking would strand the row (no open item, no cron). The retry cron picks it up.
        step("fail");
        await this.persistOutcome(applicationId, userId, sm.state, {
          kind: "failed",
          reason: "rate_limited",
          nextRetryAt,
        });
        persisted = true;
        return {
          applicationId,
          status: "rate_limited",
          state: sm.state,
          pagesProcessed: 0,
          fieldsTotal: 0,
          fieldsFilled: 0,
          needsHuman: [],
          durationMs: Date.now() - start,
        };
      }

      // 3. Wait the adaptive delay
      const delay = rateStatus.suggestedDelayMs;
      this.logger.debug(`Waiting ${delay}ms (adaptive delay for ${platform})`);
      await this.addTimelineEvent(
        applicationId,
        "WAITING",
        `Respecting site delay (${(delay / 1000).toFixed(1)}s)`,
      );
      await new Promise((resolve) => setTimeout(resolve, delay));

      // 4. Tailor resume. start path: IDLE -match_job-> MATCHED -tailor_resume-> RESUME_TAILORED
      if (sm.state === AppState.IDLE) step("match_job");
      // The runner uploads the rendered PDF of the resume the application points at when it is a tailored
      // version, so tailoring follows the user's autopilot "tailor resume" setting on both paths. Retries
      // reuse a version already tailored for this job instead of tailoring again.
      if (await this.shouldTailor(userId, application.jobId, application.resumeId)) {
        this.emitStatus(
          userId,
          applicationId,
          "TAILORING",
          "Optimizing resume for job keywords...",
        );
        await this.addTimelineEvent(
          applicationId,
          "TAILORING",
          "Analyzing job description for keyword alignment",
        );

        try {
          const tailorResult = await this.resumeTailor.tailorForJob(
            userId,
            application.jobId,
            application.job.description,
            20,
          );
          if (tailorResult.savedId) {
            application.resumeId = tailorResult.savedId;
            const updatedApp = await this.prisma.application.update({
              where: { id: applicationId },
              data: { resumeId: tailorResult.savedId },
              include: APPLICATION_INCLUDE,
            });
            this.eventsGateway.sendToUser(
              userId,
              "applicationUpdated",
              shapeApplication(updatedApp),
            );
          }
          if (tailorResult.savedId) {
            this.emitStatus(
              userId,
              applicationId,
              "TAILORED",
              "Resume tailored successfully",
            );
            await this.addTimelineEvent(
              applicationId,
              "TAILORED",
              ["Optimized resume version created.", tailorResult.skillsNote, tailorResult.repairNote].filter(Boolean).join(" "),
            );
          } else if (tailorResult.groundingViolations?.length) {
            // The tailored version added details the master resume does not have: it was discarded.
            await this.addTimelineEvent(
              applicationId,
              "TAILORED",
              `Tailored resume discarded because it added details not in your resume (${tailorResult.groundingViolations.slice(0, 3).join("; ")}). Your original resume was used.`,
            );
          } else {
            await this.addTimelineEvent(applicationId, "TAILORED", "Your resume could not be tailored for this job. Your original resume was used.");
          }
        } catch (err: any) {
          const wait = err instanceof LlmError ? await this.tailoringWaitMs(applicationId, err) : null;
          if (wait !== null) {
            this.logger.warn(`Resume tailoring waits for ${applicationId}: ${err.message}`);
            await this.addTimelineEvent(applicationId, "RATE_LIMITED", "AI is busy. Your resume will be tailored when it is back, and then sent.", { waitsFor: TAILORING });
            throw this.rateLimitAbort(application, new LlmError("rate_limit", err.message, wait));
          }
          this.logger.warn(`Resume tailoring skipped: ${err.message}`);
          await this.addTimelineEvent(applicationId, "TAILORED", "Your resume could not be tailored for this job. Your original resume was used.");
        }
      }
      step("tailor_resume");

      // 5. Browser context. The server NEVER logs in or creates accounts: no stored credentials are used.
      contextKey = `user:${userId}`;
      step("check_account"); // state hop only; there is no account/login step any more

      const budgetMs = runBudgetMs();

      try {
        if (atsTarget) {
          step("start_filling");
          const stats = { fieldsTotal: 0, fieldsFilled: 0 };
          try {
            outcome = await this.atsRunner.run({
              application,
              adapter: atsTarget.adapter,
              ref: atsTarget.ref,
              userInitiated: opts.userInitiated === true,
              newPage: async () => {
                const p = await this.browser.getPage(contextKey!, platform);
                trackPage(p);
                return p;
              },
              markSubmitAttempt,
              budgetMs,
              startedAt: start,
              timeline: (status, details, metadata) => this.addTimelineEvent(applicationId, status, details, metadata),
              emit: (status, message) => this.emitStatus(userId, applicationId, status, message),
              stats,
            });
            step("submit");
          } catch (err: any) {
            if (err instanceof LlmError && err.kind === "rate_limit") {
              await this.addTimelineEvent(applicationId, "RATE_LIMITED", "AI provider busy. Retrying later.");
              throw this.rateLimitAbort(application, err);
            }
            throw err;
          } finally {
            totalFields = stats.fieldsTotal;
            totalFilled = stats.fieldsFilled;
          }
        } else {
          // The generic loop has no deterministic submit step the gate could sit in front of (any click may
          // end on a confirmation page), so for system-initiated runs that need approval, and for dry runs,
          // it is refused up front: park awaiting_approval / dry_run BEFORE any browsing. User-initiated and
          // approved runs pass.
          step("start_filling"); // FORM_FILLING is a parkable state
          await this.gate.assertMaySubmit(application, { site: application.job.url, userInitiated: opts.userInitiated === true });
        let page = await this.browser.getPage(contextKey, platform);
        trackPage(page);
          // 6. Navigate to the job URL
          this.emitStatus(
            userId,
            applicationId,
            "NAVIGATING",
            `Opening ${platform} application page...`,
          );
          await this.addTimelineEvent(
            applicationId,
            "NAVIGATING",
            `Navigating to ${jobUrl}`,
          );
          await page.goto(jobUrl, {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          });
          await this.browser.pause(2250);

          this.emitStatus(
            userId,
            applicationId,
            "FILLING",
            "Analyzing and filling application forms...",
          );
          await this.addTimelineEvent(
            applicationId,
            "FILLING",
            "Extracting form structure and required fields",
          );

          // 7. ReAct loop
          const MAX_ITERATIONS = 30;
          let apiErrorCount = 0;
          let lastApiError: string | null = null;

          for (let pageNum = 0; pageNum < MAX_ITERATIONS; pageNum++) {
            // Wall-clock budget: never hold a worker past it.
            if (Date.now() - start > budgetMs) {
              this.logger.warn(
                `Run budget (${budgetMs}ms) exceeded for ${applicationId}`,
              );
              throw new RunAbort({ kind: "needs_input", reason: "timeout" });
            }
            this.logger.debug(`Processing iteration ${pageNum + 1}`);

            // Exponential backoff for API failures
            if (apiErrorCount > 0) {
              const backoffMs = Math.min(1000 * Math.pow(2, apiErrorCount - 1), 30000); // Cap at 30s
              this.logger.log(`API error detected. Backing off for ${backoffMs}ms (attempt ${apiErrorCount})...`);
              await this.browser.pause(backoffMs + 500);
            }

            try {
              // Analyze the current page
              const analysis = await this.pageAnalyzer.analyzePage(page);
              apiErrorCount = 0; // Reset on success

              const observation = JSON.stringify({
                url: page.url(),
                scenario: analysis.scenario,
                pageType: analysis.pageType,
                fields: analysis.fields.length,
                buttons: analysis.buttons.slice(0, 8).map((b) => b.text),
                errors: analysis.errors,
              });
              unchangedIterations =
                observation === previousObservation ? unchangedIterations + 1 : 0;
              previousObservation = observation;

              flowPages.push({
                url: page.url(),
                pageType: analysis.pageType,
                fields: analysis.fields,
                filledData: [],
                selectorsUsed: analysis.actionSelector ? [analysis.actionSelector] : [],
                buttonsClicked: [],
              });

              // SMART MODAL HANDLING
              // Detect and handle "Autofill with Resume" style modals that appear right after clicking apply
              const isModalPage = await this.detectModalPresence(page);
              if (isModalPage && pagesProcessed === 0) {
                this.logger.debug(`Modal dialog detected on first page. Attempting smart handling...`);
                const modalHandled = await this.handleModalDialog(
                  page,
                  analysis,
                  applicationId,
                  userId,
                  page.url(),
                );

                if (modalHandled) {
                  this.logger.log(`Modal successfully handled. Re-analyzing page...`);
                  await this.browser.pause(1500);
                  continue; // Re-analyze the page after handling modal
                } else {
                  this.logger.warn(`Modal handling failed. Continuing with page analysis...`);
                }
              }

              // Captchas are never solved by us, and the run never waits for a person: park right away
              // with an Inbox item (the user finishes it in their own browser).
              if (analysis.captchaDetected) {
                allNeedsHuman.push("CAPTCHA detected");
                this.emitStatus(userId, applicationId, "CAPTCHA", "A captcha needs a person");
                await this.addTimelineEvent(applicationId, "CAPTCHA", "CAPTCHA detected. Parked in your Inbox.");
                throw await this.parking.parkCaptcha(userId, application);
              }

              // The server never logs in or creates accounts: a login wall is handed to the user's own browser.
              if (analysis.loginRequired || analysis.pageType === "login") {
                allNeedsHuman.push("Login required");
                await this.addTimelineEvent(applicationId, "PAUSED", "Site requires login. Parked in your Inbox.");
                throw await this.parking.parkRequiresExtension(userId, application);
              }

              // Handle recommended actions (like click_apply on job details page)
              if (analysis.recommendedAction === "click_apply") {
                if (looksLikeFinalSubmit(analysis)) await gatedMarkSubmitAttempt();
                // Watch for a new tab/window opening (set up before click!)
                const newPagePromise = page
                  .context()
                  .waitForEvent("page", { timeout: 5000 })
                  .catch(() => null);
                const clicked = await this.clickWithRealtimeDecision(
                  page,
                  analysis,
                  "Start the application flow from the current page or modal.",
                  applicationId,
                  platform,
                  page.url(),
                );

                if (clicked) {
                  const newPage = await newPagePromise;
                  if (newPage) {
                    this.logger.log(
                      "A new tab/window was opened! Switching focus to the new page...",
                    );
                    trackPage(newPage);
                    await newPage.waitForLoadState("networkidle").catch(() => {});
                    page = newPage; // UPDATE the orchestrator's page variable (old page stays tracked and is closed in finally)
                    continue; // Re-analyze the NEW page!
                  } else {
                    await page
                      .waitForLoadState("domcontentloaded", { timeout: 10000 })
                      .catch(() => {});
                    await this.browser.pause(2250);
                    continue; // Re-analyze the page after clicking apply
                  }
                } else {
                  this.logger.warn(
                    `Recommended action 'click_apply' failed on this cycle. Re-analyzing page.`,
                  );
                  await this.browser.pause(1500);
                  continue;
                }
              }

              // Handle recommended action: close_modal
              if (analysis.recommendedAction === "close_modal") {
                this.logger.log(`Executing recommended action: close_modal`);
                await this.addTimelineEvent(
                  applicationId,
                  "FILLING",
                  "Closing blocking modal as recommended by AI",
                );

                const closed = await this.clickWithRealtimeDecision(
                  page,
                  analysis,
                  "Close or dismiss the blocking modal without leaving the apply flow.",
                  applicationId,
                  platform,
                  page.url(),
                );

                if (!closed) {
                  this.logger.warn(
                    "AI close-modal action could not be executed on this cycle. Re-analyzing page for a new real-time action.",
                  );
                }

                await this.browser.pause(1500);
                continue; // Re-analyze the page after closing modal
              }

              // Handle recommended action: click_element
              if (analysis.recommendedAction === "click_element") {
                this.logger.log(`Executing recommended action: click_element`);
                // The chosen element may be the submit button itself: record the attempt first.
                if (looksLikeFinalSubmit(analysis)) await gatedMarkSubmitAttempt();

                const clicked = await this.clickWithRealtimeDecision(
                  page,
                  analysis,
                  "Advance the application using the correct next UI action.",
                  applicationId,
                  platform,
                  page.url(),
                );

                if (clicked) {
                  await this.browser.pause(2250);
                  continue; // Re-analyze the page after clicking
                } else {
                  this.logger.warn(
                    `Recommended action 'click_element' failed: neither text nor selector worked.`,
                  );
                }
              }

              // Handle confirmation/success pages
              if (analysis.pageType === "confirmation") {
                step("submit");
                outcome = { kind: "submitted" };
                this.emitStatus(
                  userId,
                  applicationId,
                  "SUCCESS",
                  "Application submitted successfully!",
                );
                await this.addTimelineEvent(
                  applicationId,
                  "SUBMITTED",
                  `Application complete. Confirmation detected on page ${pageNum + 1}`,
                  submittedAnswersMeta(flowPages),
                );
                this.logger.log("Application submitted successfully!");
                break;
              }

              // Handle error pages
              if (analysis.pageType === "error") {
                await this.addTimelineEvent(
                  applicationId,
                  "FAILED",
                  "Target site returned an error page during submission",
                );
                throw new RunAbort({ kind: "failed", reason: "site_error_page" });
              }

              // Handle informational/job_details without fields
              if (
                analysis.scenario === "informational" &&
                analysis.fields.length === 0 &&
                !analysis.submitButton &&
                !analysis.nextButton
              ) {
                this.logger.warn(
                  "Stuck on informational page without recommended action. Retrying analysis...",
                );
                await this.browser.pause(3000);
                continue;
              }

              // Fill the form
              if (analysis.fields.length > 0) {
                const fillResult = await this.formFiller.fillPage(
                  page,
                  userId,
                  application.job.company.name,
                  {
                    onPage: trackPage,
                    resumeId: application.resumeId,
                    jobTitle: application.job.title,
                    jobDescription: application.job.description,
                    beforeSubmit: gatedMarkSubmitAttempt,
                  },
                );
                // The filler may have switched tabs; keep working on the active one.
                if (fillResult.activePage && fillResult.activePage !== page) {
                  trackPage(fillResult.activePage);
                  page = fillResult.activePage;
                }
                totalFields += fillResult.fieldsTotal;
                totalFilled += fillResult.fieldsFilled;
                allNeedsHuman.push(...fillResult.needsHuman);

                if (fillResult.filledData.length > 0) {
                  flowPages[flowPages.length - 1].filledData = fillResult.filledData;
                  await this.addTimelineEvent(
                    applicationId,
                    "FILLING",
                    JSON.stringify({
                      message: `Auto-filled ${fillResult.fieldsFilled} fields on iteration ${pageNum + 1}`,
                      fields: fillResult.filledData,
                    }),
                  );
                } else {
                  await this.addTimelineEvent(
                    applicationId,
                    "FILLING",
                    `Analyzed page ${pageNum + 1}, no new fields to fill.`,
                  );
                }

                // Record discovered questions for future reference
                if (fillResult.needsHuman.length > 0) {
                  this.logger.debug(
                    `Recording ${fillResult.needsHuman.length} discovered questions...`,
                  );
                  for (const question of fillResult.needsHuman) {
                    try {
                      await this.discoveredQuestions.recordQuestion(userId, {
                        questionText: question,
                        fieldType: 'unknown', // Will be updated by user
                        company: application.job.company.name,
                        jobUrl: application.job.url,
                        platform: platform,
                      });
                    } catch (err: any) {
                      this.logger.warn(
                        `Failed to record discovered question: ${err.message}`,
                      );
                    }
                  }
                }

                // Required answers are missing (or a wall appeared): park immediately with an Inbox
                // item. The user's answers are saved to the Q&A bank and the run is re-enqueued.
                if (fillResult.needsInput) {
                  this.emitStatus(userId, applicationId, "PAUSED", "Waiting for your input");
                  if (fillResult.reason === "captcha") {
                    throw await this.parking.parkCaptcha(userId, application);
                  }
                  if (fillResult.reason === "login_required" || fillResult.reason === "requires_extension") {
                    throw await this.parking.parkRequiresExtension(userId, application);
                  }
                  if (fillResult.reason === "user_only") {
                    throw await this.parking.parkForUserOnly(userId, application, (fillResult.questions ?? []).map((q) => q.question));
                  }
                  const inboxQuestions = (fillResult.questions ?? []).map(pendingToInboxQuestion);
                  if (inboxQuestions.length > 0) {
                    throw await this.parking.parkQuestions(userId, application, inboxQuestions);
                  }
                  throw new RunAbort({
                    kind: "needs_input",
                    reason: fillResult.reason || "question_unanswered",
                    questions: fillResult.questions,
                  });
                }

                if (fillResult.submitted) {
                  step("submit");
                  outcome = { kind: "submitted" };
                  await this.addTimelineEvent(
                    applicationId,
                    "SUBMITTED",
                    "Form filler reported the application as submitted.",
                  submittedAnswersMeta(flowPages),
                  );
                  break;
                }
              }

              pagesProcessed++;

              // Try to advance to next page
              const clickResult = await this.formFiller.clickSubmit(page, analysis, {
                beforeSubmit: gatedMarkSubmitAttempt,
              });

              if (clickResult === "submitted") {
                await this.addTimelineEvent(
                  applicationId,
                  "SUBMITTING",
                  "Final submission button clicked",
                );
                // Wait for navigation
                await page
                  .waitForLoadState("domcontentloaded", { timeout: 15000 })
                  .catch(() => {});
                await this.browser.pause(3000);

                // Check if we landed on confirmation
                const postSubmit = await this.pageAnalyzer.analyzePage(page);
                if (postSubmit.pageType === "confirmation") {
                  step("submit");
                  outcome = { kind: "submitted" };
                  await this.addTimelineEvent(
                    applicationId,
                    "SUBMITTED",
                    "Post-submission check: Confirmation detected.",
                  submittedAnswersMeta(flowPages),
                  );
                  this.logger.log("Application submitted!");
                  break;
                }
                // The final click went out but no confirmation is visible. Never click submit again
                // (could double-submit): park as unconfirmed for the user to verify.
                throw new RunAbort({ kind: "needs_input", reason: SUBMIT_UNCONFIRMED });
              } else if (clickResult === "next_page") {
                await this.addTimelineEvent(
                  applicationId,
                  "NAVIGATING",
                  "Moving to next page of form",
                );
                await page
                  .waitForLoadState("domcontentloaded", { timeout: 10000 })
                  .catch(() => {});
                await this.browser.pause(1750);
              } else if (analysis.fields.length === 0) {
                // No button found and nothing to fill
                await this.addTimelineEvent(
                  applicationId,
                  "ERROR",
                  "Could not find a next/submit button on the current page",
                );
                throw new RunAbort({ kind: "needs_input", reason: "no_progress" });
              }

              if (unchangedIterations >= 3) {
                await this.addTimelineEvent(
                  applicationId,
                  "PAUSED",
                  "ReAct loop detected no meaningful page change for multiple iterations.",
                );
                throw new RunAbort({ kind: "needs_input", reason: "no_progress" });
              }
            } catch (err: any) {
              if (err instanceof RunAbort) throw err;
              // The submit was already confirmed: a failing side effect must not undo it.
              if (outcome?.kind === "submitted" || sm.state === AppState.SUBMITTED) {
                this.logger.warn(
                  `Post-submit step failed for ${applicationId} (${err.message}); keeping the submitted outcome`,
                );
                outcome = { kind: "submitted" };
                break;
              }
              // A wait state cannot be resumed after an error: park instead of looping.
              const waitOutcome = needsInputOutcomeForWaitState(sm.state);
              if (waitOutcome) {
                this.logger.warn(
                  `Iteration failed in ${sm.state} (${err.message}); parking the run`,
                );
                throw new RunAbort(waitOutcome);
              }
              // Every model is rate-limited or cooling down: retrying in-loop just burns the
              // budget. Park the run until the soonest cooldown ends (does not consume a retry).
              if (err instanceof LlmError && err.kind === "rate_limit") {
                this.logger.warn(`LLM rate-limited for ${applicationId}; rescheduling`);
                await this.addTimelineEvent(applicationId, "RATE_LIMITED", "AI provider busy. Retrying later.");
                throw this.rateLimitAbort(application, err);
              }
              apiErrorCount++;
              lastApiError = err.message;
              this.logger.warn(`Iteration ${pageNum + 1} failed: ${err.message}`);

              if (apiErrorCount >= 3) {
                this.logger.error(`Too many errors (${apiErrorCount}). Giving up on this application.`);
                await this.addTimelineEvent(
                  applicationId,
                  "ERROR",
                  `Repeated errors: ${lastApiError}`,
                );
                throw new RunAbort({
                  kind: "failed",
                  reason: shortReason(lastApiError),
                });
              }
              // Continue to next iteration with backoff
              continue;
            }
          }

          if (!outcome) {
            // The loop ran out of iterations without reaching a verdict.
            throw new RunAbort({ kind: "needs_input", reason: "max_iterations" });
          }
        }
      } catch (err: any) {
        if (!(err instanceof RunAbort)) throw err;
        outcome = err.outcome;
      }

      // 9. Persist the verdict FIRST. Everything after this is best-effort bookkeeping and can
      // never change the stored outcome (a saved submit must not be overwritten to failed).
      const verdict: RunOutcome = outcome ?? {
        kind: "needs_input",
        reason: "max_iterations",
      };
      let finalOutcome = finalizeOutcome(
        this.applyOutcomeToMachine(sm, finalizeOutcome(verdict, submitAttempted)),
        submitAttempted,
      );
      // Every park needs something for the user to act on: add the generic Inbox item if no
      // specific one was created (timeout, no_progress, max_iterations, an unconfirmed submit, ...).
      if (finalOutcome.kind === "needs_input") {
        finalOutcome = await this.parking.ensureItem(userId, application, finalOutcome);
      }
      await this.persistOutcome(applicationId, userId, sm.state, finalOutcome);
      persisted = true;

      const run: ApplicationRun = {
        applicationId,
        status:
          finalOutcome.kind === "submitted"
            ? "success"
            : finalOutcome.kind === "needs_input"
              ? "needs_human"
              : finalOutcome.kind === "skipped"
                ? "skipped"
                : "error",
        state: sm.state,
        pagesProcessed,
        fieldsTotal: totalFields,
        fieldsFilled: totalFilled,
        needsHuman: allNeedsHuman,
        error:
          finalOutcome.kind === "failed" ? finalOutcome.reason : undefined,
        durationMs: Date.now() - start,
      };
      persistedRun = run;

      const safely = async (label: string, fn: () => Promise<unknown>) => {
        try {
          await fn();
        } catch (e: any) {
          this.logger.warn(`Post-persist step "${label}" failed: ${e?.message ?? e}`);
        }
      };

      // 10. Best-effort bookkeeping.
      if (finalOutcome.kind !== "failed") {
        await safely("closeOutdated", () =>
          this.parking.closeOutdated(userId, applicationId, new Date(start), finalOutcome.kind === "submitted"),
        );
      }
      await safely("notify", () => this.notifyOutcome(userId, application, finalOutcome));
      await safely("rateLimiter.recordAction", () =>
        this.rateLimiter.recordAction(userId, rateSite),
      );
      // Only site-attributable results tune the platform's pacing: an AI outage
      // (rate_limited) or an unanswered question (needs_input) says nothing about the site.
      if (
        finalOutcome.kind === "submitted" ||
        (finalOutcome.kind === "failed" && finalOutcome.reason !== "rate_limited")
      ) {
        await safely("rateLimiter.adaptiveFeedback", () =>
          this.rateLimiter.adaptiveFeedback(
            userId,
            rateSite,
            finalOutcome.kind === "submitted",
          ),
        );
      }
      await safely("automationLog", () =>
        this.prisma.automationLog.create({
          data: {
            userId,
            agent: "orchestrator",
            action: "apply",
            status:
              finalOutcome.kind === "submitted"
                ? "success"
                : finalOutcome.kind === "failed"
                  ? "failed"
                  : "partial",
            details: JSON.stringify({
              applicationId,
              pagesProcessed,
              totalFields,
              totalFilled,
              needsHuman: allNeedsHuman,
              finalState: sm.state,
              outcome: finalOutcome.kind,
              reason: "reason" in finalOutcome ? finalOutcome.reason : undefined,
              iterations: pagesProcessed,
            }),
            duration: Date.now() - start,
          },
        }),
      );

      if (finalOutcome.kind === "submitted") {
        await safely("knowledge.recordSuccess", () =>
          this.knowledge.recordSuccess(platform, jobUrl, {
            pages: flowPages,
            totalDurationMs: Date.now() - start,
            strategy: bestStrategy?.strategy || "react-default",
          }),
        );

        // Record the job application pattern for future prioritization
        await safely("jobApplicationPattern.recordPattern", async () => {
          const durationMs = Date.now() - start;
          const isEasyApply =
            platform.toLowerCase() === "linkedin" &&
            flowPages.some((p) => p.url.includes("linkedin.com"));

          await this.jobApplicationPattern.recordPattern(userId, {
            url: jobUrl,
            jobTitle: application.job.title,
            company: application.job.company.name,
            platform: platform,
            isEasyApply: isEasyApply,
            patternType: isEasyApply ? "easy_apply" : "external_ats",
            formFieldCount: totalFields,
            estimatedTime: durationMs,
            metadata: {
              pageCount: flowPages.length,
              fieldsTotal: totalFields,
              fieldsFilled: totalFilled,
            },
          });
          this.logger.debug(`Recorded job application pattern for ${jobUrl}`);
        });
      } else if (finalOutcome.kind !== "skipped") {
        await safely("knowledge.recordFailure", () =>
          this.knowledge.recordFailure(
            platform,
            jobUrl,
            `Application ended without submission: ${finalOutcome.reason}`,
            { finalState: sm.state, needsHuman: allNeedsHuman, pagesProcessed },
          ),
        );
      }

      return { ...run, durationMs: Date.now() - start };
    } catch (err: any) {
      // Once the outcome is persisted nothing below may write anything.
      if (persisted && persistedRun) {
        this.logger.error(
          `Post-persist error for ${applicationId} (outcome already saved): ${err?.message ?? err}`,
        );
        return persistedRun;
      }

      const aborted = err instanceof RunAbort ? err.outcome : null;
      const reason =
        aborted && "reason" in aborted ? aborted.reason : shortReason(err);
      this.logger.error(`Application flow failed: ${err?.message ?? err}`);

      // A confirmed submit stays submitted; an unconfirmed submit click never becomes `failed`.
      const base: RunOutcome =
        outcome?.kind === "submitted"
          ? outcome
          : (aborted ?? { kind: "failed", reason });
      let fallback = finalizeOutcome(base, submitAttempted);
      if (fallback.kind === "needs_input" && application?.job) {
        fallback = await this.parking.ensureItem(userId, application, fallback);
      }
      const fallbackReason =
        "reason" in fallback ? fallback.reason : undefined;

      try {
        await this.persistOutcome(
          applicationId,
          userId,
          outcomeToState(fallback),
          fallback,
        );
        persisted = true;
        if (application?.job) {
          await this.notifyOutcome(userId, application, fallback).catch(() => {});
        }
        if (fallback.kind === "failed") {
          await this.addTimelineEvent(
            applicationId,
            "FAILED",
            `Application flow failed: ${reason}`,
          );
        }
      } catch (dbErr: any) {
        this.logger.error(
          `Failed to update application error status in DB: ${dbErr.message}`,
        );
      }
      await this.knowledge
        .recordFailure(platform, jobUrl, fallbackReason ?? reason, { applicationId })
        .catch(() => {});

      return {
        applicationId,
        status:
          fallback.kind === "submitted"
            ? "success"
            : fallback.kind === "needs_input"
              ? "needs_human"
              : fallback.kind === "skipped"
                ? "skipped"
                : "error",
        state: outcomeToState(fallback),
        pagesProcessed,
        fieldsTotal: totalFields,
        fieldsFilled: totalFilled,
        needsHuman: allNeedsHuman,
        error: fallback.kind === "submitted" ? undefined : fallbackReason,
        durationMs: Date.now() - start,
      };
    } finally {
      // 8. Close EVERY page opened during the run, then save the session.
      for (const p of openPages) {
        try {
          if (!p.isClosed?.()) await p.close();
        } catch {
          // already closed
        }
      }
      openPages.clear();
      if (contextKey) {
        await this.browser
          .saveSession(contextKey)
          .catch((e: any) =>
            this.logger.warn(`Failed to save session: ${e.message}`),
          );
      }
    }
  }

  /**
   * An LLM rate limit always ends the run as failed/rate_limited with a nextRetryAt, whatever the prior
   * state was (a re-park would strand a run whose Inbox item is already answered). Does not consume a retry.
   */
  private rateLimitAbort(_application: any, err: LlmError): RunAbort {
    return new RunAbort({
      kind: "failed",
      reason: "rate_limited",
      nextRetryAt: new Date(Date.now() + Math.max(err.retryAfterMs ?? 60_000, 30_000)),
    });
  }

  /**
   * Outcome notifications. needs_input is NOT notified here: creating its Inbox item already did.
   * A failure is only worth a notification once the automatic retries are used up.
   */
  private async notifyOutcome(userId: string, application: any, outcome: RunOutcome) {
    if (!userId || !application?.job) return;
    const label = `${application.job.title} at ${application.job.company.name}`;
    if (outcome.kind === "submitted") {
      await this.notifications.notify(userId, {
        kind: "applied",
        applicationId: application.id,
        title: `Applied: ${label}`,
        link: "/applications",
      });
    } else if (
      outcome.kind === "failed" &&
      outcome.reason !== "rate_limited" &&
      (application.retryCount ?? 0) >= MAX_AUTO_RETRIES
    ) {
      await this.notifications.notify(userId, {
        kind: "failed",
        applicationId: application.id,
        title: `Couldn't apply: ${label}`,
        body: plainFailureReason(outcome.reason),
        link: "/applications",
      });
    }
  }

  /**
   * Moves the machine into the state matching the outcome (submit | park | fail).
   * If the FSM rejects the transition, logs it and downgrades the outcome to `failed`.
   */
  private applyOutcomeToMachine(
    sm: ApplicationStateMachine,
    outcome: RunOutcome,
  ): RunOutcome {
    // `submit` was already fired when the confirmation was seen; do not fire it twice.
    if (outcome.kind === "submitted" && sm.state === AppState.SUBMITTED) {
      return outcome;
    }
    const action =
      outcome.kind === "submitted"
        ? "submit"
        : outcome.kind === "needs_input"
          ? "park"
          : outcome.kind === "skipped"
            ? "skip"
            : "fail";
    const from = sm.state;
    if (sm.transition(action)) return outcome;

    this.logger.error(
      `State machine rejected ${from} --[${action}]--> ???; failing the run`,
    );
    const failed: RunOutcome = {
      kind: "failed",
      reason: `invalid_transition:${from}:${action}`,
    };
    // `fail` may itself be invalid from this state; the persisted state is forced to FAILED below.
    if (!sm.transition("fail")) {
      this.logger.error(`State machine also rejected ${from} --[fail]--> ???`);
    }
    return failed;
  }

  /**
   * Persists the run's terminal/parked outcome in one write: status (via mapStateToStatus),
   * stateMachineState, appliedAt, lastError, nextRetryAt. Also saves the pending questions
   * for needs_input and broadcasts the update.
   */
  private async persistOutcome(
    applicationId: string,
    userId: string,
    state: AppState,
    outcome: RunOutcome,
    opts: { skipTimeline?: boolean } = {},
  ) {
    // A failed outcome is always persisted as FAILED, even if the machine could not transition.
    const effectiveState =
      outcome.kind === "submitted" ? state : outcomeToState(outcome);
    // failed/needs_input can never downgrade a row that is already submitted.
    const res = await this.prisma.application.updateMany({
      where: terminalWriteWhere(applicationId, outcome),
      data: buildTerminalUpdate(outcome, effectiveState),
    });
    if (res.count === 0) {
      this.logger.warn(
        `Not persisting ${outcome.kind} for ${applicationId}: row is missing or already submitted`,
      );
      return null;
    }

    // The outcome is saved; the rest is best-effort and must not throw.
    try {
      if (outcome.kind === "skipped") {
        await this.addTimelineEvent(applicationId, "SKIPPED", outcome.details);
      }
      if (outcome.kind === "needs_input") {
        if (!opts.skipTimeline) {
          await this.addTimelineEvent(
            applicationId,
            "NEEDS_INPUT",
            JSON.stringify({
              reason: outcome.reason,
              questions: outcome.questions ?? [],
            }),
          );
        }
        this.emitStatus(
          userId,
          applicationId,
          "NEEDS_INPUT",
          `Needs your input (${outcome.reason})`,
        );
      }
      const updated = await this.prisma.application.findUnique({
        where: { id: applicationId },
        include: APPLICATION_INCLUDE,
      });
      if (userId && updated)
        this.eventsGateway.sendToUser(userId, "applicationUpdated", shapeApplication(updated));
      return updated;
    } catch (err: any) {
      this.logger.warn(
        `Outcome saved but follow-up notifications failed for ${applicationId}: ${err.message}`,
      );
      return null;
    }
  }

  private async addTimelineEvent(
    applicationId: string,
    status: string,
    details?: string,
    metadata?: Record<string, unknown>,
  ) {
    return this.prisma.applicationTimeline.create({
      data: {
        applicationId,
        status,
        details,
        ...(metadata ? { metadata: metadata as any } : {}),
        automated: true,
      },
    });
  }
}
