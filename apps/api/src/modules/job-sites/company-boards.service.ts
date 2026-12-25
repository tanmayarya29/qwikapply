import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'crypto';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { AtsHttpError } from '../ats/ats-http';
import { AtsRegistry } from '../ats/ats.registry';
import type { AtsId } from '../ats/ats.types';
import { DiscoveryService } from '../discovery/discovery.service';
import { careerPageUrl } from '../discovery/starter-companies';
import { ALERT_SITE_DAYS } from '../job-leads/job-leads.service';
import { knownCities } from '../jobs/same-job';
import { companyKeys } from '../linkedin-connections/company-names';
import { PrismaService } from '../prisma/prisma.service';
import { usersWhoPaused } from '../team/agent-pauses';
import { isCut, placesMeet, sameTitle } from './same-role';

const DAY_MS = 86_400_000;
const PER_RUN = 10;
const LOOK_AGAIN_SECONDS = 3 * 86_400;
const LOOKUP_TIMEOUT_MS = 30_000;

/** The board addresses a company is likely to have: "Acme Labs" is acmelabs, acme-labs or acme. */
export function boardTokens(company: string): string[] {
  const keys = companyKeys(company);
  if (!keys) return [];
  return [...new Set([keys.key, keys.core].flatMap((k) => [k.replaceAll(' ', ''), k.replaceAll(' ', '-')]))].filter((t) => /^[a-z0-9-]{3,60}$/.test(t));
}

interface Lead {
  userId: string;
  title: string;
  company: string;
  location: string | null;
}

/**
 * Alert emails name companies whose own job boards we may not know yet. This looks for those boards on the public job
 * board services, never on the site that sent the email. Different companies share names, so a board counts only when
 * it lists the emailed role in the emailed city. From then on it is read like any other board.
 */
@Injectable()
export class CompanyBoardsService {
  private readonly logger = new Logger(CompanyBoardsService.name);

  /** Replaceable in tests. */
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly ats: AtsRegistry,
    private readonly discovery: DiscoveryService,
  ) {}

  /** After the hour's alert emails are read. */
  @Cron('35 * * * *')
  async lookHourly(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'company-boards', 50 * 60, () => this.runOnce(new Date()));
  }

  async runOnce(now: Date): Promise<number> {
    const [rows, known, paused] = await Promise.all([
      this.prisma.jobLead.findMany({
        where: { dismissedAt: null, company: { not: null }, location: { not: null }, emailedAt: { gte: new Date(now.getTime() - ALERT_SITE_DAYS * DAY_MS) } },
        orderBy: [{ emailedAt: 'desc' }, { id: 'asc' }],
        select: { userId: true, title: true, company: true, location: true },
      }),
      this.prisma.company.findMany({ where: { atsProvider: { not: null }, atsBoardToken: { not: null }, lastScrapedAt: { not: null } }, select: { name: true } }),
      usersWhoPaused(this.prisma, 'finder'),
    ]);
    const have = new Set(known.map((c) => companyKeys(c.name)?.key));
    const byCompany = new Map<string, Lead[]>();
    for (const lead of rows) {
      const { company } = lead;
      if (!company || paused.has(lead.userId) || isCut(company) || !knownCities(lead.location).length) continue;
      const key = companyKeys(company)?.key;
      if (key && !have.has(key)) byCompany.set(key, [...(byCompany.get(key) ?? []), { ...lead, company }]);
    }

    let looked = 0;
    let found = 0;
    for (const [key, leads] of byCompany) {
      if (looked >= PER_RUN) break;
      const roles = [...new Set(leads.map((l) => `${l.title}|${l.location}`))].sort();
      // A new role at the same company is worth another look.
      const mark = `company-board:${createHash('sha256').update([key, ...roles].join('\n')).digest('hex')}`;
      if (await this.ephemeral.get(mark)) continue;
      looked++;
      const { board, complete } = await this.find(leads);
      const added = !!board && (await this.add(leads, board));
      if (added) found++;
      // A service that didn't answer is asked again next hour.
      if (added || (!board && complete)) await this.ephemeral.set(mark, '1', LOOK_AGAIN_SECONDS);
    }
    if (looked) this.logger.log(`Looked for the job boards of ${looked} emailed companies, found ${found}`);
    return found;
  }

  private async find(leads: Lead[]): Promise<{ board: { atsProvider: AtsId; atsBoardToken: string } | null; complete: boolean }> {
    let complete = true;
    for (const token of boardTokens(leads[0].company)) {
      for (const adapter of this.ats.all()) {
        await this.sleep(300);
        try {
          const jobs = await adapter.listJobs(token, AbortSignal.timeout(LOOKUP_TIMEOUT_MS));
          const same = jobs.some((j) => leads.some((l) => sameTitle(l.title, j.title) && placesMeet(l.location, j.location ?? null)));
          if (same) return { board: { atsProvider: adapter.id, atsBoardToken: token }, complete };
        } catch (err: any) {
          if (err instanceof AtsHttpError && err.status === 404) continue;
          complete = false;
          this.logger.debug(`Could not look on ${adapter.id}: ${String(err?.message ?? err).slice(0, 160)}`);
        }
      }
    }
    return { board: null, complete };
  }

  private async add(leads: Lead[], board: { atsProvider: AtsId; atsBoardToken: string }): Promise<boolean> {
    const company = await this.prisma.company.upsert({
      where: { atsProvider_atsBoardToken: board },
      update: {},
      create: { name: leads[0].company, careerPageUrl: careerPageUrl(board), ...board },
      select: { id: true },
    });
    try {
      await this.discovery.syncAndMatch(company.id, [...new Set(leads.map((l) => l.userId))]);
      return true;
    } catch (err: any) {
      this.logger.warn(`First read of ${board.atsProvider}/${board.atsBoardToken} failed: ${err?.message ?? err}`);
      return false;
    }
  }
}
