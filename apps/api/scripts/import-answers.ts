/**
 * Brings saved questions and answers from another copy of the app into one user's account. Rows come in as JSON on
 * standard input, so nothing is written to disk and only the columns you select are ever read. Imported answers wait
 * under "Needs review" and no form uses them until the user confirms them. Only counts are printed.
 *
 * Usage (from apps/api, with DATABASE_URL in the environment or .env). Add --dry-run to count without saving:
 *   sqlite3 -json "file:/path/to/old.db?mode=ro&immutable=1" \
 *     "select question, answer, category, source, usageCount from qa_bank where userId = '<old user id>'" \
 *     | npm run -s user:import-answers -- someone@example.com --dry-run
 */
import { readFileSync } from 'fs';
import { PrismaClient } from '@prisma/client';
import { type OldAnswer, planImport } from '../src/modules/profile/saved-answers';

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  /* dotenv optional */
}

async function main() {
  const [email, flag] = process.argv.slice(2);
  if (!email) throw new Error('Usage: … | npm run -s user:import-answers -- <email> [--dry-run]');
  const rows = JSON.parse(readFileSync(0, 'utf8').trim() || '[]') as OldAnswer[];
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true } });
    if (!user) throw new Error('No user with that email');
    const existing = await prisma.qAEntry.findMany({ where: { userId: user.id }, select: { question: true } });
    const { add, skipped } = planImport(rows, existing.map((e) => e.question));
    if (flag !== '--dry-run') await prisma.qAEntry.createMany({ data: add.map((a) => ({ ...a, userId: user.id })) });
    console.log(JSON.stringify({ read: rows.length, [flag === '--dry-run' ? 'wouldAdd' : 'added']: add.length, skipped }));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  // A JSON error can quote the input, so only its kind is shown.
  console.error(err instanceof SyntaxError ? 'The input is not valid JSON' : err instanceof Error ? err.message : err);
  process.exit(1);
});
