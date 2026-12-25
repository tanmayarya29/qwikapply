import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { firstRead } from '../../common/first-read';
import { AppStatus } from '../applications/statuses';
import { AuditAction, AuditService } from '../audit/audit.service';
import { LlmService } from '../llm/llm.service';
import { PlanService } from '../billing/plan.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateAutopilotDto } from './dto/autopilot.dto';
import { CONTROL_KEYS, ControlKey, changedControlKeys, controlLimits, controlRangeErrors } from './automation-controls';

@Injectable()
export class AutopilotService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly plans?: PlanService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly llm?: LlmService,
  ) {}

  private async limitsFor(userId: string) {
    const max = this.plans ? (await this.plans.limits(userId)).maxDailyApplications : 1000;
    return { ...controlLimits(this.plans ? await this.plans.isAdmin(userId) : false), dailyCap: { min: 0, max } };
  }

  /** Returns the user's settings, creating defaults on first read. */
  async get(userId: string) {
    const settings = await firstRead(() => this.prisma.autopilotSettings.upsert({ where: { userId }, create: { userId }, update: {} }));
    // The plan caps daily applications regardless of what is stored.
    if (!this.plans) return settings;
    return { ...settings, dailyCap: await this.plans.clampDailyCap(userId, settings.dailyCap) };
  }

  async aiStatus(userId: string) {
    const [ai, waiting] = await Promise.all([
      this.llm?.availability(userId, 'job_match') ?? { configured: false, availableAt: null },
      this.prisma.application.count({ where: { userId, status: AppStatus.MATCHED, archivedAt: null, job: { isActive: true }, matchSource: { not: 'ai' } } }),
    ]);
    return { ...ai, waiting };
  }

  /** GET /autopilot: the settings plus the ceilings that apply to this user. */
  async getWithLimits(userId: string) {
    return { ...(await this.get(userId)), limits: await this.limitsFor(userId) };
  }

  async update(userId: string, dto: UpdateAutopilotDto) {
    const limits = await this.limitsFor(userId);
    const errors = controlRangeErrors(dto as Partial<Record<ControlKey, unknown>>, limits);
    if (dto.dailyCap != null && dto.dailyCap > limits.dailyCap.max) errors.push(`Your limit is ${limits.dailyCap.max} applications a day. Enter ${limits.dailyCap.max} or less.`);
    if (errors.length) throw new BadRequestException(errors);

    const touchesControls = CONTROL_KEYS.some((k) => (dto as Record<string, unknown>)[k] !== undefined);
    const before = touchesControls ? await this.prisma.autopilotSettings.findUnique({ where: { userId } }) : null;
    const saved = await this.prisma.autopilotSettings.upsert({
      where: { userId },
      create: { userId, ...dto },
      update: { ...dto },
    });
    if (touchesControls && this.audit) {
      const changed = changedControlKeys(before, dto as Partial<Record<ControlKey, unknown>>);
      if (changed.length) {
        await this.audit
          .record({ userId, actor: userId, action: AuditAction.AutopilotControlsChanged, target: userId, meta: { keys: changed } })
          .catch(() => undefined);
      }
    }
    return { ...saved, dailyCap: Math.min(saved.dailyCap, limits.dailyCap.max), limits };
  }

  async pause(userId: string) {
    return this.setPaused(userId, true);
  }

  async resume(userId: string) {
    return this.setPaused(userId, false);
  }

  private setPaused(userId: string, paused: boolean) {
    return this.prisma.autopilotSettings.upsert({
      where: { userId },
      create: { userId, paused },
      update: { paused },
    });
  }
}
