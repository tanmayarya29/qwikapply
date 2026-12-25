/**
 * Which addresses belong to the government or a public recruiter, so that a fake notice can be told apart. `.gov.in` and
 * `.nic.in` are only given to government bodies; the rest are the recruiters' own domains, listed one by
 * one (.bank.in as a whole would let private banks in).
 */
const RESERVED = ['gov.in', 'nic.in', 'mil.in'];
const NAMED = ['ibps.in', 'rbi.org.in', 'sbi.co.in', 'sbi.bank.in', 'ippbonline.bank.in', 'bankofmaharashtra.bank.in', 'bhel.in', 'bhel.com', 'barcocesexam.in', 'rrc-wr.com', 'rrcmas.in', 'rrcjaipur.in', 'rcfltd.com', 'powergrid.in', 'cdac.in', 'ntpc.co.in'];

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
  /** The reader that lists this site's openings here. Without one we only link to it, and `why` says the reason. */
  source: string | null;
  why?: string;
}

/**
 * Terms read on 2026-12-24 and 25. SSC, UPPSC and ISRO's launch centre let their material be reused with the source named.
 * IBPS, Rashtriya Chemicals and the railway cells publish no reuse rule. BARC and UPSC want permission before their text is copied, so only facts
 * are kept (post, dates, age limit, fee) with a link to the notice. A site that refuses our reader is only linked.
 */
export const OFFICIAL_SITES: OfficialSite[] = [
  { name: 'IBPS', covers: 'NABARD, SBI and other public banks, and some public companies', url: 'https://www.ibps.in/', source: 'ibps' },
  { name: 'ISRO', covers: 'Scientists, engineers and technicians at every centre', url: 'https://www.isro.gov.in/Careers.html', source: 'isro' },
  { name: 'BARC', covers: 'Scientific officers, fellowships and technical posts', url: 'https://www.barc.gov.in/careers/recruitment.html', source: 'barc' },
  { name: 'Railway Recruitment Cell, Western Railway', covers: 'Apprentices, sports quota and Level 1 posts', url: 'https://www.rrc-wr.com/', source: 'rrc-wr' },
  { name: 'Railway Recruitment Cell, Southern Railway', covers: 'Level 1 posts, sports and cultural quota (Chennai)', url: 'https://rrcmas.in/', source: 'rrc-sr' },
  { name: 'Railway Recruitment Cell, North Western Railway', covers: 'Apprentices, sports quota and Level 1 posts (Jaipur)', url: 'https://rrcjaipur.in/', source: 'rrc-nwr' },
  { name: 'UPPSC', covers: 'Uttar Pradesh state services', url: 'https://uppsc.up.nic.in/', source: 'uppsc' },
  { name: 'Union Public Service Commission', covers: 'Civil services, defence, engineering and specialist posts', url: 'https://www.upsc.gov.in/', source: 'upsc', why: 'Its site refuses our reader. Add its notice as a PDF.' },
  { name: 'Staff Selection Commission', covers: 'CGL, CHSL, GD Constable, MTS and other central posts', url: 'https://ssc.gov.in/', source: 'ssc' },
  { name: 'State Bank of India', covers: 'Clerks, probationary and specialist officers', url: 'https://sbi.bank.in/web/careers/current-openings', source: null, why: 'Its site refuses our reader. Jobs it runs through IBPS are listed, without eligibility.' },
  { name: 'Railway Recruitment Boards', covers: 'Railway jobs in every zone', url: 'https://www.rrbapply.gov.in/', source: null, why: 'Its public list has no titles or dates.' },
  { name: 'BHEL', covers: 'Engineers, supervisors, artisans and apprentices', url: 'https://careers.bhel.in/', source: 'bhel' },
  { name: 'Reserve Bank of India', covers: 'Grade B officers, assistants and other RBI posts', url: 'https://opportunities.rbi.org.in/', source: null, why: 'Its site blocks automatic readers.' },
  { name: 'DRDO', covers: 'Defence research posts and fellowships', url: 'https://www.drdo.gov.in/', source: null },
  { name: 'DSSSB', covers: 'Delhi teachers, clerks and technical posts', url: 'https://dsssb.delhi.gov.in/', source: null, why: 'It asks for permission before its content is reused.' },
  { name: 'C-DAC', covers: 'Software and electronics project engineers', url: 'https://www.cdac.in/index.aspx?id=current_jobs', source: null, why: 'It asks for permission before its content is reused.' },
  { name: 'POWERGRID', covers: 'Engineer trainees, computer science included', url: 'https://www.powergrid.in/en/job-opportunities', source: null, why: 'It asks for permission before its content is reused.' },
  { name: 'IGCAR', covers: 'Atomic research fellowships and technical posts', url: 'https://www.igcar.gov.in/recruitment.html', source: null, why: 'Its terms do not allow commercial use.' },
  { name: 'NTPC', covers: 'Power sector engineers and trainees', url: 'https://careers.ntpc.co.in/', source: null, why: 'Its terms do not allow reuse.' },
  { name: 'National Career Service', covers: 'Government and private jobs from the labour ministry', url: 'https://www.ncs.gov.in/', source: null },
  { name: 'Employment News', covers: 'The government’s weekly jobs paper', url: 'https://www.employmentnews.gov.in/', source: null },
];
