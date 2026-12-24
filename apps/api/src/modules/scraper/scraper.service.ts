import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { parseJsonArray } from '../matching/matching.logic';
import { LlmService } from '../llm/llm.service';
import { TelegramService } from '../telegram/telegram.service';
import * as cheerio from 'cheerio';
import { SearchService } from '../search/search.service';
import yahooFinance from 'yahoo-finance2';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { ApplicationsService } from '../applications/applications.service';
import { bumpCounters, loadPolicyCounters, withinDailyCaps } from '../automation/autopilot-counters';
import type { PolicyCounters, PolicySettings } from '../autopilot/autopilot-policy';
import { isRetryable, retryCandidateWhere, shouldIncrementRetry } from '../applications/retry-policy';
import { MatchingService } from '../matching/matching.service';
import { parsePostedAt } from './scraper.utils';
export interface ScrapedJob {
  title: string;
  url: string;
  location: string;
  department: string;
  companyName?: string;
  description?: string;
  salary?: string;
  jobType?: string;
  postedAt?: string;
  requirements?: string[];
}

/**
 * Company Scraper — background engine for job discovery and company intelligence.
 *
 * Features:
 * - Career page scraping with configurable frequency
 * - New job detection and alert notifications
 * - Company profile enrichment (size, ratings, funding)
 * - Compensation data aggregation
 * - Automatic job matching for new listings
 */
import { BrowserService } from '../browser/browser.service';

@Injectable()
export class ScraperService {
  private readonly logger = new Logger(ScraperService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly telegram: TelegramService,
    private readonly searchService: SearchService,
    private readonly browser: BrowserService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly applications: ApplicationsService,
    private readonly matching: MatchingService,
  ) {}

  /** Runs `fn` only if this instance wins the lock, so a cron fires once across instances. */
  private async runLocked(name: string, ttlSeconds: number, fn: () => Promise<void>) {
    const got = await this.ephemeral.acquireLock(`cron:${name}`, ttlSeconds);
    if (!got) {
      this.logger.debug(`Cron "${name}" is held by another instance; skipping`);
      return;
    }
    try {
      await fn();
    } catch (err: any) {
      this.logger.error(`Cron "${name}" failed: ${err.message}`);
    }
    // Intentionally NOT released: the TTL (shorter than the cron interval) prevents a
    // slower second instance from re-running the same tick after we finish.
  }

  /**
   * Cron: legacy browser scrape for NON-ATS monitors only (ATS-backed companies are synced
   * through the public board APIs by DiscoveryService). Runs every 6 hours.
   * Only stores shared listings; it never creates applications or enqueues anything.
   */
  @Cron(CronExpression.EVERY_6_HOURS)
  async runScheduledScrapes() {
    await this.runLocked('scheduled-scrapes', 5 * 60 * 60, async () => {
      const monitors = await this.prisma.careerMonitor.findMany({
        where: { isActive: true, company: { atsProvider: null } },
        include: { company: true },
      });

      this.logger.log(`Running scheduled scrape for ${monitors.length} non-ATS monitors`);

      const affected = new Set<string>();
      for (const monitor of monitors) {
        try {
          await this.scrapeCareerPage(monitor.id);
          affected.add(monitor.userId);
        } catch (err: any) {
          this.logger.error(`Scrape failed for ${monitor.company.name}: ${err.message}`);
        }
      }
      if (affected.size) await this.matching.matchForUsers([...affected]);
    });
  }

