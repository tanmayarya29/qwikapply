import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CreateCompanyDto, UpdateCompanyDto } from './dto/company.dto';
import { PrismaService } from '../prisma/prisma.service';
import { AtsRegistry } from '../ats/ats.registry';
import { assertPublicHttpUrl } from '../../common/security/url-guard';

@Injectable()
export class CompaniesService {
  private readonly logger = new Logger(CompaniesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ats: AtsRegistry,
  ) {}

  async getAllCompanies() {
    return this.prisma.company.findMany({
      orderBy: { stabilityScore: 'desc' },
      include: {
        _count: {
          select: { jobListings: { where: { isActive: true } } },
        },
        careerMonitors: {
          select: { lastChecked: true },
          take: 1
        }
      },
    });
  }

  async getCompany(id: string) {
    const company = await this.prisma.company.findUnique({
      where: { id },
      include: {
        jobListings: {
          orderBy: { scrapedAt: 'desc' },
          take: 5,
        },
      },
    });
    if (!company) throw new NotFoundException('Company not found');
    return company;
  }

  async createCompany(data: CreateCompanyDto) {
    return this.prisma.company.create({
      data: {
        name: data.name,
        domain: data.domain || undefined,
        size: 'unknown',
        stabilityScore: 50,
      },
    });
  }

  async updateCompany(id: string, data: UpdateCompanyDto) {
    const existing = await this.prisma.company.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Company not found');
    // Explicitly pick fields; never pass the request body straight to Prisma
    return this.prisma.company.update({
      where: { id },
      data: {
        name: data.name,
        domain: data.domain,
        logoUrl: data.logoUrl,
        industry: data.industry,
        size: data.size,
        employeeCount: data.employeeCount,
        foundedYear: data.foundedYear,
        headquarters: data.headquarters,
        description: data.description,
        stabilityScore: data.stabilityScore,
        recentLayoffs: data.recentLayoffs,
        layoffCount: data.layoffCount,
        layoffDate: data.layoffDate,
        hiringTrend: data.hiringTrend,
        fundingStage: data.fundingStage,
        totalFunding: data.totalFunding,
        stockTicker: data.stockTicker,
        stockPrice: data.stockPrice,
        stockChange30d: data.stockChange30d,
        glassdoorRating: data.glassdoorRating,
        glassdoorUrl: data.glassdoorUrl,
        careerPageUrl: data.careerPageUrl,
      },
    });
  }

  async deleteCompany(id: string) {
    const existing = await this.prisma.company.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Company not found');
    return this.prisma.company.delete({ where: { id } });
  }

  async bulkDeleteCompanies(ids: string[]) {
    try {
      const result = await this.prisma.company.deleteMany({
        where: { id: { in: ids } },
      });
      this.logger.log(`Bulk deleted ${result.count} companies`);
      return { success: true, count: result.count };
    } catch (err: any) {
      this.logger.error(`Failed to bulk delete companies: ${err.message}`);
      throw err;
    }
  }

  private async saveAts(id: string, atsProvider: string | null, atsBoardToken: string | null) {
    try {
      return await this.prisma.company.update({ where: { id }, data: { atsProvider, atsBoardToken } });
    } catch (err: any) {
      if (err?.code === 'P2002') throw new ConflictException('Another company already uses this ATS board');
      throw err;
    }
  }

  /** Admin: set (or clear with nulls) the public ATS board a company posts on. */
  async setAts(id: string, atsProvider: string | null, atsBoardToken: string | null) {
    const existing = await this.prisma.company.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new NotFoundException('Company not found');
    if ((atsProvider === null) !== (atsBoardToken === null)) {
      throw new BadRequestException('atsProvider and atsBoardToken must both be set or both be null');
    }
    if (atsProvider !== null) {
      const valid = this.ats.all().map((a) => a.id as string);
      if (!valid.includes(atsProvider)) throw new BadRequestException(`atsProvider must be one of: ${valid.join(', ')}`);
    }
    return this.saveAts(id, atsProvider, atsBoardToken?.trim() ?? null);
  }

  /** Admin: derive the ATS board from the company's careerPageUrl. */
  async detectAts(id: string) {
    const company = await this.prisma.company.findUnique({ where: { id } });
    if (!company) throw new NotFoundException('Company not found');
    if (!company.careerPageUrl) throw new BadRequestException('Company has no careerPageUrl');
    const url = await assertPublicHttpUrl(company.careerPageUrl);
    const adapter = this.ats.forUrl(url.toString());
    const parsed = adapter?.parseUrl(url.toString());
    if (!adapter || !parsed) return { detected: false as const };
    const updated = await this.saveAts(id, adapter.id, parsed.boardToken);
    return { detected: true as const, atsProvider: updated.atsProvider, atsBoardToken: updated.atsBoardToken };
  }
}
