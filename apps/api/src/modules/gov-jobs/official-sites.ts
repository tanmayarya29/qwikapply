/**
 * Which addresses belong to the government or a public recruiter, so that a fake notice can be told apart. `.gov.in` and
 * `.nic.in` are only given to government bodies; the rest are the recruiters' own domains, listed one by one.
 */
const RESERVED = ['gov.in', 'nic.in', 'mil.in'];
const NAMED = ['ibps.in', 'rbi.org.in', 'sbi.co.in', 'sbi.bank.in'];

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

export function isOfficialHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return [...RESERVED, ...NAMED].some((d) => under(h, d));
}

export interface LinkCheck {
  official: boolean;
  host: string;
  reason: string;
}

/** Looks only at the address. It never opens the page, so a hostile link does nothing here. */
export function checkLink(raw: string): LinkCheck {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return { official: false, host: '', reason: 'That is not a web address.' };
  }
  const host = url.hostname.toLowerCase();
  if (!/^https?:$/.test(url.protocol) || !host.includes('.')) return { official: false, host, reason: 'That is not a web address.' };
  if (url.username || url.password) return { official: false, host, reason: `This link hides where it goes. It really opens ${host}.` };
  if (isOfficialHost(host)) return { official: true, host, reason: `${host} is an official address.` };
  if (/(^|[.-])(gov|nic)([.-]|$)/.test(host)) return { official: false, host, reason: `${host} is made to look official, but it is not a government address.` };
  return { official: false, host, reason: `${host} is not on our list of official recruiters. Find the same notice on the recruiter’s own site before you pay or share documents.` };
}

export interface OfficialSite {
  name: string;
  covers: string;
  url: string;
  /** Whether we list this site's openings here, or only link to it. */
  listed: boolean;
}

export const OFFICIAL_SITES: OfficialSite[] = [
  { name: 'Union Public Service Commission', covers: 'Civil services, defence, engineering and specialist posts', url: 'https://www.upsc.gov.in/', listed: true },
  { name: 'Staff Selection Commission', covers: 'CGL, CHSL, GD Constable, MTS and other central posts', url: 'https://ssc.gov.in/', listed: false },
  { name: 'Railway Recruitment Boards', covers: 'Railway jobs in every zone', url: 'https://www.rrbapply.gov.in/', listed: false },
  { name: 'IBPS', covers: 'Public sector banks and regional rural banks', url: 'https://www.ibps.in/', listed: false },
  { name: 'Reserve Bank of India', covers: 'Grade B officers, assistants and other RBI posts', url: 'https://opportunities.rbi.org.in/', listed: false },
  { name: 'ISRO', covers: 'Scientists, engineers and technicians', url: 'https://www.isro.gov.in/Careers.html', listed: false },
  { name: 'DRDO', covers: 'Defence research posts and fellowships', url: 'https://www.drdo.gov.in/', listed: false },
  { name: 'National Career Service', covers: 'Government and private jobs from the labour ministry', url: 'https://www.ncs.gov.in/', listed: false },
  { name: 'Employment News', covers: 'The government’s weekly jobs paper', url: 'https://www.employmentnews.gov.in/', listed: false },
];
