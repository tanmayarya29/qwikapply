/**
 * One-off, idempotent migration: encrypt legacy secrets with AES-256-GCM (v1 format).
 *
 *  - PlatformAccount.credentialsEncrypted: legacy base64(JSON) -> v1 encrypted; plaintext `password` nulled.
 *    Rows that only have a plaintext `password` get credentialsEncrypted built from email + password.
 *  - GmailConfig.accessToken / refreshToken / imapPassword: plaintext -> v1 encrypted.
 *
 * Rows already in v1 format are skipped, so it is safe to re-run.
 *
 * Usage (from apps/api, with DATABASE_URL and ENCRYPTION_KEY in the environment or .env):
 *   npx ts-node scripts/migrate-encrypt-credentials.ts
 */
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../src/common/crypto/encryption.service';

// Load .env files if dotenv is resolvable (it ships with @nestjs/config)
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const dotenv = require('dotenv');
  dotenv.config({ path: '.env' });
  dotenv.config({ path: '../../.env' });
} catch {
  /* rely on the process environment */
}

async function main() {
  const crypto = new EncryptionService(new ConfigService({ ENCRYPTION_KEY: process.env.ENCRYPTION_KEY }));
  const prisma = new PrismaClient();

  let accountsMigrated = 0;
  let accountsSkipped = 0;
  let accountsUnreadable = 0;

  const accounts = await prisma.platformAccount.findMany();
  for (const acct of accounts) {
    if (crypto.isEncrypted(acct.credentialsEncrypted)) {
      // Already encrypted; just make sure no plaintext lingers
      if (acct.password) {
        await prisma.platformAccount.update({ where: { id: acct.id }, data: { password: null } });
        accountsMigrated++;
      } else {
        accountsSkipped++;
      }
      continue;
    }

    let creds: { email?: string | null; password?: string | null } | null = null;
    if (acct.credentialsEncrypted) {
      try {
        const decoded = Buffer.from(acct.credentialsEncrypted, 'base64').toString('utf8');
        creds = JSON.parse(decoded);
      } catch {
        console.warn(`  ! PlatformAccount ${acct.id}: credentials are neither v1 nor base64 JSON; left untouched`);
        accountsUnreadable++;
        continue;
      }
    } else if (acct.password) {
      creds = { email: acct.email, password: acct.password };
    }

    if (!creds) {
      accountsSkipped++;
      continue;
    }

    await prisma.platformAccount.update({
      where: { id: acct.id },
      data: { credentialsEncrypted: crypto.encryptJson(creds), password: null },
    });
    accountsMigrated++;
  }

  let gmailMigrated = 0;
  const configs = await prisma.gmailConfig.findMany();
  for (const cfg of configs) {
    const data: { accessToken?: string; refreshToken?: string; imapPassword?: string } = {};
    for (const field of ['accessToken', 'refreshToken', 'imapPassword'] as const) {
      const value = cfg[field];
      if (value && !crypto.isEncrypted(value)) data[field] = crypto.encrypt(value);
    }
    if (Object.keys(data).length > 0) {
      await prisma.gmailConfig.update({ where: { id: cfg.id }, data });
      gmailMigrated++;
    }
  }

  console.log(
    `Platform accounts: ${accountsMigrated} migrated, ${accountsSkipped} already fine, ${accountsUnreadable} unreadable.`,
  );
  console.log(`Gmail configs: ${gmailMigrated} migrated.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
