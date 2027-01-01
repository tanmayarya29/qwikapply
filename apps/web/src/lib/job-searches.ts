export interface JobSearch { label: string; url: string }

const DAY_SECONDS = 86_400;
/** More than this is a wall of links nobody opens. */
const MAX_ROLES = 3;
const MAX_PLACES = 2;
/** Where many companies host their job pages. */
const BOARD_SITES = ['boards.greenhouse.io', 'job-boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com', 'apply.workable.com'];

/** Roles are saved in small letters: "ai engineer" reads as a typo in a list. */
const named = (role: string) => role.replace(/\b(ai|ml|sde|sre|qa|ui|ux)\b/gi, (w) => w.toUpperCase());

const link = (base: string, params: Record<string, string>) => `${base}?${new URLSearchParams(params)}`;

/** Ready-made searches for the last 24 hours. The user opens them; we never read these sites. */
export function jobSearches(roles: string[], places: string[]): { jobs: JobSearch[]; posts: JobSearch[]; companySites: JobSearch[] } {
  const wanted = roles.map((r) => r.trim()).filter(Boolean).slice(0, MAX_ROLES);
  const where = places.map((p) => p.trim()).filter(Boolean).slice(0, MAX_PLACES);
  return {
    jobs: wanted.flatMap((role) =>
      (where.length ? where : ['']).map((place) => {
        const remote = /^remote\b/i.test(place); // a way of working to LinkedIn, not a place
        return {
          label: remote ? `${named(role)}, remote` : place ? `${named(role)} in ${place}` : named(role),
          url: link('https://www.linkedin.com/jobs/search/', { keywords: role, ...(remote ? { f_WT: '2' } : place ? { location: place } : {}), f_TPR: `r${DAY_SECONDS}`, sortBy: 'DD' }),
        };
      }),
    ),
    posts: wanted.flatMap((role) =>
      [{ label: named(role), words: '' }, { label: `${named(role)}, resume by email`, words: ' "resume" "email"' }].map(({ label, words }) => ({
        label,
        url: link('https://www.linkedin.com/search/results/content/', { keywords: `hiring "${role}"${words}`, datePosted: '"past-24h"', sortBy: '"date_posted"' }),
      })),
    ),
    companySites: wanted.map((role) => ({
      label: named(role),
      url: link('https://www.google.com/search', { q: `"${role}" (${BOARD_SITES.map((s) => `site:${s}`).join(' OR ')})`, tbs: 'qdr:d' }),
    })),
  };
}

/** People at a company, for the user to pick who to write to. */
export const peopleSearchUrl = (company: string, role?: string) =>
  link('https://www.linkedin.com/search/results/people/', { keywords: [`"${company}"`, role].filter(Boolean).join(' ') });
