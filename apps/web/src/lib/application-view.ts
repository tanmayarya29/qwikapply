/**
 * Pure view logic for the Applications and Jobs pages: search, sort, which actions to offer,
 * the submitted-answers audit and plain-text rendering of job descriptions. No React, no network.
 */
import type { Application } from './api';

type Searchable = { job: { title: string; company: { name: string } } };

export type SortKey = 'newest' | 'oldest' | 'company';
export const SORTS: { id: SortKey; label: string }[] = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'company', label: 'Company A to Z' },
];

/** Case-insensitive match on company or role; every word must appear somewhere in "company role". */
export function searchApplications<T extends Searchable>(items: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter((a) => {
    const hay = `${a.job.company.name} ${a.job.title}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function sortApplications<T extends Searchable & { createdAt: string | Date }>(items: T[], sort: SortKey): T[] {
  const time = (a: T) => new Date(a.createdAt).getTime();
  const copy = [...items];
  if (sort === 'company') {
    return copy.sort((a, b) => a.job.company.name.localeCompare(b.job.company.name, undefined, { sensitivity: 'base' }) || time(b) - time(a));
  }
  return copy.sort((a, b) => (sort === 'newest' ? time(b) - time(a) : time(a) - time(b)));
}

/** Failure reasons where trying again cannot help (the job is gone, or the user turned it down). */
const TERMINAL_FAILURE = /closed|no longer|not found|404|expired|removed|unavailable|rejected_by_user|skipped/i;

type ActionFields = Pick<Application, 'status' | 'lastError' | 'submitAttemptedAt' | 'openInboxItems'>;

/** Submit was pressed and the site neither confirmed nor refused it. The API counts these the same way (isUnconfirmed). */
export const maybeSent = (app: { status: string; lastError?: string | null; submitAttemptedAt?: string | null }): boolean =>
  app.status === 'needs_input' && !!app.submitAttemptedAt && app.lastError !== 'submit_rejected';

/** "Retry" is only for failed runs that never clicked the final submit and failed for a reason that can change. */
export function canRetry(app: ActionFields): boolean {
  return app.status === 'failed' && !app.submitAttemptedAt && !TERMINAL_FAILURE.test(app.lastError ?? '');
}

/** "Resume" is for items waiting on answers that have all been given, never after a submit attempt or where the user has to send the form. */
export function canResume(app: ActionFields): boolean {
  return app.status === 'needs_input' && app.lastError !== 'requires_extension' && !app.submitAttemptedAt && (app.openInboxItems ?? 0) === 0;
}

/** Runs in progress cannot be removed (the API refuses too). */
export function canRemove(app: Pick<Application, 'status'>): boolean {
  return app.status !== 'queued' && app.status !== 'applying';
}

export type DoneBy = 'agreed' | 'signed' | 'written';
export interface SubmittedAnswer { label: string; value: string; by?: DoneBy; text?: string }

const doneBy = (v: unknown): DoneBy | undefined => (v === 'agreed' || v === 'signed' || v === 'written' ? v : undefined);

/** The question -> answer list recorded when the application went out (newest SUBMITTED entry that has one). */
export function submittedAnswers(app: Pick<Application, 'timeline'>): SubmittedAnswer[] {
  for (const e of app.timeline ?? []) {
    if ((e.status || '').toUpperCase() !== 'SUBMITTED') continue;
    const raw = (e.metadata as { submittedAnswers?: unknown } | null)?.submittedAnswers;
    if (!Array.isArray(raw)) continue;
    const rows = raw
      .map((r) => r as { label?: unknown; value?: unknown; by?: unknown; text?: unknown })
      .filter((r) => typeof r.label === 'string' && r.label && r.value != null)
      .map((r) => ({ label: r.label as string, value: String(r.value), ...(doneBy(r.by) ? { by: doneBy(r.by) } : {}), ...(typeof r.text === 'string' && r.text ? { text: r.text } : {}) }));
    if (rows.length) return rows;
  }
  return [];
}

export type DescriptionBlock = { kind: 'p'; text: string } | { kind: 'ul'; items: string[] };

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

/**
 * Turns a job description (plain text, markdown-ish, or scraped HTML) into paragraphs and bullet lists.
 * Tags are stripped, never rendered: the result is only ever shown as React text.
 */
export function descriptionBlocks(raw: string | null | undefined): DescriptionBlock[] {
  const text = (raw ?? '')
    .replace(/<\s*br\s*\/?>|<\/\s*(p|div|h\d|ul|ol)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\r\n?/g, '\n');
  const blocks: DescriptionBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join('\n') });
    para = [];
  };
  for (const line of text.split('\n')) {
    const t = line.trim();
    const bullet = /^(?:[-*•●·]|\d+[.)])\s+(.*)$/.exec(t);
    if (!t) {
      flush();
    } else if (bullet && bullet[1]) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'ul') last.items.push(bullet[1]);
      else blocks.push({ kind: 'ul', items: [bullet[1]] });
    } else {
      para.push(t.replace(/^#{1,6}\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1'));
    }
  }
  flush();
  return blocks;
}

const PLATFORM_NAMES: Record<string, string> = {
  greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workday: 'Workday', linkedin: 'LinkedIn',
  instahyre: 'Instahyre', naukri: 'Naukri', foundit: 'Foundit',
  smartrecruiters: 'SmartRecruiters', workable: 'Workable', icims: 'iCIMS', indeed: 'Indeed',
  himalayas: 'Himalayas', jobicy: 'Jobicy', remoteok: 'Remote OK', platsbanken: 'Platsbanken (Sweden)',
  remotive: 'Remotive', weworkremotely: 'We Work Remotely', arbeitnow: 'Arbeitnow',
  recruitee: 'Recruitee', personio: 'Personio',
  usajobs: 'USAJOBS', adzuna: 'Adzuna', themuse: 'The Muse',
  linkedin_post: 'LinkedIn post', job_alert: 'Job alert email',
};

/** One value for every company's own site, so they share one filter. */
export function normPlatform(platform: string | null | undefined): string {
  const p = (platform ?? '').trim().toLowerCase();
  return !p || ['generic', 'direct', 'custom'].includes(p) ? 'generic' : p;
}

/** Job feeds where people apply on the feed's own page. */
export const appliesAtSource = (platform: string | null | undefined) => [
  'himalayas', 'jobicy', 'remoteok', 'platsbanken',
  'remotive', 'weworkremotely', 'arbeitnow', 'recruitee', 'personio',
  'usajobs', 'adzuna', 'themuse',
  'linkedin_post', 'job_alert',
].includes(platform ?? '');

/** Friendly ATS name, e.g. "greenhouse" -> "Greenhouse". Unknown values are title-cased. */
export function platformLabel(platform: string | null | undefined): string {
  const p = normPlatform(platform);
  if (p === 'generic') return 'Company site';
  return PLATFORM_NAMES[p] ?? p.charAt(0).toUpperCase() + p.slice(1);
}

/** "Applying now: Company, step" for the header pill. */
export function applyingNowText(company: string, step: string | undefined): string {
  return step ? `Applying now: ${company} — ${step}` : `Applying now: ${company}`;
}

/** Some feeds list most of the world as the location (up to 2,500 characters): keep the first few places. */
export function shortLocation(location: string, max = 60): string {
  if (location.length <= max) return location;
  const places = location.split(/\s*[,;|]\s*/).filter(Boolean);
  const kept: string[] = [];
  for (const p of places) {
    if (kept.length && [...kept, p].join(', ').length > max) break;
    kept.push(p);
  }
  const text = kept.join(', ');
  const first = text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
  const rest = places.length - kept.length;
  return rest ? `${first} and ${rest} more` : first;
}
