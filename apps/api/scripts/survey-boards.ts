/**
 * Looks at many public job boards once and writes down which have recent engineering jobs, and where. Used to choose the
 * boards in src/modules/discovery/data/boards.json. Needs a file of board names, one a line:
 *   npx tsx apps/api/scripts/survey-boards.ts greenhouse names.txt out.jsonl [requests a second]
 * Board names came from the public Common Crawl index of web addresses (jobs.ashbyhq.com/*, job-boards.greenhouse.io/*...).
 * It reads only the lists that the boards publish, and can be stopped and started again.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { reach } from '../src/common/remote-reach';
import { TECH_TITLE_RE } from '../src/modules/discovery/starter-companies';

const [ats, names, out, rate = '4'] = process.argv.slice(2);
const UA = { 'User-Agent': 'QwikApplyBot/1.0 (+job-discovery)', Accept: 'application/json' };
interface Seen { title: string; location: string; posted?: string | number | null; company?: string }

const READ: Record<string, { url: (b: string) => string; jobs: (d: any) => Seen[] }> = {
  greenhouse: {
    url: (b) => `https://boards-api.greenhouse.io/v1/boards/${b}/jobs`,
    jobs: (d) => (d.jobs ?? []).map((j: any) => ({ title: j.title, location: j.location?.name ?? '', posted: j.first_published, company: j.company_name })),
  },
  ashby: {
    url: (b) => `https://api.ashbyhq.com/posting-api/job-board/${b}`,
    jobs: (d) => (d.jobs ?? []).filter((j: any) => j.isListed !== false).map((j: any) => ({
      title: j.title, posted: j.publishedAt,
      location: [j.isRemote ? 'Remote' : '', j.location, j.address?.postalAddress?.addressCountry, ...(j.secondaryLocations ?? []).map((s: any) => s.location)].filter(Boolean).join('; '),
    })),
  },
  lever: {
    url: (b) => `https://api.lever.co/v0/postings/${b}?mode=json`,
    jobs: (d) => (Array.isArray(d) ? d : []).map((j: any) => ({ title: j.text, posted: j.createdAt, location: [j.workplaceType === 'remote' ? 'Remote' : '', ...(j.categories?.allLocations ?? [j.categories?.location]), j.country].filter(Boolean).join('; ') })),
  },
  workable: {
    url: (b) => `https://apply.workable.com/api/v1/widget/accounts/${b}`,
    jobs: (d) => (d.jobs ?? []).map((j: any) => ({ title: j.title, posted: j.published_on, company: d.name, location: [j.telecommuting ? 'Remote' : '', j.city, j.country].filter(Boolean).join(', ') })),
  },
  smartrecruiters: {
    url: (b) => `https://api.smartrecruiters.com/v1/companies/${b}/postings?limit=100`,
    jobs: (d) => (d.content ?? []).map((j: any) => ({ title: j.name, posted: j.releasedDate, company: j.company?.name, location: [j.location?.remote ? 'Remote' : '', j.location?.fullLocation].filter(Boolean).join(', ') })),
  },
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const seen = new Set(existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).board) : []);
  const todo = readFileSync(names, 'utf8').split('\n').map((s) => s.trim()).filter((s) => s && !seen.has(s));
  const { url, jobs } = READ[ats];
  let next = 0;
  const gap = 1000 / Number(rate);
  let slot = Date.now();
  const worker = async () => {
    while (next < todo.length) {
      const board = todo[next++];
      const at = Math.max(Date.now(), slot);
      slot = at + gap;
      await sleep(at - Date.now());
      let row: Record<string, unknown> = { board };
      for (let t = 0; t < 4; t++) {
        try {
          const res = await fetch(url(board), { headers: UA, signal: AbortSignal.timeout(30_000) });
          if (res.status === 429) {
            slot = Math.max(slot, Date.now() + 60_000); // everyone waits
            await sleep(60_000);
            continue;
          }
          if (!res.ok) { row.status = res.status; break; }
          const list = jobs(await res.json());
          const tech = list.filter((j) => j.title && TECH_TITLE_RE.test(j.title));
          const days = (j: Seen) => (j.posted ? (Date.now() - new Date(j.posted).getTime()) / 86_400_000 : 9999);
          const where: Record<string, number> = {};
          for (const j of tech.filter((x) => days(x) <= 30)) for (const c of reach({ title: j.title, location: j.location })) where[c] = (where[c] ?? 0) + 1;
          row = { board, status: 200, company: list.find((j) => j.company)?.company, all: list.length, tech: tech.length, tech7: tech.filter((j) => days(j) <= 7).length, tech30: tech.filter((j) => days(j) <= 30).length,
            india: tech.filter((j) => reach({ title: j.title, location: j.location }).includes('india')).length, where };
          break;
        } catch (e: any) { row.status = e.name; }
      }
      appendFileSync(out, JSON.stringify(row) + '\n');
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
}
void main();
