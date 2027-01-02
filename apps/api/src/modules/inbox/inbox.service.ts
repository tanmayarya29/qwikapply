import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { saveAnswers } from '../profile/saved-answers';
import { choiceLimit, joinChoices, splitChoices } from '../../common/form-rules/multi-choice';
import { homeOf } from '../jobs/only-sponsored';
import { toRemote, toVisa } from '../jobs/who-can-apply';
import { isUserOnly } from '../../common/form-rules/user-only';
import { questionIdentity, questionSimilarity, saysTooLittle } from '../profile/answer-resolver';
import { PersonalAnswersService } from '../personal-answers/personal-answers.service';
import { AppStatus, skippedUpdate } from '../applications/statuses';
import { TERMS_OPTIONS } from '../personal-answers/terms';
import { STANDING_QUESTIONS, standingKey, standingValue, type StandingKey } from '../personal-answers/standing';
import { traitKey, type PersonalField } from '../personal-answers/personal-answers';
import { mergePatches, profilePatchFromAnswer } from './profile-writeback';
import type { InboxQuestionGroupDto } from './dto/inbox-response.dto';
import { AnswerInboxItemDto, INBOX_KINDS, INBOX_STATUSES, InboxKind } from './dto/inbox.dto';
import { InboxQuestion, InboxResolvedEvent, InboxResolvedListener, takesSeveral } from './inbox.types';

export const INBOX_ITEM_INCLUDE = {
  application: {
    select: {
      id: true,
      status: true,
      matchScore: true,
      matchReason: true,
      job: {
        select: {
          id: true,
          title: true,
          url: true,
          platform: true,
          location: true,
          sponsorship: true,
          sponsorshipQuote: true,
          remote: true,
          countries: true,
          company: { select: { id: true, name: true, logoUrl: true, sponsorRecords: true } },
        },
      },
    },
  },
} as const;

/** What is known about a visa, in place of the fields it is worked out from. */
function withVisa(item: any, home: string[]) {
  const job = item.application?.job;
  if (!job) return item;
  const { sponsorship: _s, sponsorshipQuote: _q, countries: _c, company: { sponsorRecords: _r, ...company }, ...rest } = job;
  return { ...item, application: { ...item.application, job: { ...rest, company, visa: toVisa(job, home), remote: toRemote(job, home) } } };
}

/** The same question on two forms. A work permit question is the same one only when it is about the same country. */
const questionNorm = (q: InboxQuestion) => (q.terms ? `terms|${q.terms.id}` : q.personal ? `${questionIdentity(q.label, q.key)}|${q.country ?? ''}` : questionIdentity(q.label, q.key));
/** Visa, legal and personal questions are asked only when marked as allowed by the user. Signatures and terms never are. */
const mayAsk = (q: InboxQuestion) => q.personal === true || !isUserOnly(q.label, q.key);
const questionId = (q: InboxQuestion) =>
  createHash('sha256').update([questionNorm(q), ...(q.options ?? [])].join('|')).digest('hex').slice(0, 16);
/** What stays on the inbox row: ordinary answers as given, personal ones only as a mark, since those are kept encrypted. */
const forRecord = (questions: InboxQuestion[], answers: Record<string, string>) =>
  Object.fromEntries(questions.filter((q) => answers[q.key]).map((q) => [q.key, q.personal ? 'Saved privately' : answers[q.key]]));
const askable = (payload: unknown): InboxQuestion[] => ((payload as any)?.questions ?? []).filter(mayAsk);
const traceText = (kind: string, approved?: boolean) =>
  kind === 'question' ? 'You answered its questions' : kind === 'approval' ? (approved ? 'You approved it' : 'You decided against it') : 'You finished the step it was waiting for';
