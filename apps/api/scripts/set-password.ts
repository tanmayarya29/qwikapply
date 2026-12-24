/**
 * Admin tool: set a user's password from the terminal (for servers without email, where the reset page cannot send a link).
 *
 * Usage (from apps/api, with DATABASE_URL in the environment or .env):
 *   npm run user:set-password -- someone@example.com
 *
 * The password is typed at a hidden prompt (twice). For scripted use, NEW_PASSWORD may be set instead.
 * The change is written to the audit log as auth.password_set_by_admin.
 */
import * as bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  /* dotenv optional */
}

const MIN_LENGTH = 8;

function askHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      reject(new Error('No terminal to prompt on. Run this in a terminal, or set NEW_PASSWORD.'));
      return;
    }
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch: string) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (c === '\u0003') {
          stdin.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    console.error('Usage: npm run user:set-password -- <email>');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) {
      console.error(`No user with email ${email}`);
      process.exit(1);
    }

    let password = process.env.NEW_PASSWORD ?? '';
    if (!password) {
      password = await askHidden('New password: ');
      const again = await askHidden('Type it again: ');
      if (password !== again) {
        console.error('The two passwords did not match. Nothing changed.');
        process.exit(1);
      }
    }
    if (password.length < MIN_LENGTH) {
      console.error(`Use at least ${MIN_LENGTH} characters. Nothing changed.`);
      process.exit(1);
    }

    const hash = await bcrypt.hash(password, 12);
    await prisma.user.update({ where: { id: user.id }, data: { password: hash, passwordChangedAt: new Date() } });
    await prisma.auditLog
      .create({ data: { userId: user.id, actor: 'system', action: 'auth.password_set_by_admin', target: user.id, meta: {} } })
      .catch(() => undefined);
    console.log(`Password updated for ${email}. They can sign in with it now, and are signed out everywhere else.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
