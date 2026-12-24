import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, AuditService } from '../audit/audit.service';
import { referralMessage } from '../outreach/outreach-text';
import { OutreachService } from '../outreach/outreach.service';
import { PrismaService } from '../prisma/prisma.service';
import { companyKeys } from './company-names';
import { type ConnectionRow, NotAConnectionsFile, readConnections } from './connections-file';
import type { CompanyConnectionsDto, ConnectionsSummaryDto, KnownPersonDto } from './dto/linkedin-connections.dto';

/** LinkedIn's own limit on connections. */
const MAX_PEOPLE = 30_000;
const CHUNK = 5_000;

/** Who the user knows at each job's company, from the file LinkedIn gives its members. LinkedIn itself is never read. */
@Injectable()
export class LinkedInConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outreach: OutreachService,
    private readonly audit: AuditService,
  ) {}

  async summary(userId: string): Promise<ConnectionsSummaryDto> {
    const r = await this.prisma.linkedInConnection.aggregate({ where: { userId }, _count: { _all: true }, _max: { importedAt: true } });
    return { people: r._count._all, uploadedAt: r._max.importedAt };
  }

  /** Replaces what was uploaded before. */
  async upload(userId: string, file: Buffer | undefined): Promise<ConnectionsSummaryDto> {
    let people: ConnectionRow[];
    try {
      people = readConnections(file?.toString('utf8') ?? '');
    } catch (err) {
      if (err instanceof NotAConnectionsFile) throw new BadRequestException('This isn’t LinkedIn’s Connections.csv file. Look for that name in the download from LinkedIn.');
      throw err;
    }
    if (!people.length) throw new BadRequestException('This file has no connections in it.');
    if (people.length > MAX_PEOPLE) throw new BadRequestException('This file has more people than LinkedIn allows. Is it the right one?');
    const importedAt = new Date();
    await this.prisma.$transaction(
      async (tx) => {
        await tx.linkedInConnection.deleteMany({ where: { userId } });
        for (let i = 0; i < people.length; i += CHUNK) {
          await tx.linkedInConnection.createMany({ data: people.slice(i, i + CHUNK).map((p) => ({ ...p, userId, importedAt })) });
        }
      },
      { timeout: 60_000 },
    );
    await this.audit.record({ userId, actor: userId, action: AuditAction.ConnectionsImported, meta: { people: people.length } });
    return this.summary(userId);
  }

  async remove(userId: string): Promise<void> {
    await this.prisma.$transaction([this.prisma.linkedInConnection.deleteMany({ where: { userId } }), this.prisma.connectionAsk.deleteMany({ where: { userId } })]);
    await this.audit.record({ userId, actor: userId, action: AuditAction.ConnectionsDeleted });
  }

  /** The companies of the user's jobs where they know somebody. */
  async companies(userId: string): Promise<CompanyConnectionsDto[]> {
    const people = await this.prisma.linkedInConnection.groupBy({
      by: ['companyKey', 'companyCore'],
      where: { userId, companyCore: { not: null } },
      _count: { _all: true },
    });
    if (!people.length) return [];
    const byCore = new Map<string, { key: string | null; count: number }[]>();
    for (const p of people) byCore.set(p.companyCore!, [...(byCore.get(p.companyCore!) ?? []), { key: p.companyKey, count: p._count._all }]);
    const jobs = await this.prisma.jobListing.findMany({
      where: { applications: { some: { userId, archivedAt: null } } },
      distinct: ['companyId'],
      select: { company: { select: { name: true } } },
    });
    const companies = [...new Set(jobs.map((j) => j.company.name))];
    const sum = (xs: { count: number }[]) => xs.reduce((n, x) => n + x.count, 0);
    return companies.flatMap((name) => {
      const keys = companyKeys(name);
      const found = keys ? byCore.get(keys.core) : undefined;
      if (!found) return [];
      return [{ company: name, people: sum(found.filter((f) => f.key === keys!.key)), possible: sum(found.filter((f) => f.key !== keys!.key)) }];
    });
  }

  /** The people at one job's company, each with a message to send. */
  async forApplication(userId: string, applicationId: string): Promise<KnownPersonDto[]> {
    const facts = await this.outreach.factsFor(userId, applicationId);
    const keys = companyKeys(facts.company);
    if (!keys) return [];
    const [people, asks] = await Promise.all([
      this.prisma.linkedInConnection.findMany({ where: { userId, companyCore: keys.core }, orderBy: [{ connectedOn: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }], take: 200 }),
      this.prisma.connectionAsk.findMany({ where: { userId, applicationId }, select: { profileUrl: true, askedAt: true } }),
    ]);
    const askedAt = new Map(asks.map((a) => [a.profileUrl, a.askedAt]));
    return people
      .map((p) => {
        const sameCompany = p.companyKey === keys.key;
        return {
          id: p.id,
          name: p.name,
          position: p.position,
          company: p.company!,
          profileUrl: p.profileUrl,
          connectedOn: p.connectedOn,
          sameCompany,
          message: referralMessage(facts, { name: p.name, otherCompany: sameCompany ? null : p.company }),
          askedAt: askedAt.get(p.profileUrl) ?? null,
        };
      })
      .sort((a, b) => Number(b.sameCompany) - Number(a.sameCompany));
  }

  /** The user says whether they asked this person. We never send it. */
  async setAsked(userId: string, applicationId: string, connectionId: string, asked: boolean): Promise<KnownPersonDto> {
    const person = (await this.forApplication(userId, applicationId)).find((p) => p.id === connectionId);
    if (!person) throw new NotFoundException('Person not found');
    const { profileUrl, name } = person;
    if (!asked) {
      await this.prisma.connectionAsk.deleteMany({ where: { userId, applicationId, profileUrl } });
      return { ...person, askedAt: null };
    }
    if (person.askedAt) return person;
    const askedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.connectionAsk.upsert({ where: { applicationId_profileUrl: { applicationId, profileUrl } }, create: { userId, applicationId, profileUrl, askedAt }, update: {} }),
      this.prisma.applicationTimeline.create({ data: { applicationId, status: 'OUTREACH', details: `You asked ${name} for a referral`, automated: false } }),
    ]);
    return { ...person, askedAt };
  }
}
