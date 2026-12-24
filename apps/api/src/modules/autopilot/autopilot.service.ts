import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { AuditAction, AuditService } from '../audit/audit.service';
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
  ) {}

  private async limitsFor(userId: string) {
    return controlLimits(this.plans ? await this.plans.isAdmin(userId) : false);
  }

  /** Returns the user's settings, creating defaults on first read. */
  async get(userId: string) {
    const settings = await this.prisma.autopilotSettings.upsert({
      where: { userId },
      create: { userId },
      update: {},
    });
    // The plan caps daily applications regardless of what is stored.
    if (!this.plans) return settings;
    return { ...settings, dailyCap: await this.plans.clampDailyCap(userId, settings.dailyCap) };
  }

  /** GET /autopilot: the settings plus the ceilings that apply to this user. */
  async getWithLimits(userId: string) {
    return { ...(await this.get(userId)), limits: await this.limitsFor(userId) };
  }

  async update(userId: string, dto: UpdateAutopilotDto) {
    const errors = controlRangeErrors(dto as Partial<Record<ControlKey, unknown>>, await this.limitsFor(userId));
    if (errors.length) throw new BadRequestException(errors);

    if (this.plans && dto.dailyCap != null) dto = { ...dto, dailyCap: await this.plans.clampDailyCap(userId, dto.dailyCap) };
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
    return { ...saved, limits: await this.limitsFor(userId) };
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
