/**
 * Lets one account use the login vault on real sites before its outside security test. For the owner's own computer:
 * the extension there must also be built with QWIKAPPLY_REAL_LOGINS=true. Everyone else keeps test pages only.
 *
 * Usage (from apps/api, with DATABASE_URL in the environment or .env):
 *   npm run user:allow-real-logins -- someone@example.com
 *   npm run user:allow-real-logins -- someone@example.com --any-site   (also: do not check each site's terms first)
 *   npm run user:allow-real-logins -- someone@example.com --remove
 */
import { PrismaClient } from '@prisma/client';
import { AuditAction } from '../src/modules/audit/audit.service';

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  /* dotenv optional */
}

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((a) => !a.startsWith('--'))?.trim().toLowerCase();
  if (!email || args.some((a) => a.startsWith('--') && !['--remove', '--any-site'].includes(a))) throw new Error('Usage: npm run user:allow-real-logins -- <email> [--any-site | --remove]');
  const realLoginsAt = args.includes('--remove') ? null : new Date();
  const anySiteAt = realLoginsAt && args.includes('--any-site') ? realLoginsAt : null;
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!user) throw new Error(`No account uses ${email}.`);
    await prisma.siteAccountSettings.upsert({ where: { userId: user.id }, create: { userId: user.id, realLoginsAt, anySiteAt }, update: { realLoginsAt, anySiteAt } });
    await prisma.auditLog.create({ data: { userId: user.id, actor: 'system', action: AuditAction.SiteAccountsRealLogins, target: user.id, meta: { allowed: !!realLoginsAt, anySite: !!anySiteAt } } });
    console.log(realLoginsAt ? `${email} may now use the login vault on real sites${anySiteAt ? ', whatever their terms say' : ''}.` : `${email} is back to test pages only.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
