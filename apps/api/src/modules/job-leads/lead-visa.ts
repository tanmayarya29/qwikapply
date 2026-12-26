import { WORLDWIDE, reach } from '../../common/remote-reach';
import type { PrismaService } from '../prisma/prisma.service';
import { normalizeQuestion } from '../profile/answer-resolver';

export const LEAD_VISA = ['not_needed', 'may_sponsor', 'unknown'] as const;
/** unknown: abroad, and no sponsor list names the employer. Null: the email does not say which country, or the user's own is not known. */
export type LeadVisa = (typeof LEAD_VISA)[number] | null;

const key = (s?: string | null) => normalizeQuestion(s ?? '');

/** Countries whose official sponsor list names the company. */
export async function sponsorsOf(prisma: PrismaService, names: (string | null | undefined)[]): Promise<(name?: string | null) => string[]> {
  const wanted = [...new Set(names.filter((n): n is string => !!n))];
  const out = new Map<string, string[]>();
  const rows = wanted.length
    ? await prisma.company.findMany({
        where: { OR: wanted.map((name) => ({ name: { equals: name, mode: 'insensitive' as const } })) },
        select: { name: true, sponsorCountries: true },
      })
    : [];
  for (const r of rows) out.set(key(r.name), [...new Set([...(out.get(key(r.name)) ?? []), ...r.sponsorCountries])]);
  return (name) => out.get(key(name)) ?? [];
}

/** All an alert email tells about a visa: where the job is, and whether a list names the employer. */
export function leadVisa(lead: { title: string; location?: string | null }, home: string[], sponsors: string[]): LeadVisa {
  const countries = reach(lead);
  if (!home.length || !countries.length) return null;
  if (countries.some((c) => c === WORLDWIDE || home.includes(c))) return 'not_needed';
  return countries.some((c) => sponsors.includes(c)) ? 'may_sponsor' : 'unknown';
}
