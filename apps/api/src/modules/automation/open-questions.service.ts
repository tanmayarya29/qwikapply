import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { splitChoices } from '../../common/form-rules/multi-choice';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { InboxService } from '../inbox/inbox.service';
import type { InboxQuestion } from '../inbox/inbox.types';
import { LlmService } from '../llm/llm.service';
import { PersonalAnswersService } from '../personal-answers/personal-answers.service';
import { PrismaService } from '../prisma/prisma.service';
import { questionIdentity } from '../profile/answer-resolver';
import { DRAFT_SCHEMA, DRAFT_SYSTEM, WRITE_SYSTEM, checkedAnswer, checkedDraft, draftPrompt, isSafeAnswer, mayDraft, mayTry, triesOf, mayWrite, writePrompt, type Draft } from './answer-drafts';
import { fromInboxQuestion, isLlmEligible } from './field-values';
import { AtsRunnerService } from './ats-runner.service';
import { SUBMITTED_FAMILY_STATUSES } from './run-outcome';

const DRAFTS_PER_RUN = 8;
const sameQuestion = (q: InboxQuestion) => questionIdentity(q.label, q.key);

/**
 * Looks again at questions already waiting in the Inbox. What the resume, the profile and earlier answers settle by now is
 * taken out, and an application with nothing left goes back to autopilot, which fills the form afresh within its own
 * limits. Open questions about experience get a draft to check, or an answer for users who let the app write those itself.
 */
@Injectable()
export class OpenQuestionsService implements OnModuleInit {
  private readonly logger = new Logger(OpenQuestionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly inbox: InboxService,
    private readonly runner: AtsRunnerService,
    private readonly llm: LlmService,
    @Optional() private readonly personal?: PersonalAnswersService,
  ) {}

  onModuleInit() {
    this.inbox.settleWith((userId) => this.settle(userId));
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async tick() {
    await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'open-questions', 9 * 60, async () => {
      await this.closeOutdated();
      await this.personal?.retryAfterUpdate();
      const users = await this.prisma.inboxItem.findMany({ where: { kind: 'question', status: 'open' }, distinct: ['userId'], select: { userId: true } });
      for (const { userId } of users) {
        try {
          await this.settle(userId);
          if (await this.personal?.handsFree(userId)) await this.answerOpen(userId);
          else await this.draft(userId);
        } catch (err: any) {
          this.logger.warn(`Could not look again at the questions of ${userId}: ${err?.message ?? err}`);
        }
      }
    });
  }

  /** Notes about a run that ended badly, where the application has gone out since or waits for an answer instead. */
  private async closeOutdated() {
    const items = await this.prisma.inboxItem.findMany({
      where: { status: 'open', kind: { in: ['info', 'captcha', 'login'] }, applicationId: { not: null } },
      take: 500,
      select: {
        id: true, createdAt: true,
        application: { select: { status: true, inboxItems: { where: { kind: 'question', status: 'open' }, select: { createdAt: true } } } },
      },
    });
    const ids = items
      .filter((i) => SUBMITTED_FAMILY_STATUSES.includes(i.application?.status ?? '') || i.application?.inboxItems.some((q) => q.createdAt > i.createdAt))
      .map((i) => i.id);
    if (ids.length) await this.prisma.inboxItem.updateMany({ where: { id: { in: ids }, status: 'open' }, data: { status: 'expired', resolvedAt: new Date() } });
  }

  private open(userId: string) {
    return this.prisma.inboxItem.findMany({
      where: { userId, kind: 'question', status: 'open', applicationId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, applicationId: true, payload: true, application: { select: { job: { select: { title: true, location: true, countries: true, company: { select: { name: true } } } } } } },
    });
  }

  private write(id: string, payload: unknown, questions: InboxQuestion[], job?: { title: string; company: { name: string } }) {
    const title = `${questions.length} question${questions.length === 1 ? '' : 's'}${job ? ` for ${job.title} at ${job.company.name}` : ''}`;
    return this.prisma.inboxItem.updateMany({
      where: { id, status: 'open' },
      data: { title, payload: { ...(payload as object), questions } as unknown as Prisma.InputJsonValue },
    });
  }

  /** Takes out what is known by now. Returns the applications with nothing left to ask. */
  async settle(userId: string): Promise<string[]> {
    const items = await this.open(userId);
    if (!items.length) return [];
    const known = await this.runner.knownAnswers(userId);
    const done: string[] = [];
    for (const item of items) {
      const all = ((item.payload as { questions?: InboxQuestion[] } | null)?.questions ?? []);
      const job = item.application?.job;
      if (!all.length || !job) continue;
      const answered = known(job, all);
      if (!answered.size) continue;
      const left = all.filter((q) => !answered.has(q.key));
      if (left.some((q) => q.required)) {
        await this.write(item.id, item.payload, left, job);
        continue;
      }
      const res = await this.prisma.inboxItem.updateMany({ where: { id: item.id, status: 'open' }, data: { status: 'answered', response: { known: true }, resolvedAt: new Date() } });
      if (!res.count) continue;
      await this.prisma.applicationTimeline.create({
        data: { applicationId: item.applicationId!, status: 'QUESTIONS', details: 'Its questions are answered from your resume, profile and saved answers', automated: true },
      });
      done.push(item.applicationId!);
    }
    return done;
  }

