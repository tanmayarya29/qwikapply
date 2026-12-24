import type { PrismaService } from '../prisma/prisma.service';

/** The app's agents. Each owns some of the scheduled work; see TeamService for what it reports. */
export const AGENTS = ['finder', 'applier', 'referrals', 'linkedin', 'mail'] as const;
export type AgentKey = (typeof AGENTS)[number];
/** The applier's pause is autopilot's own switch, so both places always agree. */
export type PausableAgent = Exclude<AgentKey, 'applier'>;

/** The users who paused this agent. Scheduled work leaves them out. */
export async function usersWhoPaused(prisma: PrismaService, agent: PausableAgent): Promise<Set<string>> {
  const rows = await prisma.autopilotSettings.findMany({ where: { pausedAgents: { has: agent } }, select: { userId: true } });
  return new Set(rows.map((r) => r.userId));
}
