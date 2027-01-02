/**
 * How the human checks on real forms went: shown, answered by the user, and whether the application was sent afterwards.
 * Counts and times only, no names. Reads and changes nothing. Run: npm run -s captcha:results -- [days]
 */
import { PrismaClient } from '@prisma/client';
import { SUBMITTED_FAMILY_STATUSES } from '../src/modules/automation/run-outcome';

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('dotenv').config();
} catch {
  /* dotenv optional */
}

interface Row { forms: Set<string>; answered: Set<string>; sent: Set<string>; seconds: number[] }

async function main() {
  const days = Number(process.argv[2] ?? 30);
  if (!(days > 0)) throw new Error('Usage: npm run -s captcha:results -- [days]');
  const prisma = new PrismaClient();
  try {
    const entries = await prisma.applicationTimeline.findMany({
      where: { status: 'CHECK', createdAt: { gt: new Date(Date.now() - days * 86_400_000) } },
      select: { applicationId: true, metadata: true, application: { select: { status: true } } },
    });
    const rows = new Map<string, Row>();
    for (const e of entries) {
      const m = (e.metadata ?? {}) as { via?: string; vendor?: string; state?: string; seconds?: number; answers?: number; answerSeconds?: number[] };
      const key = `${m.via ?? '?'}, ${m.vendor ?? '?'}`;
      const row = rows.get(key) ?? { forms: new Set(), answered: new Set(), sent: new Set(), seconds: [] };
      rows.set(key, row);
      row.forms.add(e.applicationId);
      const sent = SUBMITTED_FAMILY_STATUSES.includes(e.application.status);
      if (sent) row.sent.add(e.applicationId);
      // Answering can load the next page before the check is seen to close, so a sent form counts as answered.
      if (sent || m.state === 'closed' || (m.answers ?? 0) > 0) row.answered.add(e.applicationId);
      if (m.state === 'closed' && m.seconds !== undefined) row.seconds.push(m.seconds);
      row.seconds.push(...(m.answerSeconds ?? []));
    }
    if (!rows.size) console.log(`No human checks were recorded in the last ${days} days.`);
    for (const [key, r] of rows) {
      const sorted = [...r.seconds].sort((a, b) => a - b);
      const median = sorted.length ? `${sorted[Math.floor(sorted.length / 2)]} s` : 'not known';
      console.log(`${key}: ${r.forms.size} forms, ${r.answered.size} answered, ${r.sent.size} sent, median time to answer ${median}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
