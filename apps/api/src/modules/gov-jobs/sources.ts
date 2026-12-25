import * as cheerio from 'cheerio';
import { parseNumericDate } from './notice-facts';
import { parseNamedDate } from './upsc';

export const SECTORS = ['central', 'banking', 'railway', 'research', 'psu', 'state'] as const;
export type Sector = (typeof SECTORS)[number];

/** One opening as the recruiter's own list gives it. Facts only, in our words, always with a link back. */
export interface Opening {
  /** Stays the same between reads. */
  ref: string;
  title: string;
  recruiter: string;
  organisation: string | null;
  sector: Sector;
  noticeNo: string | null;
  opensAt: Date | null;
  closesAt: Date | null;
  noticeUrl: string;
  applyUrl: string;
  /** The notice itself, when it can be read for eligibility. */
  pdfUrl: string | null;
  /** Only for people who already work in government, such as a post filled by deputation. */
  departmental?: boolean;
  /** A later notice, when there is one. Its last date replaces the first; `extended` means the first is known to be out of date. */
  change?: { url: string | null; extended: boolean };
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** A page that has changed must fail loudly, not look like a recruiter with nothing open. */
function must(html: string, marker: RegExp) {
  if (!marker.test(html)) throw new Error('the page no longer looks the way we know it');
}

/** An address on the page, only when it stays on the recruiter's own site. */
function own(href: string | undefined, page: string): string | null {
  if (!href) return null;
  try {
    const url = new URL(href, page);
    return url.protocol === 'https:' && url.hostname === new URL(page).hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

/** "Recruitment to the post of Scientist" says no more than "Scientist". */
export function postName(raw: string): string {
  const s = squash(raw).replace(/\s*\.$/, '');
  const short = s
    .replace(/\s*,? ?\(?\bAdvertisement No\.?.*$/i, '')
    .replace(/^(?:notification for |notice of |advertisement for |inviting (?:online )?applications for |applications? for )?(?:the )?(?:direct |special )?(?:recruitment|engagement|selection)?\s*(?:to|of|for|against)?\s*(?:the )?(?:(?:temporary )?(?:posts?|positions?)\s*(?:of|for)?\s*)?(?:the )?/i, '');
  const name = short.length >= 4 ? short : s;
  const cut = name.length > 180 ? `${name.slice(0, 180).replace(/\s\S*$/, '')}…` : name;
  return cut[0].toUpperCase() + cut.slice(1);
}

// ------------------------------------------------------------------ IBPS: public banks and some public companies

export const IBPS = 'https://www.ibps.in/';

/** Recruiters IBPS shows by initials. Anything not here is shown as IBPS writes it. */
const IBPS_NAMES: Record<string, [string, Sector]> = {
  SBI: ['State Bank of India', 'banking'],
  BOM: ['Bank of Maharashtra', 'banking'],
  BOB: ['Bank of Baroda', 'banking'],
  BOI: ['Bank of India', 'banking'],
  PNB: ['Punjab National Bank', 'banking'],
  NABARD: ['NABARD', 'banking'],
  IPPB: ['India Post Payments Bank', 'banking'],
  IPPBL: ['India Post Payments Bank', 'banking'],
  RCF: ['Rashtriya Chemicals and Fertilizers', 'psu'],
  NSEL: ['NSEL', 'psu'],
  DPA: ['Deendayal Port Authority', 'psu'],
  CRNSSBL: ['Col. R. D. Nikam Sainik Sahakari Bank (co-operative)', 'banking'],
};

/** The recruitments IBPS is running now. The closing date is on each one's registration page. */
export function parseIbps(html: string): { name: string; sector: Sector; post: string; opensAt: Date | null; url: string }[] {
  must(html, /id="appl_list"/);
  const $ = cheerio.load(html);
  const out: ReturnType<typeof parseIbps> = [];
  $('#appl_list a[href]').each((_, el) => {
    const url = $(el).attr('href')!.trim();
    const name = squash($(el).find('.heading').first().text());
    const lines = $(el).find('.sub-heading').map((_i, p) => squash($(p).text())).get();
    if (!/^https:\/\/ibpsreg\.ibps\.in\/[a-z0-9_]+\/$/i.test(url) || !name || !lines[0] || out.some((o) => o.url === url)) return;
    const known = IBPS_NAMES[name.toUpperCase()];
    const from = /(\d{1,2})-([a-z]{3})[a-z]*-(\d{2,4})$/i.exec(lines.at(-1)!);
    out.push({
      name: known?.[0] ?? name,
      sector: known?.[1] ?? 'banking',
      post: lines[0],
      opensAt: from ? parseNamedDate(`${from[1]} ${from[2]} ${from[3].length === 2 ? `20${from[3]}` : from[3]}`) : null,
      url,
    });
  });
  return out;
}

export function parseIbpsRegistration(html: string): { title: string | null; noticeNo: string | null; opensAt: Date | null; closesAt: Date | null } {
  // Neighbouring cells must not run together.
  const $ = cheerio.load(html.replace(/</g, ' <'));
  $('script, style, noscript, title').remove();
  const text = squash($.root().text());
  const after = (label: string) => {
    const at = text.indexOf(label);
    return at < 0 ? '' : text.slice(at + label.length, at + label.length + 40).replace(/^\s*(?:End Date)?\s*/, '');
  };
  const title = /^(.{8,300}?) (?:\1 )?Important Events/.exec(text)?.[1] ?? null;
  return {
    title,
    noticeNo: title ? (/Advertisement No\.? ?([A-Z0-9][A-Z0-9/-]{3,40})/i.exec(title)?.[1] ?? null) : null,
    opensAt: parseNumericDate(after('Commencement of online registration of application')),
    closesAt: parseNumericDate(after('Closure of registration of application'), 23, 59),
  };
}

/** IBPS leaves out eligibility. These recruiters link the same registration beside their own notice. */
export const OWN_NOTICES: Record<string, { page: string; /** Its PDFs are scans or in a font that comes out garbled, so we only link to them. */ scans?: true; /** It refuses our reader, so we link to the page and never ask for it. */ refuses?: true }> = {
  'Rashtriya Chemicals and Fertilizers': { page: 'https://www.rcfltd.com/hrrecruitment/recruitment-1' },
  'State Bank of India': { page: 'https://sbi.bank.in/web/careers/current-openings', refuses: true },
  'India Post Payments Bank': { page: 'https://ippbonline.bank.in/web/ippb/current-openings', scans: true },
  'Col. R. D. Nikam Sainik Sahakari Bank (co-operative)': { page: 'https://sainik.bank.in/bank_career', scans: true },
};

/** What a recruiter's page says beside one registration link: its notice, and whether it is only for serving staff. */
export function noticeFor(html: string, page: string, registration: string): { url: string | null; departmental: boolean } {
  const $ = cheerio.load(html);
  const code = (href: string | undefined) => /^https?:\/\/ibpsreg\.ibps\.in\/([a-z0-9_]+)/i.exec(href?.trim() ?? '')?.[1].toLowerCase();
  const wanted = code(registration);
  const links = $('a[href]').get();
  const link = links.find((a) => code($(a).attr('href')) === wanted);
  if (!wanted || !link) return { url: null, departmental: false };
  const others = (el: ReturnType<typeof $>) => el.find('a[href]').get().some((a) => ![undefined, wanted].includes(code($(a).attr('href'))));
  const advert = (as: typeof links) => {
    const a = as.find((x) => {
      const said = `${$(x).attr('href')} ${$(x).text()} ${$(x).attr('aria-label') ?? ''}`;
      return /\.pdf(?:$|[/?])/i.test($(x).attr('href')!) && !/hindi/i.test(said) && /advertisement|advt/i.test(`${said} ${$(x).closest('li').text()}`);
    });
    return a ? own($(a).attr('href'), page) : null;
  };
  // Everything around the link, up to where another registration begins.
  let box = $(link).parent();
  while (box.parent().length && !box.parent().is('body, html') && !others(box.parent())) box = box.parent();
  const after = links.slice(links.indexOf(link) + 1);
  const next = after.findIndex((a) => code($(a).attr('href')) && code($(a).attr('href')) !== wanted);
  const alone = !others(box);
  return {
    url: (alone ? advert(box.find('a[href]').get()) : null) ?? advert(next < 0 ? after : after.slice(0, next)),
    departmental: alone && /\bon deputation\b/i.test(box.text()),
  };
}

// ------------------------------------------------------------------ ISRO and its centres

export const ISRO = 'https://www.isro.gov.in/ViewAllOpportunities.html';

export function parseIsro(html: string): Opening[] {
  must(html, /class="advNo"/);
  const $ = cheerio.load(html);
  const out: Opening[] = [];
  $('tr').each((_, tr) => {
    const cell = (name: string) => squash($(tr).children(`td.${name}`).text());
    const post = cell('post');
    const noticeNo = cell('advNo');
    if (!post || !noticeNo) return;
    const page = /location\.href\s*=\s*'([^']+)'/.exec($(tr).find('td.moreDetails [onclick]').attr('onclick') ?? '')?.[1] ?? $(tr).find('td.moreDetails a[href]').attr('href');
    const url = own(page, ISRO) ?? ISRO;
    out.push({
      ref: noticeNo, title: postName(post), recruiter: 'ISRO', organisation: cell('location').replace(/ ?,/g, ', ').replace(/, $/, '').replace(/\s+/g, ' ') || null, sector: 'research', noticeNo,
      opensAt: monthFirst(cell('openDate')), closesAt: monthFirst(cell('closeDate'), 23, 59), noticeUrl: url, applyUrl: url, pdfUrl: null,
    });
  });
  return out;
}

/** "December 15, 2026" or "Sept 15,2026". */
function monthFirst(text: string, hour = 0, minute = 0): Date | null {
  const m = /([a-z]{3})[a-z]*\.? ?(\d{1,2}) ?, ?(\d{4})/i.exec(text);
  return m ? parseNamedDate(`${m[2]} ${m[1]} ${m[3]}`, hour, minute) : null;
}

// ------------------------------------------------------------------ BARC

export const BARC = 'https://www.barc.gov.in/careers/recruitment.html';

export function parseBarc(html: string): Opening[] {
  must(html, /Last Date/);
  const $ = cheerio.load(html);
  const out: Opening[] = [];
  $('table tr').each((_, tr) => {
    const cells = $(tr).children('td');
    const pdf = own(cells.last().find('a[href$=".pdf"]').attr('href'), BARC);
    if (cells.length !== 4 || !pdf) return;
    const apply = cells.eq(1).find('a[href^="https://"]').attr('href');
    const said = squash(cells.eq(1).clone().find('a').remove().end().text()).replace(/ ?to Apply Online\s*$/i, '');
    const closesAt = parseNamedDate(cells.eq(2).text().replace(/-/g, ' '), 23, 59);
    // BARC asks for permission before its text is copied, so only the name of the post or scheme is taken.
    const name = /recruitment as (.{4,80}?)(?: \(|,|\.| through\b)/i.exec(said)?.[1] ?? /admission to (.{4,80}?)(?: programme)? of /i.exec(said)?.[1] ?? /\bposts? of (.{4,80}?)(?:,|\.| at\b| in\b| on\b|$)/i.exec(said)?.[1];
    const scheme = [...new Set(said.match(/\b[A-Z]{3,6}-20\d{2}\b/g) ?? [])].join(' and ');
    out.push({
      ref: `${pdf.split('/').pop()}:${closesAt?.toISOString().slice(0, 10) ?? 'open'}`,
      title: name ? `${name}${scheme ? ` (${scheme})` : ''}` : 'BARC vacancy, see the notice for the post',
      recruiter: 'BARC', organisation: 'Department of Atomic Energy', sector: 'research', noticeNo: null, opensAt: null, closesAt,
      noticeUrl: pdf, applyUrl: apply ?? BARC, pdfUrl: pdf,
    });
  });
  return out;
}

// ------------------------------------------------------------------ Railway Recruitment Cell, Western Railway

export const RRC_WR = 'https://www.rrc-wr.com/';

/** English notifications put up in the last 90 days. Their dates are inside the notice. */
export function parseRrcWr(html: string, now: Date): Opening[] {
  must(html, /Railway Recruitment Cell/i);
  const $ = cheerio.load(html);
  const out: Opening[] = [];
  $('a[href$=".pdf"]').each((_, a) => {
    const text = squash($(a).text());
    const pdf = own($(a).attr('href'), RRC_WR);
    const put = parseNumericDate(/Uploaded on (\S+)/i.exec(text)?.[1] ?? '');
    if (!pdf || !put || !/\bNotification\b.*\bEnglish\b/i.test(text) || now.getTime() - put.getTime() > 90 * 86_400_000) return;
    const heading = squash($(a).closest('ul').prevAll('.card').first().find('.card-header').text());
    if (!heading) return;
    out.push({
      ref: pdf.split('/').pop()!, title: postName(heading), recruiter: 'RRC Western Railway', organisation: 'Ministry of Railways', sector: 'railway', noticeNo: null,
      opensAt: null, closesAt: null, noticeUrl: pdf, applyUrl: RRC_WR, pdfUrl: pdf,
    });
  });
  return out;
}

// ------------------------------------------------------------------ Railway Recruitment Cell, Southern Railway

export const RRC_SR = 'https://rrcmas.in/open-market-recruitment.html';

/** The table says when a registration is closed; the rest get their dates from the notice. */
export function parseRrcSr(html: string): Opening[] {
  must(html, /Open Market Recruitment/i);
  const $ = cheerio.load(html);
  const heads = $('table').first().find('th').map((_, th) => squash($(th).text())).get();
  const status = heads.indexOf('Registration');
  if (status < 0) throw new Error('the page no longer looks the way we know it');
  const out: Opening[] = [];
  $('table').first().find('tr').each((_, tr) => {
    const cells = $(tr).children('td');
    const number = squash(cells.eq(1).text());
    const pdf = own(cells.eq(3).find('a[href$=".pdf"]').first().attr('href'), RRC_SR);
    if (!number || !pdf || /closed/i.test(cells.eq(status).text())) return;
    out.push({
      ref: number, title: postName(cells.eq(2).text()), recruiter: 'RRC Southern Railway', organisation: 'Ministry of Railways', sector: 'railway', noticeNo: number,
      opensAt: null, closesAt: null, noticeUrl: pdf, applyUrl: RRC_SR, pdfUrl: pdf,
    });
  });
  return out;
}

// ------------------------------------------------------------------ Railway Recruitment Cell, North Western Railway

export const RRC_NWR = 'https://rrcjaipur.in/Notice';

/** Each recruitment has its own list of dated links. The newest detailed notification counts, for 90 days. */
export function parseRrcNwr(html: string, now: Date): Opening[] {
  must(html, /id=.Advt-Id-\d+/);
  const $ = cheerio.load(html);
  const out: Opening[] = [];
  $('div[id^="Advt-Id-"]').each((_, box) => {
    const id = $(box).attr('id')!;
    const name = squash($(`a[data-toggle][href="#${id}"]`).first().text());
    const link = $(box).find('a').filter((_i, a) => /\bdetailed notification\b/i.test($(a).text()) && /\.pdf$/i.test($(a).attr('href') ?? '')).first();
    const pdf = own(link.attr('href'), RRC_NWR);
    const put = parseNumericDate(link.find('u').text());
    if (!name || !pdf || !put || now.getTime() - put.getTime() > 90 * 86_400_000) return;
    // Level 1 posts are a central notification for every zone, applied for on the boards' own site.
    if (/\bCEN\b/i.test(name)) return;
    const number = /\((\d{1,2}\/\d{4})\)/.exec(name)?.[1] ?? null;
    out.push({
      ref: id, title: postName(name.replace(/ ?\(\d{1,2}\/\d{4}\)/, '')), recruiter: 'RRC North Western Railway', organisation: 'Ministry of Railways', sector: 'railway', noticeNo: number,
      opensAt: null, closesAt: null, noticeUrl: pdf, applyUrl: RRC_NWR, pdfUrl: pdf,
    });
  });
  return out;
}

// ------------------------------------------------------------------ Uttar Pradesh Public Service Commission

export const UPPSC = 'https://uppsc.up.nic.in/CandidatePages/Notifications.aspx';

export function parseUppsc(html: string): Opening[] {
  must(html, /Notifications\/Advertisements|GridView1/);
  const $ = cheerio.load(html);
  const out: Opening[] = [];
  $('table[id$="GridView1"] tr').each((_, tr) => {
    const span = (id: string) => squash($(tr).find(`span[id$="${id}"]`).text());
    const title = span('Lbl_Exam_Name');
    const noticeNo = span('Lbl_Adv_number');
    if (!title || !noticeNo) return;
    const notice = $(tr).find('a[href*="View_Advertisement"]').attr('href');
    out.push({
      ref: noticeNo, title, recruiter: 'UPPSC', organisation: 'Government of Uttar Pradesh', sector: 'state', noticeNo,
      opensAt: parseNumericDate(span('Lbl_Gazette_Date')), closesAt: parseNumericDate(span('Lbl_ApplicationFormRegistration_LastDate'), 23, 59),
      noticeUrl: own(notice, UPPSC) ?? UPPSC, applyUrl: UPPSC, pdfUrl: null,
    });
  });
  return out;
}

// ------------------------------------------------------------------ BHEL

export const BHEL = 'https://careers.bhel.in/index.jsp';

const BHEL_ADVERT = /^(?:detailed )?(?:advt|advertisement)\b|^english$/i;
const BHEL_CHANGE = /\bcorrigendum\b|\bextension\b|\bextended\b/i;

/**
 * BHEL's page gives only names and links, with tags that do not close, so it is read in the order it is written: a name,
 * then the links that belong to it. Dates and eligibility are in the PDFs. Entries without one of BHEL's own are left out.
 */
export function parseBhel(html: string): Opening[] {
  must(html, /id="openings"/);
  const $ = cheerio.load(html);
  const groups: { name: string; adverts: { label: string; url: string }[]; changes: { url: string | null; extended: boolean }[] }[] = [];
  const start = (name: string) => groups.push({ name, adverts: [], changes: [] });
  let marked = false; // the page puts an arrow before many of its names
  const walk = (nodes: ReturnType<typeof $>) =>
    nodes.each((_, node) => {
      if (node.type === 'text') {
        const text = squash($(node).text());
        // A name either says what it is or ends in a colon before its links.
        if ((marked && text.length >= 10) || (text.length >= 25 && (/\b(?:recruitment|engagement)\b/i.test(text) || /:\s*\(?$/.test(text)))) {
          start(text.replace(/[\s:(]+$/, ''));
          marked = false;
        }
      } else if (node.type === 'tag' && node.name === 'img') {
        marked = /arrow/i.test($(node).attr('src') ?? '');
      } else if (node.type === 'tag' && node.name === 'a') {
        marked = false;
        const text = squash($(node).text());
        const href = $(node).attr('href')?.trim();
        const group = groups.at(-1);
        const pdf = /\.pdf$/i.test(href ?? '') ? own(href, BHEL) : null;
        if (BHEL_CHANGE.test(text)) group?.changes.push({ url: pdf, extended: /extension|extended/i.test(text) });
        else if (BHEL_ADVERT.test(text)) {
          // The short newspaper version repeats the detailed one.
          if (group && pdf && !/hindi/i.test(text) && !/employment(?:%20| )news/i.test(pdf)) group.adverts.push({ label: text, url: pdf });
        } else if (href === '#' || /\b(?:recruitment|engagement)\b/i.test(text)) start(text);
      } else if (node.type === 'tag' && !['strong', 'h2', 'script', 'style'].includes(node.name)) walk($(node).contents());
    });
  walk($('#openings').contents());
  return groups.flatMap(({ name, adverts, changes }) => {
    const change = changes.find((c) => c.extended) ?? changes.at(-1);
    return adverts.map(({ label, url }): Opening => {
      const post = adverts.length > 1 ? /[-–—] ?(.{4,})$/.exec(label)?.[1] : undefined;
      return {
        ref: decodeURIComponent(url.split('/').pop()!), title: postName(post ?? name.replace(/ ?\(\d{1,2}\/\d{4}\)$/, '')), recruiter: 'BHEL', organisation: 'Ministry of Heavy Industries', sector: 'psu',
        noticeNo: null, opensAt: null, closesAt: null, noticeUrl: url, applyUrl: BHEL, pdfUrl: url,
        // With several notices under one name we cannot tell which one a change is about.
        ...(change ? { change: { ...change, url: adverts.length > 1 ? null : change.url } } : {}),
      };
    });
  });
}

// ------------------------------------------------------------------ Staff Selection Commission

const SSC = 'https://ssc.gov.in/';

/** SSC's notice board, newest first, ten at a time, asked for the way its own page does. */
export const sscNotices = (pageNo: number) =>
  `${SSC}api/general-website/portal/notice-boards?${new URLSearchParams({
    page: String(pageNo), limit: '10', contentType: 'notice-boards', key: 'createdAt', order: 'DESC', isAttachment: 'true', language: 'english',
    attributes: 'id,headline,examId,contentType,redirectUrl,startDate,endDate,language,createdAt',
  })}`;

/** Most notices are results, marks and changes. Only new recruitment open to the public is taken; its dates are in the PDF. */
export function parseSsc(reply: unknown): { openings: Opening[]; oldest: Date | null } {
  const rows = (reply as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) throw new Error('the notice board no longer looks the way we know it');
  const openings: Opening[] = [];
  let oldest: Date | null = null;
  for (const r of rows as { id?: string; headline?: string; createdAt?: string; attachments?: { path?: string }[] }[]) {
    const put = new Date(r.createdAt ?? '');
    if (!Number.isNaN(put.getTime()) && (!oldest || put < oldest)) oldest = put;
    const headline = squash(r.headline ?? '');
    const path = r.attachments?.find((a) => /\.pdf$/i.test(a.path ?? ''))?.path;
    if (!r.id || !path || !/^(?:notice of|notification for recruitment|recruitment of)\b/i.test(headline)) continue;
    if (/limited departmental|\bretired\b|\bresults?\b|\bmarks\b|answer key|\bcorrigendum\b|\baddendum\b|\bschedule\b|postpone|cancel/i.test(headline)) continue;
    const pdf = own(`/api/attachment/${path.replace(/\\/g, '/')}`, SSC);
    if (!pdf) continue;
    openings.push({
      ref: r.id, title: postName(headline), recruiter: 'SSC', organisation: 'Staff Selection Commission', sector: 'central', noticeNo: null,
      opensAt: null, closesAt: null, noticeUrl: pdf, applyUrl: SSC, pdfUrl: pdf,
    });
  }
  return { openings, oldest };
}