  /**
   * Cron: Retry failed applications automatically.
   * Runs every hour. Selects failed apps under the retry cap whose nextRetryAt is due.
   */
  @Cron(CronExpression.EVERY_HOUR)
  async retryFailedApplications() {
    await this.runLocked('retry-failed-applications', 50 * 60, async () => {
      this.logger.log(`Checking for failed applications to retry...`);
      const now = new Date();

      const candidates = await this.prisma.application.findMany({
        where: retryCandidateWhere(now),
        orderBy: { updatedAt: 'asc' },
        take: 50,
        include: { job: { select: { platform: true } } },
      });
      const due = candidates.filter((a) => isRetryable(a, now));
      this.logger.log(`Found ${due.length} failed applications due for retry.`);

      // System-initiated re-runs obey autopilot: a paused user is skipped, and each retry counts against the
      // user's daily / per-platform caps (same counters helper as the scheduler). Users without settings are
      // not on autopilot: no caps apply to their retries.
      const perUser = new Map<string, { settings: PolicySettings | null; counters: PolicyCounters | null }>();
      for (const app of due) {
        try {
          let ctx = perUser.get(app.userId);
          if (!ctx) {
            const settings = (await this.prisma.autopilotSettings.findUnique({ where: { userId: app.userId } })) as unknown as PolicySettings | null;
            ctx = {
              settings,
              counters: settings ? await loadPolicyCounters(this.prisma, app.userId, settings.timezone, now) : null,
            };
            perUser.set(app.userId, ctx);
          }
          if (ctx.settings?.paused) {
            this.logger.log(`Skipping retry of ${app.id}: autopilot is paused for the user`);
            continue;
          }
          if (ctx.settings && ctx.counters && !withinDailyCaps(ctx.settings, app.job.platform, ctx.counters)) {
            this.logger.log(`Skipping retry of ${app.id}: daily cap reached`);
            continue;
          }
          await this.applications.enqueueApply(app.id, app.userId, { incrementRetry: shouldIncrementRetry(app.lastError) });
          if (ctx.counters) bumpCounters(ctx.counters, app.job.platform);
          await this.prisma.applicationTimeline.create({
            data: {
              applicationId: app.id,
              status: 'RETRYING',
              details: `Auto-retry triggered (Attempt ${app.retryCount + 1})`,
              automated: true,
            },
          });
        } catch (err: any) {
          if (err instanceof ConflictException) {
            this.logger.log(`Skipping retry of ${app.id}: ${err.message}`);
          } else {
            this.logger.error(`Failed to retry application ${app.id}: ${err.message}`);
          }
        }
      }
    });
  }

  /**
   * Scrape a company career page and detect new jobs.
   */
  async scrapeCareerPage(monitorId: string): Promise<{ newJobs: ScrapedJob[]; totalJobs: number }> {
    const monitor = await this.prisma.careerMonitor.findUnique({
      where: { id: monitorId },
      include: { company: true },
    });

    if (!monitor) throw new Error(`Monitor ${monitorId} not found`);

    const careerUrl = this.ensureProtocol(monitor.careerUrl);
    this.logger.log(`Scraping: ${monitor.company.name} — ${careerUrl}`);
    
    // Always use browser for reliability — stealth mode handles anti-bot
    const rawJobs = await this.scrapeUrlWithBrowser(careerUrl, 5);

    // Listings are shared across users, so ALL scraped jobs are stored; the monitor's keywords only
    // decide which new jobs this user is alerted about (and, later, matched against).
    const keywords: string[] = parseJsonArray(monitor.keywords);
    const matchedJobs = keywords.length
      ? rawJobs.filter((job) => keywords.some((kw) => job.title.toLowerCase().includes(kw.toLowerCase())))
      : rawJobs;

    // Find which jobs are new (not in previous scrape results)
    const existingUrls = new Set<string>(
      parseJsonArray(
        (await this.prisma.scrapeResult.findMany({
          where: { monitorId },
          orderBy: { scrapedAt: 'desc' },
          take: 1,
        }))?.[0]?.jobUrls,
      ),
    );

    const newJobs = matchedJobs.filter((j) => !existingUrls.has(j.url));

    // Upsert listings only: this path never creates or modifies applications.
    for (const job of rawJobs) {
      try {
        const listing = await this.prisma.jobListing.upsert({
          where: { url: job.url },
          update: { isActive: true, scrapedAt: new Date() },
          create: {
            companyId: monitor.companyId,
            title: job.title,
            url: job.url,
            platform: this.detectPlatform(job.url),
            location: job.location,
            description: job.description || `Discovered on ${monitor.company.name} career page`,
            salary: job.salary || null,
            jobType: job.jobType || null,
            requirements: job.requirements || [],
            postedAt: parsePostedAt(job.postedAt),
          },
        });

        // Index for search
        await this.searchService.indexJob({ ...listing, company: monitor.company });
      } catch (err: any) {
        this.logger.error(`Failed to persist scraped job "${job.title}" (${job.url}): ${err.message}`);
      }
    }

    // Save scrape result
    await this.prisma.scrapeResult.create({
      data: {
        monitorId,
        jobsFound: rawJobs.length,
        newJobs: newJobs.length,
        jobUrls: rawJobs.map(j => j.url),
      },
    });

    // Update monitor
    await this.prisma.careerMonitor.update({
      where: { id: monitorId },
      data: { lastChecked: new Date() },
    });

    // Notify user about new jobs
    if (newJobs.length > 0 && monitor.userId) {
      const jobList = newJobs.slice(0, 5).map(j => `• ${j.title} — ${j.location}`).join('\n');
      await this.telegram.sendAlert(
        monitor.userId,
        `🆕 *${newJobs.length} new job(s) at ${monitor.company.name}!*\n\n${jobList}${newJobs.length > 5 ? `\n\n_...and ${newJobs.length - 5} more_` : ''}`,
      );
    }

    this.logger.log(`${monitor.company.name}: ${rawJobs.length} total, ${matchedJobs.length} matched, ${newJobs.length} new`);

    return { newJobs, totalJobs: rawJobs.length };
  }

