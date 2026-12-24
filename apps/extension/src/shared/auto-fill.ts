/** Filling a form by itself when the user opens one of the jobs waiting for them. Off until they turn it on. */
import type { Task } from './types';

export const AUTO_FILL_KEY = 'autoFill';

/** Where the forms behind company job pages are. The sites of the waiting jobs are added to these. */
const FORM_SITES = ['boards.greenhouse.io', 'job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com', 'apply.workable.com', 'jobs.smartrecruiters.com'];

/** LinkedIn has its own button and limits, so nothing starts by itself there. */
const NEVER = /(^|\.)linkedin\.com$/i;

/** The sites to ask Chrome for: the usual form hosts and those of the jobs that wait. */
export function originsFor(tasks: Pick<Task, 'url'>[]): string[] {
  const hosts = new Set(FORM_SITES);
  for (const t of tasks) {
    try {
      const u = new URL(t.url);
      if (u.protocol === 'https:' && !NEVER.test(u.hostname)) hosts.add(u.hostname);
    } catch {
      /* not a web address */
    }
  }
  return [...hosts].map((h) => `https://${h}/*`);
}

const pathOf = (u: URL) => u.pathname.replace(/\/(apply|application)?\/?$/, '');
const JOB_ID = ['gh_jid', 'jobId', 'id'];

/** The waiting job this page belongs to. The page must be that job's own address, so no other site can start a fill. */
export function taskFor(tasks: Task[], pageUrl: string): Task | null {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return null;
  }
  if (page.protocol !== 'https:' || NEVER.test(page.hostname)) return null;
  return tasks.find((t) => {
    try {
      const u = new URL(t.url);
      return u.origin === page.origin && pathOf(u) === pathOf(page) && JOB_ID.every((k) => u.searchParams.get(k) === page.searchParams.get(k) || !u.searchParams.has(k));
    } catch {
      return false;
    }
  }) ?? null;
}
