import { Injectable, Logger } from '@nestjs/common';
import { cleanQuestionText } from '../../common/form-rules/question-text';
import { InboxService } from '../inbox/inbox.service';
import type { InboxQuestion } from '../inbox/inbox.types';
import { NotificationsService } from '../notifications/notifications.service';
import { RunAbort, RunOutcome } from './run-outcome';

/** The slice of an application every park needs (title/company for wording, match info for approvals). */
export interface ParkApp {
  id: string;
  matchScore?: number | null;
  matchSource?: string | null;
  matchReason?: string | null;
  job: { title: string; url: string; platform: string; company: { name: string } };
}

export const SUBMIT_UNCONFIRMED_TEXT =
  "We clicked submit but couldn't confirm. Check your email for a confirmation or security code.";

/** Plain-language wording for reasons parked without a dedicated Inbox kind. */
const REASON_TEXT: Record<string, { title: string; body: string }> = {
  captcha: {
    title: 'A captcha blocked this application',
    body: 'The site showed a captcha, which we never solve. Open the job in your browser to finish it.',
  },
  submit_unconfirmed: { title: SUBMIT_UNCONFIRMED_TEXT, body: SUBMIT_UNCONFIRMED_TEXT },
  timeout: {
    title: 'This application took too long',
    body: 'The run hit its time limit before finishing. Nothing was submitted.',
  },
  no_progress: {
    title: "We couldn't move past this form",
    body: 'The form did not advance, so we stopped. Nothing was submitted.',
  },
  max_iterations: {
    title: "We couldn't finish this form",
    body: 'The form took more steps than we allow. Nothing was submitted.',
  },
  otp: { title: 'A verification code is needed', body: 'The site asked for a one-time code. Open the job in your browser.' },
};

/**
 * Parks a run on the user: every "needs a human" moment becomes an Inbox item + a notification and the
 * run ends immediately (a worker is never blocked waiting). Each method returns the `RunAbort` to throw;
 * its outcome is flagged `inboxCreated` so the orchestrator does not add a second item.
 *
 * Item creation errors propagate (the run then fails and is retried) rather than silently stranding an
 * application in needs_input with nothing for the user to act on. `notify` itself never throws.
 */
@Injectable()
export class ParkingService {
  private readonly logger = new Logger(ParkingService.name);

  constructor(
    private readonly inbox: InboxService,
    private readonly notifications: NotificationsService,
  ) {}

  private label(app: ParkApp): string {
    return `${app.job.title} at ${app.job.company.name}`;
  }

  private abort(reason: string, extra: Partial<Extract<RunOutcome, { kind: 'needs_input' }>> = {}): RunAbort {
    return new RunAbort({ kind: 'needs_input', reason, inboxCreated: true, ...extra });
  }

  /** A new run has ended: what earlier runs left in the Inbox about how they ended no longer counts. */
  closeOutdated(userId: string, applicationId: string, startedAt: Date, submitted: boolean): Promise<void> {
    return this.inbox.closeOutdated(userId, applicationId, startedAt, submitted);
  }

