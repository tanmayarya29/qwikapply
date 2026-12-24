import * as cheerio from 'cheerio';
import { atsFetchJson, atsFetchText } from '../ats/ats-http';
import * as ca from './data/ca.json';
import * as us from './data/us.json';
import { employerKeys } from './employer-name';

export interface SponsorRecord {
  /** As in matching/places.ts. */
  country: string;
  /** The name exactly as the list has it. */
  employer: string;
}

/**
 * Official lists, terms read 2026-12-24. UK: Open Government Licence v3.0. Netherlands: reuse allowed when the source is
 * named. Canada: Open Government Licence - Canada. USA: published by the Department of Labor, no reuse limits stated.
 * Being listed means an employer can sponsor, or applied to lately. It never means that a given job comes with a visa.
 */
export const SPONSOR_LISTS: Record<string, { name: string; page: string }> = {
  'united kingdom': { name: 'the UK register of licensed sponsors', page: 'https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers' },
  netherlands: { name: 'the Dutch register of recognised sponsors', page: 'https://ind.nl/en/public-register-recognised-sponsors/public-register-work' },
  'united states': { name: `US H-1B applications for software jobs, ${us.period}`, page: us.page },
  canada: { name: `Canada’s approved foreign worker requests for software jobs, ${ca.period}`, page: ca.page },
};
export const SPONSOR_COUNTRIES = Object.keys(SPONSOR_LISTS);

const FETCH = { timeoutMs: 60_000 };
/** Fewer than this means the page changed, not that sponsors vanished. */
const SMALLEST_LIST = 5_000;

/** Names on the UK register that may sponsor a Skilled Worker visa. */
export function parseUkRegister(csv: string): string[] {
  const names: string[] = [];
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const cells = [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"').trim());
    if (cells[0] && /^Skilled Worker$/i.test(cells[4] ?? '')) names.push(cells[0]);
  }
  return names;
}

export function parseDutchRegister(html: string): string[] {
  const $ = cheerio.load(html);
  return $('table tr')
    .map((_, tr) => $(tr).children().first().text().trim())
    .get()
    .filter((n) => n && n !== 'Organisation');
}

async function ukRegister(): Promise<string[]> {
  const page = await atsFetchJson<{ details?: { attachments?: { url?: string }[] } }>(
    'https://www.gov.uk/api/content/government/publications/register-of-licensed-sponsors-workers', FETCH,
  );
  const url = page.details?.attachments?.map((a) => a.url ?? '').find((u) => /^https:\/\/assets\.publishing\.service\.gov\.uk\/.*\.csv$/i.test(u));
  if (!url) throw new Error('no CSV on the UK register page');
  return parseUkRegister(await atsFetchText(url, FETCH));
}

const checked = (names: string[]) => {
  if (names.length < SMALLEST_LIST) throw new Error(`only ${names.length} names`);
  return names;
};

const READERS: Record<string, () => Promise<string[]>> = {
  'united kingdom': async () => checked(await ukRegister()),
  netherlands: async () => checked(parseDutchRegister(await atsFetchText(SPONSOR_LISTS.netherlands.page, FETCH))),
  'united states': async () => us.employers,
  canada: async () => ca.employers,
};

/** key -> the name on the list. */
export async function readSponsorList(country: string): Promise<Map<string, string>> {
  const byKey = new Map<string, string>();
  for (const name of await READERS[country]()) for (const key of employerKeys(name)) if (!byKey.has(key)) byKey.set(key, name);
  return byKey;
}

/**
 * Starter companies that register under a longer name (checked by hand on 2026-12-24), or whose name on a list belongs
 * to a different firm (null).
 */
export const KNOWN_AS: Record<string, string | null> = {
  monzo: 'Monzo Bank', wayve: 'Wayve Technologies', veeva: 'Veeva Systems', notion: 'Notion Labs', perplexity: 'Perplexity AI',
  lovable: 'Lovable Labs', baseten: 'Baseten Labs', modal: 'Modal Labs', temporal: 'Temporal Technologies', cognition: 'Cognition AI',
  'trade republic': 'Trade Republic Bank', ramp: 'Ramp Business',
  // Zeta the banking software firm, not Zeta Global; Ema the AI firm; Tala the lender.
  zeta: null, ema: null, tala: null,
};