  /**
   * Extract job listings from HTML using common career page patterns.
   */
  private extractJobs($: any, careerUrl: string): ScrapedJob[] {
    const jobs: ScrapedJob[] = [];
    const base = new URL(careerUrl).origin;

    // Common job listing selectors
    const selectors = [
      // Microsoft Careers
      'a[id*="job-card-"]', 'a.card-F1ebU',
      // LinkedIn Public Pages
      '.base-card', '.job-search-card', '.result-card',
      // Greenhouse
      '.opening', '.job-listing', '.job-post',
      // Lever
      '.posting', '.job-posting',
      // Workday
      '[data-automation-id="jobTitle"]',
      // Oracle Cloud
      '.job-grid-item', '.job-tile', 'a.job-grid-item__link',
      // Generic
      '.career-listing', '.job-card', '.position', '.vacancy',
      '[class*="job"]', '[class*="career"]', '[class*="position"]',
      'article', '.listing',
    ];

    for (const selector of selectors) {
      $(selector).each((_: any, el: any) => {
        const $el = $(el);
        
        // Title Extraction with better fallbacks
        let title = '';
        if (selector.includes('job-card')) {
          // Microsoft specific
          title = $el.find('div > div:first-child > div').first().text().trim();
        }
        
        if (!title) {
          title = $el.find('a, h2, h3, h4, .title, .job-title, [class*="title"]').first().text().trim();
        }
        
        if (!title && selector.includes('card')) {
           title = $el.text().split('\n')[0].trim();
        }

        // Company Extraction (New)
        let companyName = '';
        companyName = $el.find('.base-search-card__subtitle, .job-search-card__subtitle, .company, .company-name, [class*="company"]').first().text().trim();
        if (!companyName) {
          // Try to find text that isn't the title or location
          const allText = $el.text().split('\n').map((t: string) => t.trim()).filter((t: string) => t.length > 0);
          if (allText.length > 1) companyName = allText[1];
        }

        // URL Extraction
        let url = $el.attr('href') || $el.find('a').first().attr('href') || '';
        
        // Location Extraction
        let location = '';
        if (selector.includes('job-card')) {
           location = $el.find('div > div:nth-child(2) div > div').first().text().trim();
        }
        if (!location) {
          location = $el.find('.location, .job-location, [class*="location"], .base-search-card__metadata').first().text().trim();
        }

        const department = $el.find('.department, .team, [class*="department"]').first().text().trim();
        
        // Description snippet (New)
        const description = $el.find('.description, .snippet, .job-search-card__snippet, [class*="description"]').first().text().trim();

        if (title && title.length > 3 && title.length < 200) {
          // Resolve relative URLs
          if (url && !url.startsWith('http')) {
            const baseUrl = new URL(careerUrl).origin;
            url = new URL(url, baseUrl).toString();
          }

          jobs.push({ 
            title, 
            url: url || careerUrl, 
            location, 
            department, 
            companyName,
            description: description || `Extracted from ${careerUrl}`
          });
        }
      });

      if (jobs.length > 0) break; // Use the first selector that works
    }

    // Deduplicate by URL
    const seen = new Set<string>();
    return jobs.filter(j => {
      if (seen.has(j.url)) return false;
      seen.add(j.url);
      return true;
    });
  }

