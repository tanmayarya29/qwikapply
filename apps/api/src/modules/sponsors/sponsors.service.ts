import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { PrismaService } from '../prisma/prisma.service';
import { employerKey } from './employer-name';
import { KNOWN_AS, readSponsorList, SPONSOR_COUNTRIES, type SponsorRecord } from './sponsor-lists';

/** Marks companies that official lists name as visa sponsors. Only exact names count (see employerKey). */
@Injectable()
export class SponsorsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SponsorsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  /** Twice a day, so companies that came in with new jobs are checked soon. The UK list changes on most working days. */
  @Cron('20 4,16 * * *')
  async runScheduledCheck() {
    await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'sponsor-lists', 11 * 60 * 60, () => this.checkAll());
  }

  /** A new install, or the first start after this was added, should not wait half a day. */
  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || (await this.prisma.scheduledJob.findUnique({ where: { name: 'sponsor-lists' } }))) return;
    setTimeout(() => void this.runScheduledCheck(), 5 * 60_000).unref();
  }

  async checkAll() {
    const lists = new Map<string, Map<string, string>>();
    const failed: string[] = [];
    for (const country of SPONSOR_COUNTRIES) {
      try {
        lists.set(country, await readSponsorList(country));
      } catch (err: any) {
        failed.push(`${country}: ${err.message}`);
      }
    }
    const companies = await this.prisma.company.findMany({ select: { id: true, name: true, sponsorRecords: true } });
    let named = 0;
    for (const c of companies) {
      const old = (Array.isArray(c.sponsorRecords) ? c.sponsorRecords : []) as unknown as SponsorRecord[];
      const own = employerKey(c.name);
      const known = KNOWN_AS[own];
      const keys = known === null ? [] : [own, ...(known ? [employerKey(known)] : [])];
      const records = SPONSOR_COUNTRIES.flatMap((country): SponsorRecord[] => {
        const list = lists.get(country);
        // A list that could not be read keeps what it said last time.
        if (!list) return old.filter((r) => r.country === country);
        // The longer, checked name first: "Monzo" alone could be anyone.
        const employer = [...keys].reverse().map((k) => list.get(k)).find(Boolean);
        return employer ? [{ country, employer }] : [];
      });
      if (records.length) named++;
      if (JSON.stringify(records.map((r) => [r.country, r.employer])) === JSON.stringify(old.map((r) => [r.country, r.employer]))) continue;
      await this.prisma.company.update({
        where: { id: c.id },
        data: { sponsorRecords: records as unknown as Prisma.InputJsonValue, sponsorCountries: records.map((r) => r.country) },
      });
    }
    this.logger.log(`${named} of ${companies.length} companies are on an official sponsor list`);
    if (failed.length) throw new Error(failed.join('; '));
  }
}