  /** Unanswerable required fields -> one question item. */
  async parkQuestions(userId: string, app: ParkApp, questions: InboxQuestion[]): Promise<RunAbort> {
    await this.inbox.createQuestionItem(userId, app.id, questions);
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      applicationId: app.id,
      title: `${questions.length} question${questions.length === 1 ? '' : 's'} need your answer`,
      body: this.label(app),
      link: '/inbox',
      notVia: ['telegram'], // it asks the questions themselves
    });
    return this.abort('question_unanswered', {
      questions: questions.map((q) => ({
        question: q.label,
        fieldType: q.fieldType,
        options: q.options,
        required: q.required,
        selector: q.key,
      })),
    });
  }

  /** Ready to submit; waits for the user's yes (approval gate). */
  async parkApproval(
    userId: string,
    app: ParkApp,
    preview?: { label: string; value: string; required: boolean }[],
  ): Promise<RunAbort> {
    await this.inbox.createApprovalItem(userId, app.id, {
      title: `Ready to submit: ${this.label(app)}`,
      matchScore: app.matchScore ?? null,
      matchReason: app.matchReason ?? null,
      ...(preview ? { preview } : {}),
    });
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      applicationId: app.id,
      title: 'Approve this application',
      body: `Ready to submit: ${this.label(app)}`,
      link: '/inbox',
    });
    return this.abort('awaiting_approval');
  }

  /** A generic informational item (dry run, fill failures, submit rejected/unconfirmed, ...). */
  async parkInfo(
    userId: string,
    app: ParkApp,
    reason: string,
    item: { title: string; body?: string; payload?: Record<string, unknown> },
    extra: Partial<Extract<RunOutcome, { kind: 'needs_input' }>> = {},
  ): Promise<RunAbort> {
    await this.inbox.createItem(userId, {
      kind: 'info',
      title: item.title,
      applicationId: app.id,
      payload: { reason, job: this.label(app), url: app.job.url, ...(item.body ? { message: item.body } : {}), ...(item.payload ?? {}) },
    });
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      applicationId: app.id,
      title: item.title,
      body: item.body ?? this.label(app),
      link: '/inbox',
      page: app.job.url,
    });
    return this.abort(reason, extra);
  }

  /** A CAPTCHA the user did not answer. Nothing but the user ever answers one. */
  async parkCaptcha(
    userId: string,
    app: ParkApp,
    extra: Partial<Extract<RunOutcome, { kind: 'needs_input' }>> = {},
    more: { why?: string; kept?: unknown[] } = {},
  ): Promise<RunAbort> {
    await this.inbox.createItem(userId, {
      kind: 'captcha',
      title: `Captcha: ${this.label(app)}`,
      applicationId: app.id,
      payload: { url: app.job.url, platform: app.job.platform, ...(more.why ? { why: more.why } : {}), ...(more.kept?.length ? { kept: more.kept } : {}) } as Record<string, unknown>,
    });
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      applicationId: app.id,
      title: REASON_TEXT.captcha.title,
      body: `${this.label(app)}. We never solve these. Open the form, do the check and send it yourself.`,
      link: '/inbox',
      page: app.job.url,
      handsNeeded: true,
      notVia: ['telegram'], // it offers another try there, with buttons, once quiet hours are over
    });
    return this.abort('captcha', extra);
  }

  /** The apply flow needs the user's own logged-in browser session (extension). */
  async parkRequiresExtension(userId: string, app: ParkApp): Promise<RunAbort> {
    await this.inbox.createItem(userId, {
      kind: 'login',
      title: 'Apply in your browser',
      applicationId: app.id,
      payload: { url: app.job.url, platform: app.job.platform },
    });
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      applicationId: app.id,
      title: 'Apply in your browser',
      body: `${this.label(app)} needs you to be signed in.`,
      link: '/inbox',
      page: app.job.url,
    });
    return this.abort('requires_extension');
  }

  /** We have no record that this site's terms allow automatic submitting, so the user presses Submit. */
  async parkSiteNotAllowed(userId: string, app: ParkApp): Promise<RunAbort> {
    await this.inbox.createItem(userId, {
      kind: 'login',
      title: `Finish in your browser: ${this.label(app)}`,
      applicationId: app.id,
      payload: {
        url: app.job.url,
        platform: app.job.platform,
        reason: 'site_not_allowed',
        message: 'We don’t press Submit on this site for you. Open it to fill the form, then send it yourself. Nothing was submitted.',
      },
    });
    await this.notifications.notify(userId, { kind: 'needs_input', applicationId: app.id, title: 'Finish this one in your browser', body: this.label(app), link: '/inbox', page: app.job.url });
    return this.abort('requires_extension');
  }

  /** The form asks something only the user may answer (visa, legal, personal, terms): they finish it in their own browser. */
  async parkForUserOnly(userId: string, app: ParkApp, labels: string[]): Promise<RunAbort> {
    const questions = [...new Set(labels.map(cleanQuestionText).filter(Boolean))].slice(0, 20);
    await this.inbox.createItem(userId, {
      kind: 'login',
      title: `Finish in your browser: ${this.label(app)}`,
      applicationId: app.id,
      payload: {
        url: app.job.url,
        platform: app.job.platform,
        reason: 'user_only_questions',
        message: `This form has ${questions.length === 1 ? 'a question' : `${questions.length} questions`} only you should answer. We never sign, or accept terms, for you. Nothing was submitted.`,
        onlyYou: questions,
      },
    });
    await this.notifications.notify(userId, {
      kind: 'needs_input',
      applicationId: app.id,
      title: 'Finish this one in your browser',
      body: this.label(app),
      link: '/inbox',
      page: app.job.url,
    });
    return this.abort('requires_extension');
  }

  /**
   * Safety net used by the orchestrator: a needs_input outcome that no specific park created an item
   * for (timeout, no_progress, max_iterations, an unconfirmed submit found by finalizeOutcome, ...).
   */
  async ensureItem(userId: string, app: ParkApp, outcome: Extract<RunOutcome, { kind: 'needs_input' }>) {
    if (outcome.inboxCreated) return outcome;
    const text = REASON_TEXT[outcome.reason] ?? {
      title: `We need you: ${this.label(app)}`,
      body: `The run stopped (${outcome.reason}). Nothing was submitted.`,
    };
    try {
      await this.parkInfo(userId, app, outcome.reason, { title: text.title, body: text.body });
      return { ...outcome, inboxCreated: true };
    } catch (err: any) {
      this.logger.warn(`Could not create an Inbox item for ${app.id} (${outcome.reason}): ${err?.message ?? err}`);
      return outcome;
    }
  }
}