  /**
   * Enrich a company profile with publicly available data.
   */
  async enrichCompany(companyId: string): Promise<void> {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company) return;

    let stockTicker = company.stockTicker;
    let stockPrice = company.stockPrice;
    let stockChange30d = company.stockChange30d;
    let stabilityScoreBase = 50; // Default

    // Try to guess ticker if missing and it's a big company
    if (!stockTicker && company.size !== 'startup') {
      try {
        const searchResult: any = await (yahooFinance as any).search(company.name);
        if (searchResult.quotes.length > 0 && searchResult.quotes[0].isYahooFinance) {
          stockTicker = searchResult.quotes[0].symbol;
        }
      } catch (err) {
        this.logger.debug(`Yahoo finance search failed for ${company.name}`);
      }
    }

    if (stockTicker) {
      try {
        const quote: any = await (yahooFinance as any).quote(stockTicker);
        stockPrice = quote.regularMarketPrice || null;
        const previousClose = quote.regularMarketPreviousClose || stockPrice;
        
        if (stockPrice && previousClose) {
           stockChange30d = ((stockPrice - previousClose) / previousClose) * 100; // Actually 1d change, but proxy for 30d for MVP
        }

        // Adjust stability based on market cap (larger = more stable)
        if (quote.marketCap && quote.marketCap > 10_000_000_000) {
          stabilityScoreBase += 30; // Large cap
        } else if (quote.marketCap && quote.marketCap > 1_000_000_000) {
          stabilityScoreBase += 15; // Mid cap
        }
      } catch (err) {
        this.logger.debug(`Failed to get quote for ${stockTicker}`);
      }
    }

    // Extract company intel from public info
    const intel = await this.llm.generateJSON<{
      industry: string;
      size: string;
      employeeCount: number;
      foundedYear: number;
      hiringTrend: string;
      stabilityScoreBoost: number;
    }>(
      'company_intel',
      `You are a company intelligence analyst. Based on the company name and any known data, provide your best estimates for the requested fields. Provide a stabilityScoreBoost between -20 and +20 based on public perception of the company.
Return JSON: { "industry": string, "size": "startup|mid|large|enterprise", "employeeCount": number, "foundedYear": number, "hiringTrend": "growing|stable|shrinking", "stabilityScoreBoost": number }`,
      `Company: ${company.name}\nDomain: ${company.domain || 'unknown'}\nExisting data: ${JSON.stringify({ industry: company.industry, size: company.size })}`,
      {
        type: 'object',
        properties: {
          industry: { type: 'string' },
          size: { type: 'string', enum: ['startup', 'mid', 'large', 'enterprise'] },
          employeeCount: { type: 'number' },
          foundedYear: { type: 'number' },
          hiringTrend: { type: 'string', enum: ['growing', 'stable', 'shrinking'] },
          stabilityScoreBoost: { type: 'number' },
        },
        required: ['industry', 'size', 'employeeCount', 'foundedYear', 'hiringTrend', 'stabilityScoreBoost'],
      },
    );

