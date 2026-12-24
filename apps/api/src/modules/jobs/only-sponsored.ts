import type { Prisma } from '@prisma/client';
import { WORLDWIDE } from '../../common/remote-reach';
import { countriesIn } from '../matching/places';
import type { PrismaService } from '../prisma/prisma.service';
import { sponsored } from './who-can-apply';

/** The user's own country, from their profile; empty when it has none. */
export async function homeOf(prisma: PrismaService, userId: string): Promise<string[]> {
  const profile = await prisma.applicationProfile.findUnique({ where: { userId }, select: { country: true } });
  return [...countriesIn(profile?.country ?? '')];
}

/**
 * For someone who wants jobs abroad only with a visa: the jobs they may see and be applied to. Null when they did not
 * ask for that, or when their profile has no country, since "abroad" then means nothing. A job whose country is not
 * known is kept. Read at use, never stored, so a changed post or sponsor list counts at once.
 */
export async function onlySponsoredAbroad(prisma: PrismaService, userId: string): Promise<Prisma.JobListingWhereInput | null> {
  const prefs = await prisma.jobPreference.findUnique({ where: { userId }, select: { abroadIfSponsored: true } });
  if (!prefs?.abroadIfSponsored) return null;
  const home = await homeOf(prisma, userId);
  return home.length ? { OR: [{ countries: { isEmpty: true } }, { countries: { hasSome: [...home, WORLDWIDE] } }, ...sponsored()] } : null;
}