const isChoice = (q: InboxQuestion) => (q.fieldType === 'select' || q.fieldType === 'radio') && !!q.options?.length;
const limitOf = (q: InboxQuestion) => q.max ?? choiceLimit(q.label) ?? Infinity;
/** Is this one of the form's choices, or as many of them as it takes? */
function fits(q: InboxQuestion, answer: string): boolean {
  if (!isChoice(q)) return true;
  const chosen = splitChoices(answer);
  return chosen.length > 0 && chosen.length <= (takesSeveral(q) ? limitOf(q) : 1) && chosen.every((c) => q.options!.includes(c));
}
/** The question as the Inbox shows it. */
function shown({ draftTries: _tries, draftTriedAt: _at, written: _written, ...q }: InboxQuestion): InboxQuestion {
  if (!isChoice(q) || !takesSeveral(q)) return q;
  const max = limitOf(q);
  return { ...q, multiple: true, ...(max < q.options!.length ? { max } : {}) };
}

const agrees = (answer: string) => answer === TERMS_OPTIONS[0];
const fieldOf = (q: InboxQuestion) => ({ ...q, fieldType: q.fieldType as PersonalField['fieldType'] });
const topicId = (topic: string) => createHash('sha256').update(`topic|${topic}`).digest('hex').slice(0, 16);