  /** Writes what the app may answer by itself, and lets a form go on once nothing else is left to ask. */
  private async answerOpen(userId: string): Promise<void> {
    const corpus = await this.runner.writingFrom(userId);
    if (!corpus.resume.trim()) return;
    const mine = (q: InboxQuestion) => !q.personal && !q.terms && mayWrite(q) && isLlmEligible(fromInboxQuestion(q));
    const listed = (q: InboxQuestion) => !q.personal && !q.terms && !!q.options?.length && isLlmEligible(fromInboxQuestion(q));
    const ready = (q: InboxQuestion) =>
      !!q.draft && (listed(q) ? splitChoices(q.draft).every((c) => q.options!.includes(c)) : mine(q) && isSafeAnswer(q.draft, q, corpus));
    const items = (await this.open(userId)).map((i) => ({ ...i, questions: (i.payload as { questions?: InboxQuestion[] } | null)?.questions ?? [] }));
    const ask = new Map<string, InboxQuestion>();
    for (const q of items.flatMap((i) => i.questions)) {
      const id = sameQuestion(q);
      if (mine(q) && !ready(q) && mayDraft({ ...q, draft: undefined }) && !ask.has(id) && ask.size < DRAFTS_PER_RUN) ask.set(id, { ...q, key: `q${ask.size + 1}` });
    }
    const choose = new Map<string, InboxQuestion>();
    for (const q of items.flatMap((i) => i.questions)) {
      const id = `${sameQuestion(q)}|${(q.options ?? []).join('|')}`;
      if (listed(q) && !ready(q) && mayTry(q) && !choose.has(id) && choose.size < DRAFTS_PER_RUN) choose.set(id, { ...q, key: `c${choose.size + 1}` });
    }
    const chosen = choose.size && (await this.llm.isAvailableFor(userId)) ? await this.runner.chooseFrom(userId, [...choose.values()]) : null;
    let drafts: Draft[] = [];
    if (ask.size && (await this.llm.isAvailableFor(userId))) {
      const res = await this.llm.generateJSON<{ drafts: Draft[] }>('draft', WRITE_SYSTEM, writePrompt([...ask.values()], corpus), DRAFT_SCHEMA, { userId });
      drafts = Array.isArray(res?.drafts) ? res.drafts : [];
    } else ask.clear();
    for (const item of items) {
      const questions = item.questions.map((q) => {
        const picking = chosen && listed(q) && !ready(q) ? choose.get(`${sameQuestion(q)}|${(q.options ?? []).join('|')}`) : undefined;
        if (picking) {
          const draft = chosen!.get(picking.key);
          return { ...q, draftTries: triesOf(q) + 1, draftTriedAt: new Date().toISOString(), ...(draft ? { draft, written: true } : {}) };
        }
        const asked = mine(q) && !ready(q) ? ask.get(sameQuestion(q)) : undefined;
        if (!asked) return ready(q) === !!q.written ? q : { ...q, written: ready(q) };
        const draft = checkedAnswer(drafts.find((d) => d.key === asked.key), q, corpus);
        return { ...q, draftTries: triesOf(q) + 1, draftTriedAt: new Date().toISOString(), ...(draft ? { draft, written: true } : { written: false }) };
      });
      if (questions.some((q, i) => q !== item.questions[i])) await this.write(item.id, item.payload, questions, item.application?.job);
      const required = questions.filter((q) => q.required);
      if (!required.length || !required.every(ready)) continue;
      const res = await this.prisma.inboxItem.updateMany({ where: { id: item.id, status: 'open' }, data: { status: 'answered', response: { written: true }, resolvedAt: new Date() } });
      if (res.count) {
        await this.prisma.applicationTimeline.create({
          data: { applicationId: item.applicationId!, status: 'QUESTIONS', details: 'Its questions are answered from your resume and saved answers', automated: true },
        });
      }
    }
  }

  /** One draft per question, however many forms ask it. */
  private async draft(userId: string): Promise<void> {
    const items = (await this.open(userId)).map((i) => ({ ...i, questions: (i.payload as { questions?: InboxQuestion[] } | null)?.questions ?? [] }));
    const ask = new Map<string, InboxQuestion>();
    for (const q of items.flatMap((i) => i.questions)) {
      const id = sameQuestion(q);
      if (mayDraft(q) && !ask.has(id) && ask.size < DRAFTS_PER_RUN) ask.set(id, { ...q, key: `q${ask.size + 1}` });
    }
    if (!ask.size || !(await this.llm.isAvailableFor(userId))) return;
    const resume = await this.runner.resumeText(userId);
    if (!resume.trim()) return;
    const res = await this.llm.generateJSON<{ drafts: { key: string; draft: string | null; evidence: string[] }[] }>('draft', DRAFT_SYSTEM, draftPrompt([...ask.values()], resume), DRAFT_SCHEMA, { userId });
    if (!Array.isArray(res?.drafts)) return;
    let kept = 0;
    for (const item of items) {
      if (!item.questions.some((q) => mayDraft(q) && ask.has(sameQuestion(q)))) continue;
      const questions = item.questions.map((q) => {
        const asked = mayDraft(q) ? ask.get(sameQuestion(q)) : undefined;
        if (!asked) return q;
        const draft = checkedDraft(res.drafts.find((d) => d.key === asked.key), resume);
        if (draft) kept++;
        return { ...q, draftTries: triesOf(q) + 1, draftTriedAt: new Date().toISOString(), ...(draft ? { draft } : {}) };
      });
      await this.write(item.id, item.payload, questions, item.application?.job);
    }
    this.logger.log(`Asked for ${ask.size} drafts: ${res.drafts.filter((d) => d.draft?.trim()).length} written, ${kept} kept`);
  }
}
