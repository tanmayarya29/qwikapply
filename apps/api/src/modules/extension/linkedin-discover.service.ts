import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { WORLDWIDE, reach } from '../../common/remote-reach';
import { evaluateCandidate } from '../autopilot/autopilot-policy';
import { resolveControls } from '../autopilot/automation-controls';
import { AutopilotService } from '../autopilot/autopilot.service';
import { canonicalJobUrl } from '../job-leads/alert-email';
import { JobLeadsService } from '../job-leads/job-leads.service';
import { JobSitesService } from '../job-sites/job-sites.service';
import { homeOf } from '../jobs/only-sponsored';
import { STARTED_OR_SENT, placeKey } from '../jobs/same-job';
import { parseJsonArray } from '../matching/matching.logic';
import { rulesProfileOf } from '../matching/rules-profile';
import { roleFit, scoreByRules } from '../matching/rules-match';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeQuestion } from '../profile/answer-resolver';
import type { LinkedInJobDto } from './dto/extension.dto';
import type { LinkedInDiscoverDto, LinkedInJobFactsDto } from './dto/extension-response.dto';
import { EasyApplyService } from './easy-apply.service';
import { LinkedInCompanyApplyService } from './linkedin-company-apply.service';

const DAY_MS = 86_400_000;
const MAX_ROLES = 3;