/** Looks again at the user's waiting questions and lets applications with none left go on. Returns those. */
export type QuestionSettler = (userId: string) => Promise<string[]>;

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);
  private readonly listeners: InboxResolvedListener[] = [];

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly personal?: PersonalAnswersService,
  ) {}

  private settler: QuestionSettler | null = null;

  /** After each answer, for questions in other words that it settles too. */
  settleWith(settler: QuestionSettler): void {
    this.settler = settler;
  }

  private async settleMore(userId: string): Promise<string[]> {
    try {
      return (await this.settler?.(userId)) ?? [];
    } catch (err: any) {
      this.logger.warn(`Could not look again at waiting questions: ${err.message}`);
      return [];
    }
  }

  /** Subscribe to resolved events (the pipeline uses this to re-enqueue). Returns an unsubscribe fn. */
  onResolved(cb: InboxResolvedListener): () => void {
    this.listeners.push(cb);
    return () => {
      const i = this.listeners.indexOf(cb);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  private async emit(e: InboxResolvedEvent) {
    for (const l of [...this.listeners]) {
      try {
        await l(e);
      } catch (err) {
        this.logger.error(`Inbox resolved listener failed: ${(err as Error).message}`);
      }
    }
  }

  private async loadApplication(userId: string, applicationId: string) {
    const app = await this.prisma.application.findFirst({
      where: { id: applicationId, userId },
      select: { id: true, job: { select: { title: true, company: { select: { name: true } } } } },
    });
    if (!app) throw new NotFoundException('Application not found');
    return app;
  }

  private questionTitle(count: number, jobTitle?: string, company?: string) {
    const base = `${count} question${count === 1 ? '' : 's'}`;
    return jobTitle ? `${base} for ${jobTitle}${company ? ` at ${company}` : ''}` : base;
  }

  /** One open question item per application: new questions are merged into it by key. */
  async createQuestionItem(userId: string, applicationId: string, asked: InboxQuestion[]) {
    const questions = asked.filter(mayAsk);
    if (!questions.length) throw new BadRequestException('At least one question is required');
    const app = await this.loadApplication(userId, applicationId);

    const existing = await this.prisma.inboxItem.findFirst({
      where: { userId, applicationId, kind: 'question', status: 'open' },
    });

    if (existing) {
      const current = askable(existing.payload);
      const byKey = new Map(current.map((q) => [q.key, q]));
      for (const q of questions) byKey.set(q.key, q);
      const merged = [...byKey.values()];
      return this.prisma.inboxItem.update({
        where: { id: existing.id },
        data: {
          payload: { ...(existing.payload as object), questions: merged } as any,
          title: this.questionTitle(merged.length, app.job?.title, app.job?.company?.name),
          questionKey: questionNorm(merged[0]) || null,
        },
      });
    }

    return this.prisma.inboxItem.create({
      data: {
        userId,
        applicationId,
        kind: 'question',
        title: this.questionTitle(questions.length, app.job?.title, app.job?.company?.name),
        payload: { questions } as any,
        questionKey: questionNorm(questions[0]) || null,
      },
    });
  }

  /** One open approval per application. */
  async createApprovalItem(
    userId: string,
    applicationId: string,
    data: { title: string; matchScore?: number | null; matchReason?: string | null; preview?: { label: string; value: string; required: boolean }[] },
  ) {
    await this.loadApplication(userId, applicationId);
    const payload = { matchScore: data.matchScore ?? null, matchReason: data.matchReason ?? null, ...(data.preview ? { preview: data.preview } : {}) };
    const existing = await this.prisma.inboxItem.findFirst({
      where: { userId, applicationId, kind: 'approval', status: 'open' },
    });
    if (existing) {
      return this.prisma.inboxItem.update({ where: { id: existing.id }, data: { title: data.title, payload } });
    }
    return this.prisma.inboxItem.create({
      data: { userId, applicationId, kind: 'approval', title: data.title, payload },
    });
  }

  async createItem(
    userId: string,
    data: {
      kind: 'login' | 'captcha' | 'info';
      title: string;
      applicationId?: string;
      payload?: Record<string, unknown>;
      priority?: number;
    },
  ) {
    if (!['login', 'captcha', 'info'].includes(data.kind)) throw new BadRequestException('Invalid kind');
    if (data.applicationId) await this.loadApplication(userId, data.applicationId);
    return this.prisma.inboxItem.create({
      data: {
        userId,
        applicationId: data.applicationId ?? null,
        kind: data.kind,
        title: data.title,
        payload: (data.payload ?? {}) as any,
        priority: data.priority ?? 0,
      },
    });
  }

  async list(userId: string, q: { status?: (typeof INBOX_STATUSES)[number]; kind?: InboxKind; cursor?: string; limit?: number } = {}) {
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 50);
    const rows = await this.prisma.inboxItem.findMany({
      where: { userId, ...(q.status ? { status: q.status } : {}), ...(q.kind ? { kind: q.kind } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      include: INBOX_ITEM_INCLUDE,
    });
    const home = await homeOf(this.prisma, userId);
    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((row) => withVisa(row, home)).map((it: any) =>
      it.kind === 'question' && Array.isArray(it.payload?.questions)
        ? { ...it, payload: { ...it.payload, questions: askable(it.payload) } }
        : it,
    );
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  async counts(userId: string) {
    const groups = await this.prisma.inboxItem.groupBy({
      by: ['kind'],
      where: { userId, status: 'open' },
      _count: { _all: true },
    });
    const byKind: Record<string, number> = Object.fromEntries(INBOX_KINDS.map((k) => [k, 0]));
    let total = 0;
    for (const g of groups) {
      byKind[g.kind] = g._count._all;
      total += g._count._all;
    }
    return { total, byKind };
  }

  private async findOwned(userId: string, id: string) {
    const item = await this.prisma.inboxItem.findFirst({ where: { id, userId } });
    if (!item) throw new NotFoundException('Inbox item not found');
    return item;
  }

  async dismiss(userId: string, id: string) {
    const item = await this.findOwned(userId, id);
    if (item.status !== 'open') return item;
    await this.prisma.inboxItem.updateMany({
      where: { id, userId, status: 'open' },
      data: { status: 'dismissed', resolvedAt: new Date() },
    });
    return { ...item, status: 'dismissed' };
  }

  /**
   * Takes away what an earlier run of the application left behind: everything once it is submitted, otherwise the notes
   * about how that run ended. Questions and approvals are carried over, so they stay.
   */
  async closeOutdated(userId: string, applicationId: string, before: Date, submitted: boolean): Promise<void> {
    await this.prisma.inboxItem.updateMany({
      where: { userId, applicationId, status: 'open', createdAt: { lt: before }, ...(submitted ? {} : { kind: { in: ['info', 'captcha', 'login'] } }) },
      data: { status: 'expired', resolvedAt: new Date() },
    });
  }

  /**
   * Resolve an item. Returns the applications that are now fully unblocked
   * (approvals: only when approved). The caller/pipeline re-enqueues them.
   */
  async answer(userId: string, id: string, dto: AnswerInboxItemDto) {
    const item = await this.findOwned(userId, id);
    if (item.status !== 'open') throw new ConflictException('Inbox item is already resolved');

    const resolvedApplicationIds = new Set<string>();
    let response: Record<string, unknown>;
    let approved: boolean | undefined;

    if (item.kind === 'question') {
      const questions = askable(item.payload);
      const answers = this.validateAnswers(questions, dto.answers);
      response = { answers: forRecord(questions, answers) };
      await this.keep(userId, questions, answers); // first: a failed save must not lose the answer or unblock a run without it
      await this.markResolved(userId, id, response);
      const ended = await this.endRefused(userId, questions, answers, item.applicationId);
      if (item.applicationId && !ended) resolvedApplicationIds.add(item.applicationId);
      for (const appId of await this.settleOthers(userId, questions, answers, id, (item as any).application?.job?.company?.name ?? null)) resolvedApplicationIds.add(appId);
      for (const appId of await this.settleMore(userId)) resolvedApplicationIds.add(appId);
    } else if (item.kind === 'approval') {
      if (typeof dto.approved !== 'boolean') throw new BadRequestException('"approved" (boolean) is required');
      approved = dto.approved;
      response = { approved };
      await this.markResolved(userId, id, response);
      if (approved && item.applicationId) resolvedApplicationIds.add(item.applicationId);
    } else {
      response = { acknowledged: true };
      await this.markResolved(userId, id, response);
      if (item.kind !== 'info' && item.applicationId) resolvedApplicationIds.add(item.applicationId);
    }

    const ids = [...resolvedApplicationIds];
    await this.trace(item.kind === 'approval' && item.applicationId ? [item.applicationId] : ids, traceText(item.kind, approved));
    const updated = { ...item, status: 'answered', response, resolvedAt: new Date() };
    const eventIds = item.kind === 'approval' && !approved && item.applicationId ? [item.applicationId] : ids;
    if (eventIds.length) {
      await this.emit({ userId, applicationIds: eventIds, kind: item.kind, ...(approved !== undefined ? { approved } : {}) });
    }
    return { item: updated, resolvedApplicationIds: ids };
  }

  /** Adds the user's own step to each application's history. It never blocks the answer. */
  private async trace(applicationIds: string[], details: string) {
    if (!applicationIds.length) return;
    try {
      await this.prisma.applicationTimeline.createMany({
        data: applicationIds.map((applicationId) => ({ applicationId, status: 'USER', details, automated: false })),
      });
    } catch (err: any) {
      this.logger.warn(`Could not record an inbox answer: ${err.message}`);
    }
  }

  private validateAnswers(questions: InboxQuestion[], raw: Record<string, string> | undefined) {
    if (!raw || typeof raw !== 'object') throw new BadRequestException('"answers" is required');
    const errors: string[] = [];
    const answers: Record<string, string> = {};
    for (const q of questions) {
      const v = raw[q.key];
      const val = typeof v === 'string' ? v.trim() : '';
      if (!val) {
        if (q.required) errors.push(`Missing answer for "${q.label}"`);
        continue;
      }
      if (!fits(q, val)) {
        errors.push(isChoice(q) && takesSeveral(q) && limitOf(q) < splitChoices(val).length ? `Choose at most ${limitOf(q)} for "${q.label}"` : `Answer for "${q.label}" must be one of: ${q.options!.join(', ')}`);
        continue;
      }
      if (!isChoice(q) && !q.personal && saysTooLittle(q.label, val)) {
        errors.push(`"${val.slice(0, 40)}" is too short for "${q.label.slice(0, 80)}". Write a sentence or two about what you did.`);
        continue;
      }
      answers[q.key] = isChoice(q) ? joinChoices(splitChoices(val)) : val;
    }
    if (errors.length) throw new BadRequestException(errors);
    return answers;
  }

  private async markResolved(userId: string, id: string, response: Record<string, unknown>) {
    const res = await this.prisma.inboxItem.updateMany({
      where: { id, userId, status: 'open' },
      data: { status: 'answered', response: response as any, resolvedAt: new Date() },
    });
    if (res.count === 0) throw new ConflictException('Inbox item is already resolved');
  }

  private async saveToQABank(userId: string, questions: InboxQuestion[], answers: Record<string, string>) {
    await saveAnswers(
      this.prisma,
      userId,
      questions.filter((q) => q.fieldType !== 'file').map((q) => ({ question: q.label, key: q.key, answer: answers[q.key] ?? '' })),
    );
  }

  /**
   * Canonical answers (relocation, start date, notice period, late hours) also go to the
   * profile, so other companies' wording of the same question resolves.
   * Best effort: a failure here never blocks the answer itself.
   */
  private async saveToProfile(userId: string, questions: InboxQuestion[], answers: Record<string, string>) {
    const repo = (this.prisma as any).applicationProfile;
    if (!repo) return;
    try {
      const current: any = (await repo.findUnique({ where: { userId } })) ?? {};
      const patches = questions
        .filter((q) => answers[q.key])
        .filter((q) => !takesSeveral(q))
        .map((q) => profilePatchFromAnswer(q, answers[q.key]));
      const { extra, ...patch } = mergePatches(patches);
      if (!Object.keys(patch).length && !extra) return;
      const data: Record<string, unknown> = { ...patch };
      if (extra) {
        const existing = current.extra && typeof current.extra === 'object' && !Array.isArray(current.extra) ? current.extra : {};
        data.extra = { ...existing, ...extra };
      }
      await repo.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    } catch (err) {
      this.logger.warn(`Could not save answers to the profile: ${(err as Error).message}`);
    }
  }

  /**
   * Fills the same question on every other waiting application. One with nothing required left goes on; the others keep
   * only what is still missing.
   */
  private async settleOthers(userId: string, questions: InboxQuestion[], answers: Record<string, string>, answeredId?: string, sourceCompany?: string | null) {
    const known = new Map<string, string>();
    const answeredEntries: { q: InboxQuestion; norm: string; answer: string }[] = [];
    for (const q of questions) {
      if (!answers[q.key]) continue;
      const norm = questionNorm(q);
      known.set(norm, answers[q.key]);
      answeredEntries.push({ q, norm, answer: answers[q.key] });
    }
    if (!known.size) return [];

    const others = await this.prisma.inboxItem.findMany({
      where: { userId, kind: 'question', status: 'open', ...(answeredId ? { id: { not: answeredId } } : {}) },
      include: { application: { select: { job: { select: { title: true, company: { select: { name: true } } } } } } },
    });
    const resolved: string[] = [];
    for (const other of others) {
      const oq = askable(other.payload);
      // It also waits on a question we may not ask, so an answer here cannot let it go on.
      if (oq.length !== ((other.payload as any)?.questions ?? []).length) continue;
      const otherCompany = other.application?.job?.company?.name ?? null;
      const companyNames = otherCompany ? otherCompany.toLowerCase().split(/\s+/).filter((w) => w.length >= 3) : [];
      const mapped: Record<string, string> = {};
      const left = oq.filter((q) => {
        let a = known.get(questionNorm(q));
        if (!a && !q.personal && !q.terms) {
          const mentionsCompany = otherCompany ? q.label.toLowerCase().includes(otherCompany.toLowerCase()) || (companyNames.length > 0 && companyNames[0].length >= 4 && q.label.toLowerCase().includes(companyNames[0])) : false;
          let bestScore = 0;
          for (const entry of answeredEntries) {
            if (entry.q.personal || entry.q.terms) continue;
            // Never fuzzy-match a company-specific question to an answer written for a different company.
            if (mentionsCompany && (!sourceCompany || sourceCompany.toLowerCase() !== otherCompany?.toLowerCase())) continue;
            if (sourceCompany && (!otherCompany || sourceCompany.toLowerCase() !== otherCompany.toLowerCase()) && entry.q.label.toLowerCase().includes(sourceCompany.toLowerCase())) continue;
            const sim = questionSimilarity(q.label, entry.q.label, otherCompany, sourceCompany ?? null);
            if (sim >= 0.78 && sim > bestScore && fits(q, entry.answer)) {
              bestScore = sim;
              a = entry.answer;
            }
          }
        }
        if (!a || !fits(q, a)) return true;
        mapped[q.key] = a;
        return false;
      });
      if (!oq.length || left.length === oq.length) continue;
      const before = (other.response as { answers?: Record<string, string> } | null)?.answers ?? {};
      const response = { answers: { ...before, ...forRecord(oq, mapped) }, ...(answeredId ? { autoResolvedFrom: answeredId } : {}) };
      const done = !left.some((q) => q.required);
      const job = other.application?.job;
      const res = await this.prisma.inboxItem.updateMany({
        where: { id: other.id, userId, status: 'open' },
        data: done
          ? { status: 'answered', response, resolvedAt: new Date() }
          : {
              response,
              payload: { ...(other.payload as object), questions: left } as any,
              title: this.questionTitle(left.length, job?.title, job?.company?.name),
              questionKey: questionNorm(left[0]) || null,
            },
      });
      if (done && res.count > 0 && other.applicationId) resolved.push(other.applicationId);
    }
    return resolved;
  }

  /** Terms the user turned down on a form that takes only a yes: those applications end here. Says whether `applicationId` is one. */
  private async endRefused(userId: string, questions: InboxQuestion[], answers: Record<string, string>, applicationId?: string | null): Promise<boolean> {
    const refused = new Map(questions.filter((q) => q.terms && !q.terms.refusable && answers[q.key] && !agrees(answers[q.key])).map((q) => [q.terms!.id, q]));
    if (!refused.size) return false;
    const items = (await this.openQuestionItems(userId)).flatMap((i) => {
      const q = askable(i.payload).find((x) => x.terms && refused.has(x.terms.id));
      return q && i.applicationId ? [{ id: i.id, applicationId: i.applicationId, label: q.label }] : [];
    });
    const own = applicationId ? [{ id: null, applicationId, label: [...refused.values()][0].label }] : [];
    for (const it of [...own, ...items]) {
      const { count } = await this.prisma.application.updateMany({ where: { id: it.applicationId, userId, status: { in: [AppStatus.NEEDS_INPUT, AppStatus.MATCHED] } }, data: skippedUpdate('terms_declined') });
      if (it.id) await this.prisma.inboxItem.updateMany({ where: { id: it.id, userId, status: 'open' }, data: { status: 'answered', response: { declined: true }, resolvedAt: new Date() } });
      if (count) await this.trace([it.applicationId], `You didn’t agree to “${it.label.slice(0, 120)}”, so this application was not sent`);
    }
    return own.length > 0;
  }

  /** Every question waiting for the user, once each, most-asked first. */
  async questions(userId: string): Promise<InboxQuestionGroupDto[]> {
    return (await this.groups(userId)).map(({ standing: _standing, ...g }) => g);
  }

  /**
   * One group per thing asked, whatever words each company has for it: first what the user can say once for every employer,
   * then personal details, then the same question word for word. What was said and still did not fit a form is asked as it is.
   */
  private async groups(userId: string): Promise<(InboxQuestionGroupDto & { standing?: StandingKey })[]> {
    const [items, known, saved] = await Promise.all([
      this.openQuestionItems(userId),
      this.personal?.known(userId),
      this.prisma.qAEntry.findMany({ where: { userId, source: { in: ['user', 'resume'] } }, orderBy: { updatedAt: 'desc' }, select: { question: true, answer: true } }),
    ]);
    const short = new Map(saved.filter((e) => saysTooLittle(e.question, e.answer)).map((e) => [questionIdentity(e.question, null), e.answer]));
    const topicOf = (q: InboxQuestion): { id: string; standing?: StandingKey } => {
      if (q.terms) return { id: questionId(q) };
      const standing = known && standingKey(fieldOf(q));
      if (standing && known.standing[standing] === undefined) return { id: topicId(standing), standing };
      const trait = known && q.personal ? traitKey(fieldOf(q)) : null;
      return trait && !known!.traits.includes(trait) ? { id: topicId(trait) } : { id: questionId(q) };
    };
    const groups = new Map<string, InboxQuestionGroupDto & { standing?: StandingKey; minSim?: number; labelSet?: Set<string> }>();
    for (const item of items) {
      for (const q of askable(item.payload)) {
        // The app answers this one itself as soon as the form has nothing else open.
        if (q.written && known?.handsFree) continue;
        const { id, standing } = topicOf(q);
        const ours = standing && { ...STANDING_QUESTIONS[standing], options: [...STANDING_QUESTIONS[standing].options], fieldType: 'radio', required: q.required, personal: true };
        const group = groups.get(id) ?? {
          id,
          question: { ...(ours ?? shown(q)), key: id },
          jobs: [],
          labelSet: new Set<string>(),
          ...(standing ? { standing } : {}),
        };
        const label = (ours ? ours.label : shown(q).label).trim();
        if (label) group.labelSet!.add(label);
        if (q.required) group.question.required = true;
        if (!standing && q.draft) group.question.draft ??= q.draft;
        const before = !standing && !q.personal && short.get(questionIdentity(q.label, q.key));
        if (before) group.question.tooShort = before;
        const job = item.application?.job;
        if (job && item.applicationId && !group.jobs.some((j) => j.applicationId === item.applicationId)) {
          group.jobs.push({ applicationId: item.applicationId, title: job.title, company: job.company.name });
        }
        groups.set(id, group);
      }
    }
    // Second pass: collapse semantically equivalent non-personal, non-terms groups (>= 78% match)
    // so e.g. "Why Baseten?" and "Why do you want to work at Baseten?" become one card with match %.
    const sameFieldKind = (a: string, b: string) =>
      a === b || ((a === 'text' || a === 'textarea') && (b === 'text' || b === 'textarea'));
    const sameOptions = (a?: string[], b?: string[]) =>
      JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
    const merged: (InboxQuestionGroupDto & { standing?: StandingKey; minSim?: number; labelSet?: Set<string> })[] = [];
    for (const g of groups.values()) {
      const canMerge = !g.standing && !g.question.personal && !g.question.terms;
      let target: (typeof merged)[number] | undefined;
      let bestSim = 0;
      if (canMerge) {
        for (const m of merged) {
          if (m.standing || m.question.personal || m.question.terms) continue;
          if (!sameFieldKind(m.question.fieldType, g.question.fieldType) || !sameOptions(m.question.options, g.question.options)) continue;
          const compM = m.jobs.length === 1 ? m.jobs[0].company : null;
          const compG = g.jobs.length === 1 ? g.jobs[0].company : null;
          const sim = questionSimilarity(m.question.label, g.question.label, compM, compG);
          if (sim >= 0.78 && sim > bestSim) {
            bestSim = sim;
            target = m;
          }
        }
      }
      if (target) {
        if (g.question.required) target.question.required = true;
        target.question.draft ??= g.question.draft;
        target.question.tooShort ??= g.question.tooShort;
        for (const l of g.labelSet ?? []) target.labelSet!.add(l);
        for (const j of g.jobs) {
          if (!target.jobs.some((x) => x.applicationId === j.applicationId)) target.jobs.push(j);
        }
        const pct = Math.round(bestSim * 100);
        target.minSim = target.minSim === undefined ? pct : Math.min(target.minSim, pct);
      } else {
        merged.push(g);
      }
    }
    return merged
      .map(({ labelSet, minSim, ...g }) => {
        const variants = [...(labelSet ?? [])];
        return {
          ...g,
          ...(variants.length > 1 ? { variants, matchScore: minSim ?? 100 } : {}),
        };
      })
      .sort((a, b) => b.jobs.length - a.jobs.length);
  }

  /** Answers any number of those questions at once and lets every application that is now complete go on. */
  async answerQuestions(userId: string, given: Record<string, string>) {
    const groups = (await this.groups(userId)).filter((g) => given[g.id] !== undefined);
    const questions = groups.map((g) => ({ ...g.question, required: false }));
    const answers = this.validateAnswers(questions, given);
    if (!Object.keys(answers).length) throw new BadRequestException('Answer at least one question');
    const once: Partial<Record<StandingKey, boolean>> = {};
    for (const g of groups) if (g.standing && answers[g.id]) once[g.standing] = standingValue(g.standing, answers[g.id])!;
    const asked = questions.filter((q) => !groups.some((g) => g.id === q.key && g.standing));
    const variantQuestions: InboxQuestion[] = [];
    const variantAnswers: Record<string, string> = {};
    for (const g of groups) {
      if (g.standing || !answers[g.id] || !g.variants || g.variants.length <= 1) continue;
      for (let i = 0; i < g.variants.length; i++) {
        const vLabel = g.variants[i];
        if (vLabel === g.question.label) continue;
        const vk = `${g.id}__v${i}`;
        variantQuestions.push({ ...g.question, key: vk, label: vLabel, required: false });
        variantAnswers[vk] = answers[g.id];
      }
    }
    const allAsked = [...asked, ...variantQuestions];
    const allAnswers = { ...answers, ...variantAnswers };
    if (Object.keys(once).length) await this.personal!.saveStanding(userId, once);
    await this.keep(userId, allAsked, allAnswers);
    await this.endRefused(userId, asked, answers);
    const ids = [...new Set([...(await this.settleOthers(userId, allAsked, allAnswers)), ...(await this.settleMore(userId))])];
    await this.trace(ids, traceText('question'));
    if (ids.length) await this.emit({ userId, applicationIds: ids, kind: 'question' });
    return { saved: Object.keys(answers).length, resolvedApplicationIds: ids };
  }

  private openQuestionItems(userId: string) {
    return this.prisma.inboxItem.findMany({
      where: { userId, kind: 'question', status: 'open' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
      include: { application: { select: { job: { select: { title: true, company: { select: { name: true } } } } } } },
    });
  }

  /** Keeps the answers for next time: ordinary ones with the saved answers, personal ones encrypted and apart. */
  private async keep(userId: string, questions: InboxQuestion[], answers: Record<string, string>) {
    const terms = questions.filter((q) => q.terms && answers[q.key]);
    const personal = questions.filter((q) => q.personal && !q.terms && answers[q.key]);
    const ordinary = questions.filter((q) => !q.personal);
    if (terms.length) {
      if (!this.personal) throw new BadRequestException('These answers cannot be saved here');
      await this.personal.saveTerms(userId, terms.map((q) => ({ id: q.terms!.id, company: q.terms!.company, question: q.label, agreed: agrees(answers[q.key]) })));
    }
    if (personal.length) {
      if (!this.personal) throw new BadRequestException('These answers cannot be saved here');
      const [clash] = await this.personal.clashes(userId, personal.map((q) => ({ question: fieldOf(q), answer: answers[q.key] })));
      if (clash) {
        throw new BadRequestException(`This says the opposite of your saved work permit answer${clash.country ? ` for ${clash.country.replace(/\b\w/g, (c) => c.toUpperCase())}` : ''}. Choose another answer, or change the saved one under "Answers only you can give".`);
      }
      await this.personal.saveExact(userId, personal.map((q) => ({ question: q.label, country: q.country ?? null, answer: answers[q.key] })));
    }
    await this.saveToQABank(userId, ordinary, answers);
    await this.saveToProfile(userId, ordinary, answers);
  }
}
