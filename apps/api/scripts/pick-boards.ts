/**
 * Chooses the boards the app reads, from what survey-boards.ts wrote, and saves src/modules/discovery/data/boards.json:
 *   npx tsx apps/api/scripts/pick-boards.ts surveyFolder     (files named greenhouse*.jsonl, add-greenhouse.jsonl, ...)
 * A board is kept when it lists engineering jobs in India, or jobs open to the whole world, or had at least two in the
 * last 30 days in a country whose official list has the company as a visa sponsor.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { titleCaseToken } from '../src/modules/discovery/discovery.util';
import { STARTER_COMPANIES } from '../src/modules/discovery/starter-companies';
import { employerKeys } from '../src/modules/sponsors/employer-name';
import { readSponsorList, SPONSOR_COUNTRIES } from '../src/modules/sponsors/sponsor-lists';

const ATS = ['greenhouse', 'ashby', 'lever', 'smartrecruiters', 'workable'];
/** Repost other companies' jobs, so an application there does not reach the employer's own career site. */
const RESELLERS = new Set(['lever/jobgether']);
const folder = process.argv[2];
const clean = (s: string) => s.replace(/^(?:employment opportunities|careers|jobs|open positions|work) (?:at|with) /i, '').replace(/\s*[-|(].*(?:careers?|jobs|job board).*$/i, '').replace(/\s+(?:careers?|jobs|job board)$/i, '').trim();

async function main() {
  const lists = new Map(await Promise.all(SPONSOR_COUNTRIES.map(async (c) => [c, await readSponsorList(c)] as const)));
  const boards: Record<string, [string, string][]> = {};
  const counts: Record<string, Record<string, number>> = {};
  for (const ats of ATS) {
    const taken = new Set(STARTER_COMPANIES.filter((c) => c.atsProvider === ats).map((c) => c.atsBoardToken.toLowerCase()));
    const n = (counts[ats] = { checked: 0, answered: 0, kept: 0, india: 0, sponsor: 0, newIndiaJobs30: 0, tech7: 0 });
    boards[ats] = [];
    for (const f of readdirSync(folder).filter((x) => x.endsWith('.jsonl') && x.includes(ats))) {
      for (const r of readFileSync(join(folder, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l))) {
        n.checked++;
        if (r.status !== 200) continue;
        n.answered++;
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(r.board) || /(?:^|[-_])(?:test|demo|sandbox)|(?:test|demo|sandbox)$/i.test(r.board) || taken.has(r.board.toLowerCase()) || RESELLERS.has(`${ats}/${r.board.toLowerCase()}`)) continue;
        const name = clean(r.company ?? '') || titleCaseToken(r.board);
        const where: Record<string, number> = r.where ?? {};
        const india = r.india > 0 || where.india > 0 || where.worldwide > 0;
        const sponsor = SPONSOR_COUNTRIES.some((c) => where[c] >= 2 && employerKeys(name).some((k) => lists.get(c)!.has(k)));
        // SmartRecruiters needs one request per job and we can't send there, so only for India.
        if (!india && !(sponsor && ats !== 'smartrecruiters')) continue;
        taken.add(r.board.toLowerCase());
        n.kept++; n.tech7 += r.tech7;
        if (india) { n.india++; n.newIndiaJobs30 += (where.india ?? 0) + (where.worldwide ?? 0); } else n.sponsor++;
        boards[ats].push([r.board, name]);
      }
    }
    boards[ats].sort((a, b) => a[0].toLowerCase().localeCompare(b[0].toLowerCase()));
  }
  const rows = Object.entries(boards).map(([k, v]) => `  ${JSON.stringify(k)}: [\n${v.map((x) => '   ' + JSON.stringify(x)).join(',\n')}\n  ]`);
  writeFileSync(join(__dirname, '../src/modules/discovery/data/boards.json'), `{\n "checkedOn": "${new Date().toISOString().slice(0, 10)}",\n "boards": {\n${rows.join(',\n')}\n }\n}\n`);
  console.table(counts);
}
void main();