    const finalStabilityScore = Math.min(100, Math.max(0, stabilityScoreBase + (intel?.stabilityScoreBoost || 0)));

    await this.prisma.company.update({
      where: { id: companyId },
      data: {
        industry: intel?.industry || company.industry,
        size: intel?.size || company.size,
        employeeCount: intel?.employeeCount || company.employeeCount,
        foundedYear: intel?.foundedYear || company.foundedYear,
        hiringTrend: intel?.hiringTrend || company.hiringTrend,
        stabilityScore: finalStabilityScore,
        stockTicker,
        stockPrice,
        stockChange30d,
        lastScrapedAt: new Date(),
      },
    });

    this.logger.log(`Enriched: ${company.name} (stability: ${finalStabilityScore}, ticker: ${stockTicker})`);
  }

  // =========================================================================
  // UNIVERSAL AI-POWERED SCRAPING ENGINE
  // =========================================================================

  /**
   * Scrape any URL using stealth browser + AI-powered extraction + pagination.
   * This is the universal entry point for scraping jobs from ANY career site.
   */
  async scrapeUrlWithBrowser(careerUrl: string, maxPages = 5): Promise<ScrapedJob[]> {
    this.logger.log(`[Universal Scraper] Starting: ${careerUrl} (max ${maxPages} pages)`);
    const allJobs: ScrapedJob[] = [];
    const seenUrls = new Set<string>();
    
    const page = await this.browser.getPage('system_scraper', this.detectPlatform(careerUrl));
    
    try {
      await page.goto(careerUrl, { waitUntil: 'networkidle', timeout: 60000 });
      
      // Auto-wait: let dynamic content load
      await new Promise(r => setTimeout(r, 3000));
      
      // Scroll down to trigger lazy-loaded content
      await page.evaluate(() => {
        window.scrollBy(0, document.body.scrollHeight / 2);
      });
      await new Promise(r => setTimeout(r, 1500));
      
      for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
        this.logger.log(`[Universal Scraper] Processing page ${pageNum}...`);
        
        const html = await page.content();
        const $ = cheerio.load(html);
        
        // Tier 1: Try fast pattern matching
        let pageJobs = this.extractJobs($, careerUrl);
        
        // Tier 2: If pattern matching found nothing, use Gemini AI
        if (pageJobs.length === 0) {
          this.logger.log(`[Universal Scraper] Pattern matching found 0 jobs on page ${pageNum}. Falling back to AI extraction...`);
          pageJobs = await this.extractJobsWithAI(html, careerUrl);
        }
        
        // Deduplicate against already-seen URLs
        let newCount = 0;
        for (const job of pageJobs) {
          const key = job.url || job.title;
          if (!seenUrls.has(key)) {
            seenUrls.add(key);
            allJobs.push(job);
            newCount++;
          }
        }
        
        this.logger.log(`[Universal Scraper] Page ${pageNum}: found ${pageJobs.length} jobs (${newCount} new, ${allJobs.length} total)`);
        
        // Stop if no jobs were found on this page
        if (pageJobs.length === 0) {
          this.logger.log(`[Universal Scraper] No jobs found on page ${pageNum}. Stopping pagination.`);
          break;
        }
        
        // Try to navigate to next page
        if (pageNum < maxPages) {
          const hasNext = await this.findAndClickNextPage(page);
          if (!hasNext) {
            this.logger.log(`[Universal Scraper] No next page detected. Stopping pagination.`);
            break;
          }
          // Wait for new content to load
          await page.waitForLoadState('networkidle').catch(() => {});
          await new Promise(r => setTimeout(r, 2000));
        }
      }
    } finally {
      await page.close();
    }
    
    this.logger.log(`[Universal Scraper] Complete: ${allJobs.length} total jobs from ${careerUrl}`);
    return allJobs;
  }

  /**
   * AI-powered job extraction.
   * Sends cleaned page content to the LLM and asks it to identify job listings.
   */
  private async extractJobsWithAI(html: string, careerUrl: string): Promise<ScrapedJob[]> {
    try {
      const $ = cheerio.load(html);
      
      // Extract a cleaned text snapshot (remove scripts, styles, etc.)
      $('script, style, noscript, svg, img, link, meta').remove();
      const bodyText = $('body').text()
        .replace(/\s+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .substring(0, 8000); // Keep under token limits
      
      // Also extract all links for URL resolution
      const links: { text: string; href: string }[] = [];
      $('a[href]').each((_: any, el: any) => {
        const text = $(el).text().trim();
        const href = $(el).attr('href') || '';
        if (text && href) {
          links.push({ text: text.substring(0, 100), href });
        }
      });
      
      const base = new URL(careerUrl).origin;
      
      const result = await this.llm.generateJSON<{
        jobs: Array<{
          title: string;
          url: string;
          location: string;
          department: string;
          company: string;
          description: string;
          salary?: string;
          jobType?: string;
          postedAt?: string;
          requirements?: string[];
        }>;
      }>(
        'job_extract',
        `You are a job listing extraction engine. Analyze this career page content and extract all job listings you can find.
For each job, extract:
- title: the job title/position name
- url: the URL to the job posting (resolve relative URLs using base: ${base})
- location: where the job is located (or "Remote" or "Not specified")
- department: the department/team (or "Not specified")
- company: the company name (or "Not specified")
- description: comprehensive job description summary
- salary: salary or compensation range if mentioned
- jobType: employment type (Full-time, Part-time, Contract, etc.)
- postedAt: when it was posted (e.g. "2 days ago")
- requirements: array of key requirements/qualifications

Return strict JSON: { "jobs": [{ "title": string, "url": string, "location": string, "department": string, "company": string, "description": string, "salary": string, "jobType": string, "postedAt": string, "requirements": string[] }] }
If no jobs are found, return { "jobs": [] }.
Do NOT invent jobs. Only extract what is clearly present in the content.`,
        `Page URL: ${careerUrl}\n\nPage Content:\n${bodyText}\n\nPage Links (first 50):\n${JSON.stringify(links.slice(0, 50))}`,
        {
          type: 'object',
          properties: {
            jobs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  url: { type: 'string' },
                  location: { type: 'string' },
                  department: { type: 'string' },
                  company: { type: 'string' },
                  description: { type: 'string' },
                  salary: { type: 'string' },
                  jobType: { type: 'string' },
                  postedAt: { type: 'string' },
                  requirements: { type: 'array', items: { type: 'string' } },
                },
                required: ['title', 'url', 'location', 'department', 'company', 'description'],
              },
            },
          },
          required: ['jobs'],
        },
      );
      
      if (!result?.jobs?.length) {
        this.logger.log('[AI Extractor] No jobs found by AI analysis.');
        return [];
      }
      
      this.logger.log(`[AI Extractor] LLM found ${result.jobs.length} jobs.`);
      
      return result.jobs.map(j => ({
        title: j.title,
        url: j.url?.startsWith('http') ? j.url : new URL(j.url || '/', base).toString(),
        location: j.location || '',
        department: j.department || '',
        companyName: j.company || '',
        description: j.description || `AI-extracted from ${careerUrl}`,
        salary: j.salary,
        jobType: j.jobType,
        postedAt: j.postedAt,
        requirements: j.requirements || [],
      }));
    } catch (err: any) {
      this.logger.error(`[AI Extractor] Failed: ${err.message}`);
      return [];
    }
  }

  /**
   * Detect and click the "Next Page", "Load More", or pagination controls.
   * Uses a combination of common selectors and Gemini AI fallback.
   */
  private async findAndClickNextPage(page: any): Promise<boolean> {
    // Common pagination selectors (ordered by specificity)
    const nextSelectors = [
      // Explicit "Next" buttons
      'a[aria-label="Next"]',
      'button[aria-label="Next"]',
      'a[aria-label="next"]',
      '[data-testid="pagination-next"]',
      'a[aria-label="Go to next page"]',
      'a.next', 'button.next',
      '.pagination a.next', '.pagination .next',
      'li.next a', 'li.next button',
      // Load More buttons
      'button:has-text("Load More")',
      'button:has-text("Show More")',
      'button:has-text("View More")',
      'a:has-text("Load More")',
      // Icon-based next buttons
      '.pagination a:last-child',
      'nav[aria-label="pagination"] a:last-child',
      // Generic numbered pagination — click next number
    ];
    
    for (const selector of nextSelectors) {
      try {
        let found = false;
        
        if (selector.includes(':has-text(')) {
          // Text-based search
          const match = selector.match(/:has-text\("([^"]+)"\)/);
          if (match) {
            const tag = selector.split(':')[0] || '*';
            const text = match[1];
            found = await page.evaluate((info: { tag: string; text: string }) => {
              const elements = Array.from(document.querySelectorAll(info.tag));
              const el = elements.find((e: any) => e.textContent?.trim().toLowerCase().includes(info.text.toLowerCase())) as HTMLElement;
              if (el && el.getBoundingClientRect().width > 0) {
                el.click();
                return true;
              }
              return false;
            }, { tag, text });
          }
        } else {
          const el = await page.$(selector);
          if (el) {
            const isVisible = await el.isVisible();
            if (isVisible) {
              await el.click();
              found = true;
            }
          }
        }
        
        if (found) {
          this.logger.log(`[Pagination] Clicked: ${selector}`);
          return true;
        }
      } catch {
        // Selector didn't work, try next
      }
    }
    
    // AI Fallback: Ask the LLM to find the pagination element
    try {
      const buttons = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('a, button'));
        return els
          .filter((e: any) => e.getBoundingClientRect().width > 0)
          .map((e: any, i: number) => ({
            index: i,
            tag: e.tagName.toLowerCase(),
            text: e.textContent?.trim().substring(0, 50) || '',
            href: e.getAttribute('href') || '',
            ariaLabel: e.getAttribute('aria-label') || '',
            classes: e.className?.substring(0, 80) || '',
          }))
          .filter((b: any) => {
            const t = (b.text + ' ' + b.ariaLabel + ' ' + b.classes + ' ' + b.href).toLowerCase();
            return t.includes('next') || t.includes('more') || t.includes('page') || /^\d+$/.test(b.text.trim());
          });
      });
      
      if (buttons.length === 0) return false;
      
      const result = await this.llm.generateJSON<{ clickIndex: number | null }>(
        'pagination',
        `You are analyzing pagination buttons on a career page. Which button navigates to the NEXT page of job listings?
Return JSON: { "clickIndex": <index of the button to click, or null if none> }
Only return a valid index if you are confident it's a "Next page" or "Load more" control. Never click "Previous" or page 1 if we're already on page 1.`,
        `Buttons found:\n${JSON.stringify(buttons)}`,
        {
          type: 'object',
          properties: { clickIndex: { type: ['integer', 'null'] } },
          required: ['clickIndex'],
        },
      );
      
      if (result?.clickIndex !== null && result?.clickIndex !== undefined && result.clickIndex >= 0) {
        const targetBtn = buttons[result.clickIndex];
        this.logger.log(`[Pagination] AI identified next button: "${targetBtn?.text}" (index ${result.clickIndex})`);
        
        await page.evaluate((idx: number) => {
          const els = Array.from(document.querySelectorAll('a, button'));
          const visible = els.filter((e: any) => e.getBoundingClientRect().width > 0);
          const candidates = visible.filter((e: any) => {
            const t = (e.textContent + ' ' + e.getAttribute('aria-label') + ' ' + e.className + ' ' + e.getAttribute('href')).toLowerCase();
            return t.includes('next') || t.includes('more') || t.includes('page') || /^\d+$/.test(e.textContent?.trim() || '');
          });
          if (candidates[idx]) (candidates[idx] as HTMLElement).click();
        }, result.clickIndex);
        
        return true;
      }
    } catch (err: any) {
      this.logger.debug(`[Pagination] AI fallback failed: ${err.message}`);
    }
    
    return false;
  }

  /**
   * Universal endpoint: Scrape jobs from ANY URL (no monitor needed).
   * Creates the company and job listings only (listings are shared; no applications are created).
   */
  async scrapeAnyUrl(userId: string, url: string, keywords?: string[], maxPages = 5): Promise<{ jobs: ScrapedJob[]; created: number }> {
    const careerUrl = this.ensureProtocol(url);
    this.logger.log(`[Scrape Any URL] User: ${userId}, URL: ${careerUrl}`);
    
    const rawJobs = await this.scrapeUrlWithBrowser(careerUrl, maxPages);
    
    // Filter by keywords if provided
    const filteredJobs = keywords?.length
      ? rawJobs.filter(job => {
          const text = `${job.title} ${job.department} ${job.location}`.toLowerCase();
          return keywords.some(kw => text.includes(kw.toLowerCase()));
        })
      : rawJobs;
    
    this.logger.log(`[Scrape Any URL] ${rawJobs.length} total, ${filteredJobs.length} matched keywords`);
    
    // Create company if needed
    const domain = new URL(careerUrl).hostname.replace('www.', '');
    let company = await this.prisma.company.findFirst({ where: { domain } });
    if (!company) {
      const companyName = filteredJobs[0]?.companyName || domain.split('.')[0].replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      company = await this.prisma.company.create({
        data: { name: companyName, domain, careerPageUrl: careerUrl },
      });
      this.logger.log(`[Scrape Any URL] Created company: ${company.name}`);
    }
    
    // Persist jobs
    let created = 0;
    for (const job of filteredJobs) {
      try {
        const listing = await this.prisma.jobListing.upsert({
          where: { url: job.url },
          update: { isActive: true },
          create: {
            companyId: company.id,
            title: job.title,
            url: job.url,
            platform: this.detectPlatform(job.url),
            location: job.location || null,
            description: job.description || `Discovered from ${careerUrl}`,
          },
        });
        
        await this.searchService.indexJob({ ...listing, company });
        created++;
      } catch (err: any) {
        this.logger.warn(`[Scrape Any URL] Failed to persist job "${job.title}": ${err.message}`);
      }
    }
    
    // Notify user via telegram
    if (filteredJobs.length > 0) {
      const jobList = filteredJobs.slice(0, 5).map(j => `• ${j.title} — ${j.location || 'N/A'}`).join('\n');
      await this.telegram.sendAlert(
        userId,
        `🔍 *Scrape Complete: ${domain}*\n\n${filteredJobs.length} jobs found, ${created} new added.\n\n${jobList}${filteredJobs.length > 5 ? `\n\n_...and ${filteredJobs.length - 5} more_` : ''}`,
      ).catch(() => {});
    }
    
    return { jobs: filteredJobs, created };
  }

  private ensureProtocol(url: string): string {
    if (!url) return url;
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return `https://${url}`;
  }

  private detectPlatform(url: string): string {
    const u = url.toLowerCase();
    if (u.includes('greenhouse.io')) return 'greenhouse';
    if (u.includes('lever.co')) return 'lever';
    if (u.includes('workday.com') || u.includes('myworkdayjobs.com')) return 'workday';
    if (u.includes('ashbyhq.com')) return 'ashby';
    if (u.includes('smartrecruiters.com')) return 'smartrecruiters';
    if (u.includes('apply.workable.com')) return 'workable';
    if (u.includes('linkedin.com')) return 'linkedin';
    return 'direct';
  }
}
