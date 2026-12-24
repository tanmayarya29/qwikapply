/**
 * Admin tool: make an existing account an admin, for example the first one. Admins can then give and remove admin
 * access for others under Admin > Users. The change is written to the audit log.
 *
 * Usage (from apps/api, with DATABASE_URL in the environment or .env):
 *   npm run user:set-admin -- someone@example.com
 *   npm run user:set-admin -- someone@example.com --remove
 *
 * The app does not check who owns a sign-up address yet, so check the name and sign-up date printed here.
 */
import { PrismaClient } from '@prisma/client';
import { setAdmin } from '../src/modules/admin/set-admin';

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  /* dotenv optional */
}

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((a) => !a.startsWith('--'));
  const unknown = args.filter((a) => a.startsWith('--') && a !== '--remove');
  if (!email || unknown.length) throw new Error('Usage: npm run user:set-admin -- <email> [--remove]');
  const admin = !args.includes('--remove');
  const prisma = new PrismaClient();
  try {
    const r = await setAdmin(prisma, email, admin);
    const who = `${r.email} (${r.name}, signed up ${r.createdAt.toISOString().slice(0, 10)})`;
    const state = admin ? 'an admin' : 'not an admin';
    console.log(r.changed ? `${who} is now ${state}. It applies at once, without signing in again.` : `${who} was already ${state}. Nothing changed.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
