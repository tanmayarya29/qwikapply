import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { ExtensionScanService } from './extension-scan.service';
import { linkCodeKey, newDeviceToken, newLinkCode, sha256 } from './device-token';

export const LINK_CODE_TTL_SECONDS = 600;

@Injectable()
export class ExtensionDevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly audit: AuditService,
    @Optional() private readonly scans?: ExtensionScanService,
  ) {}

  /** Short single-use code the user types into the extension. Valid 10 minutes. */
  async createLinkCode(userId: string) {
    const code = newLinkCode(8);
    await this.ephemeral.set(linkCodeKey(code), userId, LINK_CODE_TTL_SECONDS);
    return { code, expiresInSeconds: LINK_CODE_TTL_SECONDS };
  }

  /** Exchanges a link code for a device token (shown once; only its hash is stored). */
  async redeemCode(code: string, name?: string, consent?: boolean) {
    // Checked before the single-use code is consumed so a rejected request does not burn it.
    if (consent !== true) throw new BadRequestException('Consent is required to link the extension');
    const userId = await this.ephemeral.consume(linkCodeKey(code));
    if (!userId) throw new BadRequestException('Invalid or expired link code');
    const token = newDeviceToken();
    const device = await this.prisma.extensionDevice.create({
      data: { userId, name: name?.trim() || 'Chrome', tokenHash: sha256(token), consentedAt: new Date() },
    });
    await this.audit.record({
      userId,
      actor: userId,
      action: AuditAction.ExtensionConsent,
      target: device.id,
      meta: { deviceName: device.name },
    });
    return { deviceToken: token, deviceId: device.id };
  }

  /** Per-device opt-in to hands-off auto-apply. Enabling records the time; disabling clears it. Audited. */
  async setAutoApply(userId: string, deviceId: string, enabled: boolean) {
    const res = await this.prisma.extensionDevice.updateMany({
      where: { id: deviceId, userId, revokedAt: null },
      data: { autoApplyConsentedAt: enabled ? new Date() : null },
    });
    if (res.count === 0) throw new NotFoundException('Device not found');
    await this.audit.record({
      userId,
      actor: userId,
      action: enabled ? AuditAction.ExtensionAutoApplyOn : AuditAction.ExtensionAutoApplyOff,
      target: deviceId,
    });
    return { enabled };
  }

  async list(userId: string) {
    const rows = await this.prisma.extensionDevice.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, lastSeenAt: true, createdAt: true },
    });
    const last = this.scans ? await this.scans.lastScans(rows.map((r) => r.id)) : new Map();
    return rows.map((r) => ({ ...r, lastScanAt: last.get(r.id)?.at ?? null, lastScanCounts: last.get(r.id)?.counts ?? null }));
  }

  async revoke(userId: string, id: string) {
    const res = await this.prisma.extensionDevice.updateMany({
      where: { id, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (res.count === 0) throw new NotFoundException('Device not found');
    return { ok: true };
  }
}
