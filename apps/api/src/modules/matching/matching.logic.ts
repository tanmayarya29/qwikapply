/**
 * Pure helpers for matching: candidate filtering, text building, vector literals, rerank validation.
 * No I/O so everything here is unit-testable.
 */

import { checkEligibility } from '../../common/eligibility';
import { WORLDWIDE, isRemote } from '../../common/remote-reach';
import { isHome } from '../jobs/place-rank';
import { countriesIn, namesCountryOrRegion } from './places';

export interface CandidateJob {
  id: string;
  companyId: string;
  title: string;
  location: string | null;
  description: string;
  postedAt: Date | null;
  company: { name: string; sponsorCountries?: string[] };
  /** These come from discovery (whoCanApply); absent on jobs saved another way. */
  sponsorship?: string | null;
  remote?: boolean;
  countries?: string[];
}

export interface FollowedCompany {
  companyId: string;
  /** Title keywords from the user's CareerMonitor; empty = no filter. */
  keywords: string[];
}

export interface HardPreferences {
  excludeCompanies: string[];
  remoteOnly: boolean;
  locations: string[];
  /** Accept jobs in other countries when a visa is offered or likely, and only then. */
  abroadIfSponsored?: boolean;
  /** The user's own country, from their profile. Empty: "abroad" is unknown, so no job is dropped for lack of a visa. */
  home?: string[];
  /** Jobs whose title or opening description mention any of these are dropped. */
  excludeKeywords?: string[];
  /** Jobs asking for more years than this never become applications (null/undefined = no limit). */
  maxYearsRequired?: number | null;
  /** Jobs that state a graduation year/batch outside this list never become applications. */
  graduationYears?: number[];
  /** Only posts at most this old. A post without a date can't be shown to be new, so it is left out. */
  maxPostAgeDays?: number | null;
}

export const MAX_POST_AGE_DAYS = 60;
/** How old a post may be for the user's "Posted within" setting; null = the usual limits above and below. */
export const windowDays = (postedWithin?: string | null): number | null => (postedWithin === 'day' ? 1 : postedWithin === 'week' ? 7 : null);
/** In the user's own country, where their chances are best, a post still open on the company's board counts for longer. */
export const MAX_HOME_POST_AGE_DAYS = 120;
// ~1500 chars keeps a 20-job batch well under free-tier per-minute token limits; the start of a
// posting (title, summary, core requirements) carries most of the matching signal.
export const JOB_EMBED_DESCRIPTION_CHARS = 1500;
export const RERANK_DESCRIPTION_CHARS = 1800;

/**
 * Tolerant reader for a Json column that should hold a string array. Accepts the native array, and
 * (legacy rows / hand-edited data) a JSON-array string or a comma-separated string.
 */
export function parseJsonArray(raw: unknown): string[] {
  if (raw == null || raw === '') return [];
  if (typeof raw === 'string') {
    try {
      return parseJsonArray(JSON.parse(raw));
    } catch {
      return raw.split(',').map((x) => x.trim()).filter(Boolean);
    }
  }
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : [];
}

