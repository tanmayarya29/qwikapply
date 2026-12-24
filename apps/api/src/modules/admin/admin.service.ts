import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { QUEUE_NAMES } from '../queue/queue.constants';
import { EventsGateway } from '../websockets/events.gateway';
import { estimateCostUsd } from './llm-pricing';

const DAY_MS = 24 * 3600 * 1000;
const ENTITLED_STATUSES = ['active', 'trialing', 'past_due'];
const PLANS = ['free', 'pro', 'team'] as const;

export interface LlmModelRow {
  provider: string;
  model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estCostUsd: number;
  priced: boolean;
}

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @InjectQueue(QUEUE_NAMES.APPLY) private readonly applyQueue: Queue,
    private readonly events: EventsGateway,
  ) {}

  async overview(now: Date = new Date()) {
    const [users, applications, queues, llm] = await Promise.all([
      this.userStats(now),
      this.applicationStats(now),
      this.queueStats(),
      this.llmStats(now),
    ]);
    return { users, applications, queues, llm };
  }

  private async userStats(now: Date) {
    const since = new Date(now.getTime() - 7 * DAY_MS);
    const [total, paid, active] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.subscription.groupBy({
        by: ['plan'],
        where: { status: { in: ENTITLED_STATUSES as any } },
        _count: { _all: true },
      }),
      // Active = logged in, or an extension device was seen, in the last 7 days.
      this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`
        SELECT COUNT(*)::int AS n FROM (
          SELECT "userId" FROM audit_logs
            WHERE action = 'auth.login.success' AND "userId" IS NOT NULL AND "createdAt" >= ${since}
          UNION
          SELECT "userId" FROM extension_devices WHERE "lastSeenAt" >= ${since}
        ) t`),
    ]);
    const byPlan: Record<string, number> = { free: 0, pro: 0, team: 0 };
    let paidTotal = 0;
    for (const row of paid) {
      byPlan[row.plan] = (byPlan[row.plan] ?? 0) + row._count._all;
      paidTotal += row._count._all;
    }
    byPlan.free = Math.max(0, total - paidTotal);
    return { total, activeLast7d: Number(active[0]?.n ?? 0), byPlan };
  }

  /** `today` = applications submitted today (UTC). The series buckets runs by UTC day over the last 7 days. */
  private async applicationStats(now: Date) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6));
    const [submitted, other] = await Promise.all([
      this.prisma.$queryRaw<{ d: string; n: number }[]>(Prisma.sql`
        SELECT to_char("appliedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d, COUNT(*)::int AS n
        FROM applications WHERE "appliedAt" >= ${start} GROUP BY 1`),
      this.prisma.$queryRaw<{ d: string; status: string; n: number }[]>(Prisma.sql`
        SELECT to_char("updatedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d, status, COUNT(*)::int AS n
        FROM applications WHERE "updatedAt" >= ${start} AND status IN ('failed', 'needs_input') GROUP BY 1, 2`),
    ]);
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = utcDay(new Date(start.getTime() + i * DAY_MS));
      return { date, submitted: 0, failed: 0, needsInput: 0 };
    });
    const byDate = new Map(days.map((d) => [d.date, d]));
    for (const r of submitted) {
      const day = byDate.get(r.d);
      if (day) day.submitted = Number(r.n);
    }
    for (const r of other) {
      const day = byDate.get(r.d);
      if (!day) continue;
      if (r.status === 'failed') day.failed = Number(r.n);
      else day.needsInput = Number(r.n);
    }
    return { today: byDate.get(utcDay(now))?.submitted ?? 0, last7d: days };
  }

  private async queueStats() {
    const counts = await this.applyQueue.getJobCounts('waiting', 'active', 'delayed', 'failed');
    return [
      {
        name: QUEUE_NAMES.APPLY as string,
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
      },
    ];
  }

  private async llmStats(now: Date) {
    const dayAgo = new Date(now.getTime() - DAY_MS);
    const monthAgo = new Date(now.getTime() - 30 * DAY_MS);
    const group = (since: Date) =>
      this.prisma.llmUsage.groupBy({
        by: ['provider', 'model'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true },
      });
    const [errors, last24h, last30d] = await Promise.all([
      this.prisma.llmUsage.count({ where: { createdAt: { gte: dayAgo }, success: false } }),
      group(dayAgo),
      group(monthAgo),
    ]);
    const toRow = (g: (typeof last30d)[number]): LlmModelRow => {
      const inputTokens = g._sum.inputTokens ?? 0;
      const outputTokens = g._sum.outputTokens ?? 0;
      const { costUsd, priced } = estimateCostUsd(g.model, inputTokens, outputTokens);
      return {
        provider: g.provider,
        model: g.model,
        calls: g._count._all,
        inputTokens,
        outputTokens,
        estCostUsd: Math.round(costUsd * 10000) / 10000,
        priced,
      };
    };
    const dayRows = last24h.map(toRow);
    const sum = (f: (r: LlmModelRow) => number) => dayRows.reduce((a, r) => a + f(r), 0);
    return {
      last24h: {
        calls: sum((r) => r.calls),
        errors,
        inputTokens: sum((r) => r.inputTokens),
        outputTokens: sum((r) => r.outputTokens),
        estCostUsd: Math.round(sum((r) => r.estCostUsd) * 10000) / 10000,
      },
      byModel: last30d.map(toRow).sort((a, b) => b.estCostUsd - a.estCostUsd || b.calls - a.calls),
    };
  }

  async listUsers(query: { search?: string; page?: number; pageSize?: number }) {
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 25, 1), 100);
    const page = Math.max(Number(query.page) || 1, 1);
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = search
      ? {
          OR: [
            { email: { contains: search, mode: 'insensitive' } },
            { name: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
          suspendedAt: true,
          subscription: { select: { plan: true, status: true } },
          _count: { select: { applications: true } },
        },
      }),
    ]);
    return {
      items: rows.map((u) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        plan: u.subscription && ENTITLED_STATUSES.includes(u.subscription.status) ? u.subscription.plan : 'free',
        createdAt: u.createdAt,
        applicationsCount: u._count.applications,
        suspended: u.suspendedAt !== null,
      })),
      total,
    };
  }

  async updateUser(adminId: string, targetId: string, patch: { role?: 'user' | 'admin'; suspended?: boolean }, ip?: string) {
    if (patch.role === undefined && patch.suspended === undefined) {
      throw new BadRequestException('Nothing to update: send role and/or suspended');
    }
    if (adminId === targetId) {
      if (patch.role === 'user') throw new BadRequestException('You cannot demote yourself');
      if (patch.suspended === true) throw new BadRequestException('You cannot suspend yourself');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, role: true, suspendedAt: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const data: Prisma.UserUpdateInput = {};
    const events: { action: string; meta: Record<string, unknown> }[] = [];
    if (patch.role !== undefined && patch.role !== user.role) {
      data.role = patch.role;
      events.push({ action: AuditAction.UserRoleChanged, meta: { from: user.role, to: patch.role } });
    }
    if (patch.suspended !== undefined && patch.suspended !== (user.suspendedAt !== null)) {
      data.suspendedAt = patch.suspended ? new Date() : null;
      events.push({ action: patch.suspended ? AuditAction.UserSuspended : AuditAction.UserUnsuspended, meta: {} });
    }
    if (Object.keys(data).length > 0) {
      await this.prisma.user.update({ where: { id: targetId }, data });
      for (const e of events) {
        await this.audit.record({ userId: targetId, actor: `admin:${adminId}`, action: e.action, target: targetId, meta: e.meta, ip });
      }
      if (data.suspendedAt) {
        try {
          this.events.disconnectUser(targetId);
        } catch {
          // best effort: the connection check already blocks new sockets
        }
      }
    }
    const updated = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, email: true, role: true, suspendedAt: true },
    });
    return { id: updated!.id, email: updated!.email, role: updated!.role, suspended: updated!.suspendedAt !== null };
  }
}
