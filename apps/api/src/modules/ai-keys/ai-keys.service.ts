import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../prisma/prisma.service';
import { PlanService } from '../billing/plan.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { BYOK_PROVIDERS, ByokProvider, OWNER_KEY_PROVIDERS, ProviderCredentialResolver } from '../llm/credential-resolver';
import { KeyVerifier } from './key-verifier';

export function isByokProvider(p: string): p is ByokProvider {
  return (BYOK_PROVIDERS as readonly string[]).includes(p);
}

const isOwnerKeyProvider = (p: string) => (OWNER_KEY_PROVIDERS as readonly string[]).includes(p);

@Injectable()
export class AiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly plans: PlanService,
    private readonly audit: AuditService,
    private readonly creds: ProviderCredentialResolver,
    private readonly verifier: KeyVerifier,
  ) {}

  /** Never selects encryptedKey. */
  list(userId: string) {
    return this.prisma.userProviderKey.findMany({
      where: { userId },
      select: { provider: true, hint: true, createdAt: true, updatedAt: true },
      orderBy: { provider: 'asc' },
    });
  }

  async set(userId: string, provider: string, rawKey: string, ip?: string) {
    const ownerOnly = isOwnerKeyProvider(provider) && (await this.creds.isOwner(userId));
    if (!isByokProvider(provider) && !ownerOnly) {
      throw new BadRequestException(`Unsupported provider "${provider}". Use one of: ${BYOK_PROVIDERS.join(', ')}`);
    }
    const { byok } = await this.plans.limits(userId);
    if (!byok && !ownerOnly) {
      throw new ForbiddenException('Bringing your own AI key is available on the Pro and Team plans. Upgrade to use it.');
    }
    const key = rawKey.trim();
    if ((await this.verifier.verify(provider, key)) === 'invalid') {
      throw new BadRequestException(`${provider} rejected this key. Check it and try again.`);
    }

    const row = await this.prisma.userProviderKey.upsert({
      where: { userId_provider: { userId, provider } },
      create: { userId, provider, encryptedKey: this.encryption.encrypt(key), hint: key.slice(-4) },
      update: { encryptedKey: this.encryption.encrypt(key), hint: key.slice(-4) },
      select: { provider: true, hint: true, createdAt: true, updatedAt: true },
    });
    this.creds.invalidate(userId);
    await this.audit.record({ userId, actor: userId, action: AuditAction.AiKeySet, target: provider, ip });
    return row;
  }

  /** Asks the provider whether it still accepts the stored key. Costs nothing. */
  async check(userId: string, provider: string): Promise<{ working: boolean; message: string }> {
    const row = await this.prisma.userProviderKey.findUnique({ where: { userId_provider: { userId, provider } }, select: { encryptedKey: true } });
    if (!row) return { working: false, message: 'No key is saved.' };
    const result = await this.verifier.verify(provider, this.encryption.decrypt(row.encryptedKey));
    if (result === 'valid') return { working: true, message: 'The key works.' };
    if (result === 'invalid') return { working: false, message: 'The key was refused. Save a new one.' };
    return { working: false, message: 'We couldn’t check the key just now. Try again later.' };
  }

  /** Deleting is always allowed, even after a downgrade. */
  async remove(userId: string, provider: string, ip?: string) {
    if (!isByokProvider(provider) && !isOwnerKeyProvider(provider)) {
      throw new BadRequestException(`Unsupported provider "${provider}". Use one of: ${BYOK_PROVIDERS.join(', ')}`);
    }
    const { count } = await this.prisma.userProviderKey.deleteMany({ where: { userId, provider } });
    this.creds.invalidate(userId);
    if (count > 0) {
      await this.audit.record({ userId, actor: userId, action: AuditAction.AiKeyDelete, target: provider, ip });
    }
    return { deleted: count > 0 };
  }
}
