/**
 * Admin tool: give one user's account its own Gemini key, taken from env files on this computer. Only that account uses
 * it, so other people's resumes never reach the key. The key is tested, stored encrypted and never printed.
 *
 * Usage (from apps/api, with DATABASE_URL and ENCRYPTION_KEY in the environment or .env):
 *   npm run user:set-gemini-key -- someone@example.com /path/to/.env [/path/to/another/.env]
 */
import { existsSync, readFileSync } from 'fs';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { EncryptionService } from '../src/common/crypto/encryption.service';

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  /* dotenv optional */
}

const MODEL = 'gemini-3.5-flash';

/** Every value of a GEMINI… key variable in the files; other variables are not looked at. */
function geminiKeys(files: string[]): string[] {
  const keys = files.filter((f) => existsSync(f)).flatMap((f) =>
    readFileSync(f, 'utf8').split('\n').flatMap((line) => {
      const m = /^\s*(?:export\s+)?GEMINI_[A-Z0-9_]*KEYS?[A-Z0-9_]*\s*=\s*(.*)$/.exec(line);
      return m ? m[1].replace(/\s+#.*$/, '').replace(/['"]/g, '').split(',').map((k) => k.trim()) : [];
    }),
  );
  return [...new Set(keys.filter((k) => k.length > 20))];
}

/** A tiny real request: listing models also works for keys that may not generate anything. */
async function works(key: string): Promise<string> {
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Reply with OK.' }] }] }),
      signal: AbortSignal.timeout(30_000),
    });
    return res.ok ? 'ok' : `status ${res.status}`;
  } catch (err) {
    return (err as Error).name;
  }
}

async function main() {
  const [email, ...files] = process.argv.slice(2);
  if (!email || !files.length) throw new Error('Usage: npm run user:set-gemini-key -- <email> <env file> [more env files]');
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true } });
    if (!user) throw new Error('No user with that email');
    const keys = geminiKeys(files);
    console.log(`${keys.length} Gemini key(s) found.`);
    for (const [i, key] of keys.entries()) {
      const result = await works(key);
      console.log(`Key ${i + 1}: ${result}`);
      if (result !== 'ok') continue;
      const data = { encryptedKey: new EncryptionService(new ConfigService()).encrypt(key), hint: key.slice(-4) };
      await prisma.userProviderKey.upsert({
        where: { userId_provider: { userId: user.id, provider: 'gemini' } },
        create: { userId: user.id, provider: 'gemini', ...data },
        update: data,
      });
      await prisma.auditLog.create({ data: { userId: user.id, actor: 'system', action: 'ai_key.set_by_admin', target: 'gemini', meta: {} } }).catch(() => undefined);
      console.log('Saved for that account only. It takes effect within a minute.');
      return;
    }
    throw new Error('None of the keys worked. Nothing changed.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
