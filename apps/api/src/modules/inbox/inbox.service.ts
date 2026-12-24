import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { isUserOnly } from '../../common/form-rules/user-only';
import { questionIdentity } from '../profile/answer-resolver';
import { mergePatches, profilePatchFromAnswer } from './profile-writeback';
import { AnswerInboxItemDto, INBOX_KINDS, INBOX_STATUSES, InboxKind } from './dto/inbox.dto';
import { InboxQuestion, InboxResolvedEvent, InboxResolvedListener } from './inbox.types';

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
          company: { select: { id: true, name: true, logoUrl: true } },
        },
      },
    },
  },
} as const;

const questionNorm = (q: InboxQuestion) => questionIdentity(q.label, q.key);
/** Visa, legal, demographic, signature and terms questions are answered on the employer's page only: we never ask for or keep them. */
const mayAsk = (q: InboxQuestion) => !isUserOnly(q.label, q.key);
const askable = (payload: unknown): InboxQuestion[] => ((payload as any)?.questions ?? []).filter(mayAsk);
const traceText = (kind: string, approved?: boolean) =>
  kind === 'question' ? 'You answered its questions' : kind === 'approval' ? (approved ? 'You approved it' : 'You decided against it') : 'You finished the step it was waiting for';
const isChoice = (q: InboxQuestion) => (q.fieldType === 'select' || q.fieldType === 'radio') && !!q.options?.length;

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);
  private readonly listeners: InboxResolvedListener[] = [];

  constructor(private readonly prisma: PrismaService) {}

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
    const hasMore = rows.length > limit;
    const items = (hasMore ? rows.slice(0, limit) : rows).map((it: any) =>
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
      response = { answers };
      await this.markResolved(userId, id, response);
      await this.saveToQABank(userId, questions, answers);
      await this.saveToProfile(userId, questions, answers);
      if (item.applicationId) resolvedApplicationIds.add(item.applicationId);
      for (const appId of await this.batchResolve(userId, id, questions, answers)) resolvedApplicationIds.add(appId);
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
      if (isChoice(q) && !q.options!.includes(val)) {
        errors.push(`Answer for "${q.label}" must be one of: ${q.options!.join(', ')}`);
        continue;
      }
      answers[q.key] = val;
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
    const existing = await this.prisma.qAEntry.findMany({ where: { userId }, select: { id: true, question: true } });
    const byNorm = new Map(existing.map((e) => [questionIdentity(e.question, null), e.id]));
    for (const q of questions) {
      const answer = answers[q.key];
      if (!answer || q.fieldType === 'file') continue;
      const norm = questionNorm(q);
      if (!norm) continue;

      const id = byNorm.get(norm);
      if (id) {
        await this.prisma.qAEntry.update({ where: { id }, data: { answer, source: 'user' } });
      } else {
        const created = await this.prisma.qAEntry.create({
          data: { userId, question: q.label || norm, answer, source: 'user', category: 'custom' },
        });
        byNorm.set(norm, created?.id ?? norm);
      }
    }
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

  /** Close other open question items whose every question is now answered. */
  private async batchResolve(userId: string, answeredId: string, questions: InboxQuestion[], answers: Record<string, string>) {
    const known = new Map<string, string>();
    for (const q of questions) if (answers[q.key]) known.set(questionNorm(q), answers[q.key]);
    if (!known.size) return [];

    const others = await this.prisma.inboxItem.findMany({
      where: { userId, kind: 'question', status: 'open', id: { not: answeredId } },
    });
    const resolved: string[] = [];
    for (const other of others) {
      const oq: InboxQuestion[] = (other.payload as any)?.questions ?? [];
      if (!oq.length) continue;
      const mapped: Record<string, string> = {};
      let covered = true;
      for (const q of oq) {
        if (!mayAsk(q)) {
          covered = false;
          break;
        }
        const a = known.get(questionNorm(q));
        if (!a || (isChoice(q) && !q.options!.includes(a))) {
          covered = false;
          break;
        }
        mapped[q.key] = a;
      }
      if (!covered) continue;
      const res = await this.prisma.inboxItem.updateMany({
        where: { id: other.id, userId, status: 'open' },
        data: { status: 'answered', response: { answers: mapped, autoResolvedFrom: answeredId } as any, resolvedAt: new Date() },
      });
      if (res.count > 0 && other.applicationId) resolved.push(other.applicationId);
    }
    return resolved;
  }
}