/** LinkedIn's own job search for the last day, Easy Apply only, newest first. The user opens it; we never read it. */
export function linkedInSearchUrl(roles: string[], places: string[]): string {
  const wanted = roles.map((r) => r.trim().replace(/"/g, '')).filter(Boolean).slice(0, MAX_ROLES);
  const place = places.map((p) => p.trim()).find(Boolean);
  const remote = !!place && /^remote\b/i.test(place); // a way of working to LinkedIn, not a place
  const params = new URLSearchParams({
    ...(wanted.length ? { keywords: wanted.length === 1 ? wanted[0] : wanted.map((r) => `"${r}"`).join(' OR ') } : {}),
    ...(remote ? { f_WT: '2' } : place ? { location: place } : {}),
    f_TPR: 'r86400',
    f_AL: 'true',
    sortBy: 'DD',
  });
  return `https://www.linkedin.com/jobs/search/?${params}`;
}

const key = (s?: string | null) => normalizeQuestion(s ?? '');

/**
 * "Discover and apply" for LinkedIn. It puts the jobs from the user's own alert emails in order and builds a search
 * link. The user opens each job in their own browser; nothing here contacts LinkedIn.
 */
@Injectable()
export class LinkedInDiscoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly autopilot: AutopilotService,
    private readonly easyApply: EasyApplyService,
    private readonly leads: JobLeadsService,
    private readonly config: ConfigService,
    private readonly sites: JobSitesService,
    private readonly companyApply: LinkedInCompanyApplyService,
  ) {}

  async discover(userId: string, now = new Date()): Promise<LinkedInDiscoverDto> {
    const [status, settings, prefs, leads, applications, profile, home] = await Promise.all([
      this.easyApply.status(userId, now),
      this.autopilot.get(userId),
      this.prisma.jobPreference.findUnique({ where: { userId }, select: { keywords: true, locations: true, abroadIfSponsored: true } }),
      this.leads.list(userId, 'linkedin'),
      this.prisma.application.findMany({
        where: { userId, ...STARTED_OR_SENT },
        select: { appliedAt: true, job: { select: { url: true, title: true, location: true, company: { select: { name: true } } } } },
      }),
      rulesProfileOf(this.prisma, userId, now),
      homeOf(this.prisma, userId),
    ]);
    const sponsors = await this.sponsorsOf(leads.flatMap((l) => l.company ?? []));
    const onlyFitting = resolveControls(settings).linkedinOnlyMatching;
    const since = now.getTime() - settings.companyCooldownDays * DAY_MS;

    const appliedUrls = new Set(applications.map((a) => a.job.url));
    const roleKey = (j: { title: string; location?: string | null }, company?: string | null) => [key(company), key(j.title), placeKey(j.location)].join('|');
    const seen = new Set(applications.map((a) => roleKey(a.job, a.job.company.name)));
    const recent = new Set(applications.filter((a) => a.appliedAt && a.appliedAt.getTime() > since).map((a) => key(a.job.company.name)));

    let withoutVisa = 0;
    const jobs = leads.flatMap((lead) => {
      if (appliedUrls.has(lead.url)) return [];
      const same = roleKey(lead, lead.company);
      if (lead.company && seen.has(same)) return [];
      if (onlyFitting && !this.fits(settings, lead, recent, now)) return [];
      const visa = this.visaFor(reach(lead), home, sponsors.get(key(lead.company)) ?? []);
      if (prefs?.abroadIfSponsored && visa === 'unknown') {
        withoutVisa++;
        return [];
      }
      seen.add(same);
      return [{ ...lead, visa, matchesRole: !!profile && roleFit(lead.title, profile.roles) === 1, score: profile ? (scoreByRules({ title: lead.title, description: '' }, profile)?.score ?? 0) : 0 }];
    });
    jobs.sort((a, b) => b.score - a.score || b.emailedAt.getTime() - a.emailedAt.getTime());

    const postings = await this.sites.companyPostings(jobs);

    const web = String(this.config.get('WEB_URL', 'http://localhost:3000')).split(',')[0].trim().replace(/\/$/, '');
    const { rules: _rules, ...easyApply } = status;
    return {
      searchUrl: linkedInSearchUrl(profile?.roles ?? [], prefs ? parseJsonArray(prefs.locations) : []),
      setupUrl: `${web}/linkedin?tab=easy-apply&turn-on=1`,
      easyApply,
      jobs: jobs.map(({ score: _score, ...job }) => {
        const p = postings.get(job.id);
        return { ...job, companyPosting: p ? { title: p.title, location: p.location, url: p.url } : null };
      }),
      withoutVisa,
    };
  }

  /**
   * What the extension needs to judge the job the user has open. The description stays in the browser: the user's
   * skills go to their own extension instead, which does the comparing.
   */
  async jobFacts(userId: string, dto: LinkedInJobDto, now = new Date()): Promise<LinkedInJobFactsDto> {
    const url = canonicalJobUrl(dto.url)?.url;
    const settings = await this.autopilot.get(userId);
    const cooldown = resolveControls(settings).linkedinOnlyMatching ? settings.companyCooldownDays : 0;
    const [profile, home, lead, sponsors, recent] = await Promise.all([
      rulesProfileOf(this.prisma, userId, now),
      homeOf(this.prisma, userId),
      url ? this.prisma.jobLead.findFirst({ where: { userId, url }, select: { title: true, location: true } }) : null,
      this.sponsorsOf(dto.company ? [dto.company] : []),
      cooldown > 0
        ? this.prisma.application.findMany({
            where: { userId, appliedAt: { gt: new Date(now.getTime() - cooldown * DAY_MS) } },
            select: { job: { select: { company: { select: { name: true } } } } },
          })
        : [],
    ]);
    return {
      profile: profile && { skills: [...profile.skills], roles: profile.roles, years: profile.years },
      home,
      countries: lead ? reach(lead) : [],
      sponsorCountries: sponsors.get(key(dto.company)) ?? [],
      canApply: this.companyApply.canApply(dto.applyUrl),
      recentCompanies: [...new Set(recent.map((a) => a.job.company.name))],
    };
  }

  /** Countries whose official sponsor list names the company, by company name as we compare it. */
  private async sponsorsOf(names: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!names.length) return out;
    const rows = await this.prisma.company.findMany({
      where: { OR: [...new Set(names)].map((name) => ({ name: { equals: name, mode: 'insensitive' as const } })) },
      select: { name: true, sponsorCountries: true },
    });
    for (const r of rows) out.set(key(r.name), [...new Set([...(out.get(key(r.name)) ?? []), ...r.sponsorCountries])]);
    return out;
  }

  /** unknown: abroad, and no sponsor list names the employer. The post itself may still offer a visa. */
  private visaFor(countries: string[], home: string[], sponsors: string[]): 'not_needed' | 'may_sponsor' | 'unknown' | null {
    if (!home.length || !countries.length) return null;
    if (countries.some((c) => c === WORLDWIDE || home.includes(c))) return 'not_needed';
    return countries.some((c) => sponsors.includes(c)) ? 'may_sponsor' : 'unknown';
  }

  /** The company and title rules that would refuse the form anyway (see EasyApplyService.start). */
  private fits(settings: Awaited<ReturnType<AutopilotService['get']>>, lead: { title: string; company: string | null }, recent: Set<string>, now: Date): boolean {
    if (settings.companyCooldownDays > 0 && lead.company && recent.has(key(lead.company))) return false;
    const verdict = evaluateCandidate(
      { ...settings, paused: false, minMatchScore: 0, includeKeywords: [], ...(lead.company ? {} : { includeCompanies: [] }) },
      { matchScore: 100, matchSource: 'user', companyName: lead.company ?? '', title: lead.title, description: '', platform: 'linkedin' },
      { appliedToday: 0, appliedTodayByPlatform: {} },
      now,
    );
    return verdict.decision !== 'skip';
  }
}
