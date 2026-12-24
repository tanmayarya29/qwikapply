import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { eeoCategory, isSigningQuestion, normalizeQuestion, oneTimeEntries, questionIdentity } from '../profile/answer-resolver';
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
/** Signing/agreeing questions (flagged by the adapter, or detected from the text) are one-time, per application. */
export const isSignature = (q: InboxQuestion) => q.signature === true || isSigningQuestion(q.label);
const withSignatureFlag = (q: InboxQuestion): InboxQuestion => (isSignature(q) ? { ...q, signature: true } : q);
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
  async createQuestionItem(userId: string, applicationId: string, questions: InboxQuestion[]) {
    if (!questions.length) throw new BadRequestException('At least one question is required');
    const app = await this.loadApplication(userId, applicationId);

    const existing = await this.prisma.inboxItem.findFirst({
      where: { userId, applicationId, kind: 'question', status: 'open' },
    });

    if (existing) {
      const current: InboxQuestion[] = (existing.payload as any)?.questions ?? [];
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
        ? { ...it, payload: { ...it.payload, questions: it.payload.questions.map(withSignatureFlag) } }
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
      const questions: InboxQuestion[] = (item.payload as any)?.questions ?? [];
      const answers = this.validateAnswers(questions, dto.answers);
      response = { answers };
      await this.markResolved(userId, id, response);
      // Signatures are per application: kept on the application only, never banked, profiled or reused.
      const reusable = questions.filter((q) => !isSignature(q));
      await this.saveOneTimeAnswers(userId, item.applicationId, questions.filter(isSignature), answers);
      await this.saveToQABank(userId, reusable, answers);
      await this.saveToProfile(userId, reusable, answers);
      if (item.applicationId) resolvedApplicationIds.add(item.applicationId);
      for (const appId of await this.batchResolve(userId, id, reusable, answers)) resolvedApplicationIds.add(appId);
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
    const updated = { ...item, status: 'answered', response, resolvedAt: new Date() };
    const eventIds = item.kind === 'approval' && !approved && item.applicationId ? [item.applicationId] : ids;
    if (eventIds.length) {
      await this.emit({ userId, applicationIds: eventIds, kind: item.kind, ...(approved !== undefined ? { approved } : {}) });
    }
    return { item: updated, resolvedApplicationIds: ids };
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

  private async saveOneTimeAnswers(
    userId: string,
    applicationId: string | null,
    questions: InboxQuestion[],
    answers: Record<string, string>,
  ) {
    if (!applicationId) return;
    const mine = questions.filter((q) => answers[q.key]);
    if (!mine.length) return;
    const app = await this.prisma.application.findFirst({ where: { id: applicationId, userId }, select: { oneTimeAnswers: true } });
    if (!app) return;
    const current = app.oneTimeAnswers && typeof app.oneTimeAnswers === 'object' && !Array.isArray(app.oneTimeAnswers) ? app.oneTimeAnswers : {};
    const next: Record<string, unknown> = { ...(current as object) };
    for (const q of mine) Object.assign(next, oneTimeEntries(q.key, q.label, answers[q.key]));
    await this.prisma.application.update({ where: { id: applicationId }, data: { oneTimeAnswers: next as any } });
  }

  private async saveToQABank(userId: string, questions: InboxQuestion[], answers: Record<string, string>) {
    const existing = await this.prisma.qAEntry.findMany({ where: { userId }, select: { id: true, question: true } });
    const byNorm = new Map(existing.map((e) => [normalizeQuestion(e.question), e.id]));
    for (const q of questions) {
      const answer = answers[q.key];
      if (!answer || q.fieldType === 'file') continue;
      const norm = questionNorm(q);
      if (!norm || eeoCategory(norm)) continue; // demographic answers are never banked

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
   * Canonical answers (sponsorship, relocation, work authorization, start date, notice period, late hours,
   * privacy consent) also go to the profile, so other companies' wording of the same question resolves.
   * Best effort: a failure here never blocks the answer itself.
   */
  private async saveToProfile(userId: string, questions: InboxQuestion[], answers: Record<string, string>) {
    const repo = (this.prisma as any).applicationProfile;
    if (!repo) return;
    try {
      const current: any = (await repo.findUnique({ where: { userId } })) ?? {};
      const patches = questions
        .filter((q) => answers[q.key])
        .map((q) => profilePatchFromAnswer(q, answers[q.key], current));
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
        if (isSignature(q)) {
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
