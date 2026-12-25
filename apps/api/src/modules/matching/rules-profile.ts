import type { PrismaService } from '../prisma/prisma.service';
import { parseJsonArray } from './matching.logic';
import { buildRulesProfile, type RulesProfile } from './rules-match';

/** The user's skills, wanted roles and years. Null without a resume or wanted roles. */
export async function rulesProfileOf(prisma: PrismaService, userId: string, now: Date): Promise<RulesProfile | null> {
  const [resume, prefs] = await Promise.all([
    prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, select: { contentJson: true, rawText: true } }),
    prisma.jobPreference.findUnique({ where: { userId }, select: { keywords: true } }),
  ]);
  const roles = parseJsonArray(prefs?.keywords);
  return resume || roles.length ? buildRulesProfile(resume?.contentJson, resume?.rawText, roles, now) : null;
}
