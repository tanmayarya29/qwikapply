import { Controller, Post, Get, Delete, Body, Param, Query, Patch, NotFoundException } from '@nestjs/common';
import { ScraperService } from './scraper.service';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { assertPublicHttpUrl } from '../../common/security/url-guard';
import { CreateMonitorDto, ScrapeUrlDto, UpdateMonitorDto } from './dto/scraper.dto';

@Controller('scraper')
export class ScraperController {
  constructor(
    private readonly scraper: ScraperService,
    private readonly prisma: PrismaService,
  ) {}

  /** Throws NotFound unless the monitor belongs to the user. */
  private async assertMonitorOwned(userId: string, id: string) {
    const monitor = await this.prisma.careerMonitor.findFirst({ where: { id, userId }, select: { id: true } });
    if (!monitor) throw new NotFoundException('Monitor not found');
  }

  /**
   * Trigger a career page scrape for a specific monitor.
   */
  @Post('career-page/:monitorId')
  async scrapeCareerPage(@CurrentUser('sub') userId: string, @Param('monitorId') monitorId: string) {
    await this.assertMonitorOwned(userId, monitorId);
    return this.scraper.scrapeCareerPage(monitorId);
  }

  /**
   * Enrich a company profile with publicly available data.
   */
  @Roles('admin')
  @Post('enrich/:companyId')
  async enrichCompany(@Param('companyId') companyId: string) {
    await this.scraper.enrichCompany(companyId);
    return { enriched: true };
  }

  /**
   * Create a new career monitor.
   */
  @Post('monitors')
  async createMonitor(@CurrentUser('sub') userId: string, @Body() body: CreateMonitorDto) {
    // Ensure company exists
    const company = await this.prisma.company.findUnique({ where: { id: body.companyId } });
    if (!company) {
      // Create company stub
      await this.prisma.company.create({
        data: { id: body.companyId, name: body.companyId, domain: body.careerUrl },
      });
    }

    const monitor = await this.prisma.careerMonitor.upsert({
      where: { userId_companyId: { userId, companyId: body.companyId } },
      update: {
        careerUrl: body.careerUrl,
        keywords: body.keywords,
        autoApply: body.autoApply ?? false,
        isActive: true,
      },
      create: {
        userId,
        companyId: body.companyId,
        careerUrl: body.careerUrl,
        keywords: body.keywords,
        autoApply: body.autoApply ?? false,
      },
    });

    return monitor;
  }

  /**
   * List all career monitors for the user.
   */
  @Get('monitors')
  async listMonitors(@CurrentUser('sub') userId: string) {
    return this.prisma.careerMonitor.findMany({
      where: { userId },
      include: {
        company: true,
        results: { orderBy: { scrapedAt: 'desc' }, take: 3 },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Delete a career monitor.
   */
  @Delete('monitors/:id')
  async deleteMonitor(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    await this.assertMonitorOwned(userId, id);
    await this.prisma.careerMonitor.delete({ where: { id } });
    return { deleted: true };
  }

  @Patch('monitors/:id')
  async updateMonitor(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: UpdateMonitorDto) {
    await this.assertMonitorOwned(userId, id);
    return this.prisma.careerMonitor.update({
      where: { id },
      data: {
        careerUrl: body.careerUrl,
        keywords: body.keywords ?? undefined,
        frequency: body.frequency,
        autoApply: body.autoApply,
        isActive: body.isActive,
      },
    });
  }

  /**
   * Trigger the legacy (non-ATS) scrape for all active monitors (all tenants): admin only.
   */
  @Roles('admin')
  @Post('run-all')
  async runAll() {
    await this.scraper.runScheduledScrapes();
    return { triggered: true };
  }

  /**
   * Get scrape history/results for a monitor.
   */
  @Get('monitors/:id/results')
  async getResults(@CurrentUser('sub') userId: string, @Param('id') id: string, @Query('limit') limit = '10') {
    await this.assertMonitorOwned(userId, id);
    const take = Math.min(Math.max(Number(limit) || 10, 1), 100);
    return this.prisma.scrapeResult.findMany({
      where: { monitorId: id },
      orderBy: { scrapedAt: 'desc' },
      take,
    });
  }

  /**
   * Universal: Scrape jobs from ANY URL. Admin only; the URL must be public http(s)
   * and must not resolve to private, loopback or link-local addresses (SSRF guard).
   */
  @Roles('admin')
  @Post('scrape-url')
  async scrapeUrl(@CurrentUser('sub') userId: string, @Body() body: ScrapeUrlDto) {
    const raw = /^[a-z][a-z0-9+.-]*:\/\//i.test(body.url) ? body.url : `https://${body.url}`;
    const url = await assertPublicHttpUrl(raw);
    return this.scraper.scrapeAnyUrl(userId, url.toString(), body.keywords, body.maxPages || 5);
  }
}