/** Tolerant reader for a Json column that should hold an object; anything else yields null. */
export function asJsonObject(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === 'string') {
    try {
      return asJsonObject(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

const REMOTE_POST = /\b(?:remote|anywhere|(?:fully|globally) distributed|distributed (?:team|company|workforce)|work from home|wfh)\b/i;

export function looksRemote(job: Pick<CandidateJob, 'title' | 'location' | 'description'>): boolean {
  return isRemote(job) || REMOTE_POST.test(job.description.slice(0, 400));
}

/** Whole words only: "india" is not in "indianapolis". */
const hasWords = (text: string, words: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(text);

const ANYWHERE_RE = /^(?:remote|anywhere|worldwide|global|work from home|wfh)$/i;

/**
 * Does the job's location fit where the user wants to work? An unknown location passes. A remote job passes unless it
 * names countries and none is one the user chose: "Remote, Canada" is no use to someone looking in India.
 */
export function locationMatches(job: Pick<CandidateJob, 'title' | 'location' | 'description'>, preferred: string[]): boolean {
  const places = preferred.filter((p) => p.trim() && !ANYWHERE_RE.test(p.trim()));
  const loc = (job.location ?? '').trim().toLowerCase();
  if (!preferred.length || !loc) return true;

  const jobCountries = countriesIn(job.location ?? '');
  const wanted = new Set<string>();
  for (const pref of places) {
    const p = pref.trim().toLowerCase();
    if (hasWords(loc, p) || hasWords(p, loc)) return true;
    const tokens = p.split(/[,/;|-]+/).map((t) => t.trim()).filter((t) => t.length >= 3);
    if (tokens.some((t) => hasWords(loc, t))) return true;
    // A city on its own means that city, so only a named country or region widens to all of its cities.
    if (namesCountryOrRegion(p)) countriesIn(pref).forEach((c) => wanted.add(c));
  }
  if ([...jobCountries].some((c) => wanted.has(c))) return true;

  if (!isRemote(job)) return false;
  if (!places.length || !jobCountries.size) return true;
  const home = new Set(places.flatMap((p) => [...countriesIn(p)]));
  return [...jobCountries].some((c) => home.has(c));
}

/** A remote job that only takes people from countries the user did not choose, by its location or by the post. */
export function closedToUser(job: CandidateJob, preferred: string[]): boolean {
  const from = job.countries ?? [];
  const home = new Set(preferred.flatMap((p) => [...countriesIn(p)]));
  return !!job.remote && home.size > 0 && from.length > 0 && !from.includes(WORLDWIDE) && !from.some((c) => home.has(c));
}

/** The post offers a visa, or an official list for the job's country names the employer. Never when the post rules it out. */
export function visaPossible(job: CandidateJob): boolean {
  if (job.sponsorship === 'unlikely') return false;
  return job.sponsorship === 'offered' || !!job.countries?.some((c) => job.company.sponsorCountries?.includes(c));
}

function placeFits(job: CandidateJob, prefs: HardPreferences): boolean {
  if (prefs.abroadIfSponsored) {
    const { home = [] } = prefs;
    const abroad = home.length > 0 && !!job.countries?.length && !job.countries.some((c) => c === WORLDWIDE || home.includes(c));
    if (visaPossible(job)) return true;
    if (abroad) return false;
  }
  if (closedToUser(job, prefs.locations)) return false;
  return prefs.remoteOnly ? looksRemote(job) : locationMatches(job, prefs.locations);
}

export function titleMatchesKeywords(title: string, keywords: string[]): boolean {
  if (!keywords.length) return true;
  const t = title.toLowerCase();
  return keywords.some((k) => k.trim() && t.includes(k.trim().toLowerCase()));
}

export function excludedByKeyword(job: Pick<CandidateJob, 'title' | 'description'>, keywords: string[]): boolean {
  const hay = `${job.title}\n${job.description.slice(0, 600)}`.toLowerCase();
  return keywords.some((k) => k.trim() && hay.includes(k.trim().toLowerCase()));
}

export function filterCandidates(
  jobs: CandidateJob[],
  follows: FollowedCompany[],
  prefs: HardPreferences,
  now: Date = new Date(),
): CandidateJob[] {
  const kwByCompany = new Map(follows.map((f) => [f.companyId, f.keywords]));
  const excluded = prefs.excludeCompanies.map((c) => c.toLowerCase());
  const newest = prefs.maxPostAgeDays ?? null;
  const cutoff = (j: CandidateJob) => now.getTime() - (newest ?? (isHome(j, prefs.home ?? []) ? MAX_HOME_POST_AGE_DAYS : MAX_POST_AGE_DAYS)) * 24 * 3600 * 1000;
  return jobs.filter((j) => {
    const keywords = kwByCompany.get(j.companyId);
    if (!keywords) return false; // not followed
    if (!titleMatchesKeywords(j.title, keywords)) return false;
    const company = j.company.name.toLowerCase();
    if (excluded.some((e) => company === e || company.includes(e))) return false;
    if (excludedByKeyword(j, prefs.excludeKeywords ?? [])) return false;
    if (!placeFits(j, prefs)) return false;
    if (j.postedAt ? j.postedAt.getTime() < cutoff(j) : newest !== null) return false;
    if ((prefs.maxYearsRequired != null || prefs.graduationYears?.length) && !checkEligibility(j, prefs).eligible) return false;
    return true;
  });
}

export function jobEmbeddingText(job: { title: string; location: string | null; description: string }): string {
  return `${job.title}\n${job.location ?? ''}\n${(job.description ?? '').slice(0, JOB_EMBED_DESCRIPTION_CHARS)}`.trim();
}

/** pgvector text literal: `[v1,v2,...]`. Only ever passed as a bound parameter. */
export function vectorLiteral(v: number[]): string {
  if (!v.length || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
    throw new Error('Invalid embedding vector');
  }
  return `[${v.join(',')}]`;
}

/** Compact candidate text: summary + skills + recent experience titles/bullets. */
export function resumeEmbeddingText(content: any): string {
  if (!content || typeof content !== 'object') return '';
  const parts: string[] = [];
  if (typeof content.summary === 'string' && content.summary.trim()) parts.push(content.summary.trim());
  if (Array.isArray(content.skills)) {
    const skills = content.skills
      .map((s: any) => (typeof s === 'string' ? s : s?.name ?? ''))
      .filter(Boolean)
      .slice(0, 60);
    if (skills.length) parts.push(`Skills: ${skills.join(', ')}`);
  }
  if (Array.isArray(content.experience)) {
    for (const e of content.experience.slice(0, 4)) {
      const head = [e?.role ?? e?.title, e?.company].filter(Boolean).join(' at ');
      const bullets: string[] = Array.isArray(e?.bullets) ? e.bullets.filter((b: any) => typeof b === 'string').slice(0, 3) : [];
      if (head || bullets.length) parts.push([head, ...bullets.map((b) => `- ${b}`)].join('\n'));
    }
  }
  return parts.join('\n\n').slice(0, 5000);
}

export interface RerankItem {
  jobId: string;
  score: number;
  reason: string;
}

/**
 * Validates a model's rerank output against the batch: drops unknown/foreign/duplicate ids and
 * malformed entries, rounds + clamps score to 0..100, truncates reason to 140 chars.
 */
export function validateRerank(raw: unknown, batchIds: Set<string>): RerankItem[] {
  const list = Array.isArray(raw) ? raw : Array.isArray((raw as any)?.matches) ? (raw as any).matches : [];
  const seen = new Set<string>();
  const out: RerankItem[] = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const jobId = (it as any).jobId;
    const scoreRaw = Number((it as any).score);
    if (typeof jobId !== 'string' || !batchIds.has(jobId) || seen.has(jobId)) continue;
    if (!Number.isFinite(scoreRaw)) continue;
    const reason = typeof (it as any).reason === 'string' ? (it as any).reason.trim().slice(0, 140) : '';
    seen.add(jobId);
    out.push({ jobId, score: Math.max(0, Math.min(100, Math.round(scoreRaw))), reason });
  }
  return out;
}

export const RERANK_SCHEMA = {
  type: 'object',
  properties: {
    matches: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          jobId: { type: 'string' },
          score: { type: 'integer', description: 'Fit 0-100' },
          reason: { type: 'string', description: 'One concrete sentence, max 140 characters' },
        },
        required: ['jobId', 'score', 'reason'],
      },
    },
  },
  required: ['matches'],
} as const;

export const RERANK_SYSTEM = `You score how well a job candidate fits job postings.
Score the fit of the candidate's ACTUAL experience (from their resume) against each role's REAL requirements, 0-100.
- Penalize seniority mismatch (too junior or too senior) and location/remote mismatch with the candidate's preferences.
- Do not reward keyword stuffing or generic buzzwords; require demonstrated experience.
- 80+ = strong fit they should apply to; 60-79 = plausible; below 50 = poor fit.
- "reason" is ONE plain sentence (max 140 chars) the candidate will read, naming concrete overlaps and gaps, e.g. "Strong TypeScript/NestJS overlap; role is onsite in Berlin, you prefer remote".
Return one entry per job, using the exact jobId given. Never invent jobIds.`;

/** Similarity floor for the no-LLM fallback. */
export const FALLBACK_MIN_SIM = 0.75;
export const FALLBACK_REASON = 'Similarity match (AI review pending)';
