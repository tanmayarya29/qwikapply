import * as cheerio from 'cheerio';

/**
 * Reads what the Union Public Service Commission publishes: its feed of recruitment advertisements, the advertisements
 * themselves, and its list of active examinations. Only facts are kept (post, dates, age limits, fee), always with a link
 * to the notice. The notice's own wording is never copied, because UPSC asks for permission before that; linking needs none.
 */
export const UPSC = 'https://www.upsc.gov.in';
export const UPSC_FEED = `${UPSC}/rss-feed/`;
export const UPSC_EXAMS = `${UPSC}/active-examinations/`;
/** Where UPSC publishes each advertisement. */
export const UPSC_ADVERTS = `${UPSC}/advertisements/`;
export const UPSC_APPLY = 'https://upsconline.nic.in/';

export interface AgeLimits {
  /** By category as the notice names it: UR, EWS, OBC, SC, ST. */
  limits: Record<string, number>;
  extraForDisability: number | null;
  minimum?: number | null;
  /** The day the age is counted on (YYYY-MM-DD), when it is not the closing date. */
  on?: string;
  /** The notice wants people who have not yet reached the limit, rather than up to it. */
  under?: boolean;
}

export interface UpscVacancy {
  number: string;
  title: string;
  organisation: string | null;
  vacancies: number | null;
  payLevel: string | null;
  ageLimits: AgeLimits | null;
  qualifications: string[];
}

export interface UpscAdvert {
  opensAt: Date | null;
  closesAt: Date | null;
  feeRupees: number | null;
  feeExempt: string | null;
  posts: UpscVacancy[];
}

export interface UpscExam {
  slug: string;
  title: string;
  noticeNo: string | null;
  examDate: Date | null;
  closesAt: Date | null;
  departmental: boolean;
  url: string;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A date and time in India (UTC+5:30, no daylight saving). Null when it is not a real date. */
export function indiaTime(year: number, month: number, day: number, hour = 0, minute = 0): Date | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day || hour > 24 || minute > 59) return null;
  return new Date(Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000);
}

/** "14th JANUARY, 2027" or "5 Jan 2027, 06:00 PM". */
export function parseNamedDate(text: string, defaultHour = 0, defaultMinute = 0): Date | null {
  const m = /(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})(?:,?\s+(?:at\s+)?(\d{1,2}):(\d{2})\s*([ap])m)?/i.exec(text);
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  if (!m || !month) return null;
  if (!m[4]) return indiaTime(+m[3], month, +m[1], defaultHour, defaultMinute);
  return indiaTime(+m[3], month, +m[1], (+m[4] % 12) + (m[6].toLowerCase() === 'p' ? 12 : 0), +m[5]);
}

// ------------------------------------------------------------------ the feed

export function parseFeed(xml: string): { noticeNo: string; url: string }[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const out: { noticeNo: string; url: string }[] = [];
  $('item').each((_, el) => {
    const url = squash($(el).children('link').text());
    const no = /(\d{1,3})\s*[-/]\s*(20\d{2})/.exec($(el).children('description').text());
    // The feed repeats each entry without a link; only UPSC's own files count.
    if (!no || !/^https:\/\/(www\.)?upsc\.gov\.in\/\S+\.pdf$/i.test(url)) return;
    const noticeNo = `${+no[1]}/${no[2]}`;
    if (!out.some((o) => o.noticeNo === noticeNo)) out.push({ noticeNo, url });
  });
  return out;
}

// ------------------------------------------------------------------ an advertisement

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** "Fourteen", "Twenty-One", "One Hundred and Five", "12". Null when any word is not a number. */
export function parseCount(words: string): number | null {
  if (/^\d+$/.test(words.trim())) return +words;
  let total = 0;
  for (const w of words.toLowerCase().split(/[\s-]+/).filter((x) => x && x !== 'and')) {
    if (ONES.includes(w)) total += ONES.indexOf(w);
    else if (TENS.includes(w)) total += (TENS.indexOf(w) + 2) * 10;
    else if (w === 'hundred' && total) total *= 100;
    else return null;
  }
  return total || null;
}

const BODY = /^(.+?),? (?:in|under) (?:the )?((?:(?!\bin\b)[^,])*?\b(?:Department|Ministry|Directorate|Railway Board|Office|Organi[sz]ation|Commission|Institute|Government|Administration|Bureau|Council|Survey|Hospital|Centre|Authority|College|Board)\b.*)$/i;

function parseAge(section: string): AgeLimits | null {
  const limits: Record<string, number> = {};
  for (const m of section.matchAll(/(\d{2}) years for ((?:(?:UR|EWS|EWSs?|OBC|SC|ST|URs)(?:\s*(?:\/|,|and|&)\s*)?)+)/gi)) {
    for (const c of m[2].match(/UR|EWS|OBC|SC|ST/gi) ?? []) limits[c.toUpperCase()] = +m[1];
  }
  if (!Object.keys(limits).length) return null;
  const extra = /up\s?to (\d{1,2}) years for PwBD/i.exec(section);
  return { limits, extraForDisability: extra ? +extra[1] : null };
}

const QUALIFICATIONS: [string, RegExp][] = [
  ['Doctorate', /\bdoctorate\b|\bph\.? ?d\b/i],
  ['Medical degree', /\bM\.?B\.?B\.?S\b/i],
  ['Veterinary degree', /\bveterinary qualification\b|\bveterinary science\b/i],
  ['Law degree', /\bdegree in law\b|\bLL\.? ?[BM]\b|\bbachelor of laws?\b/i],
  ['Engineering degree', /\b(?:degree|bachelor[’']?s?)[^.;]{0,40}\bengineering\b|\bB\.? ?Tech\b/i],
  ['Master’s degree', /\bmaster[’']?s?\b|\bpost[ -]?graduate degree\b|\bM\.? ?Sc\b/i],
  ['Bachelor’s degree', /\bbachelor[’']?s? degree\b|\bB\.? ?Sc\b|\bgraduation\b/i],
  ['Diploma', /\bdiploma\b/i],
];

/** The kinds of qualification the essential section names. A pointer for browsing, never a verdict. */
export const namedQualifications = (section: string) => QUALIFICATIONS.filter(([, re]) => re.test(section)).map(([name]) => name);

export function parseAdvert(raw: string): UpscAdvert {
  const text = squash(raw);
  const posts: UpscVacancy[] = [];
  const heads = [...text.matchAll(/\(Vacancy No\.? ?(\d{8,14})\) ([A-Za-z0-9 -]{2,60}?) vacanc(?:y|ies) for the posts? of (.{3,400}?)\. (?=[A-Z*(])/g)];
  heads.forEach((m, i) => {
    const part = text.slice(m.index, heads[i + 1]?.index ?? text.length);
    const cut = (from: RegExp, to: RegExp) => {
      const a = from.exec(part);
      if (!a) return '';
      const rest = part.slice(a.index + a[0].length);
      const b = to.exec(rest);
      return rest.slice(0, b ? b.index : 1500);
    };
    const named = BODY.exec(m[3]);
    posts.push({
      number: m[1],
      title: (named?.[1] ?? m[3]).trim(),
      organisation: named?.[2].trim() ?? null,
      vacancies: parseCount(m[2]),
      payLevel: /Level ?- ?(\d{1,2}[A-Z]?)/i.exec(cut(/PAY SCALE ?:/, /\bAGE ?:/))?.[1] ?? null,
      ageLimits: parseAge(cut(/\bAGE ?:/, /ESSENTIAL QUALIFICATION/)),
      qualifications: namedQualifications(cut(/ESSENTIAL QUALIFICATIONS? ?:/, /\bDESIRABLE\b|\bDUTIES ?:|\bNOTE ?[:-]/)),
    });
  });

  const close = /(\d{2})(\d{2}) ?HRS\.? ON (\d{1,2})[-./](\d{1,2})[-./](\d{4})/i.exec(text);
  const open = /SHALL OPEN FROM (.{8,40}?) AND CLOSE/i.exec(text);
  const fee = /pay a fee of Rs\.? ?(\d{1,5})/i.exec(text);
  return {
    opensAt: open ? parseNamedDate(open[1]) : null,
    closesAt: close ? indiaTime(+close[5], +close[4], +close[3], +close[1], +close[2]) : null,
    feeRupees: fee ? +fee[1] : null,
    feeExempt: fee && /No fee for SC\/ST\/PwBD\/Women/i.test(text) ? 'SC, ST, PwBD and women' : null,
    posts,
  };
}

/** The text of a notice. Runs without evaluating anything from the file. */
export async function pdfText(data: Uint8Array): Promise<string> {
  // An ES module; Node loads it with require.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getDocumentProxy, extractText } = require('unpdf') as { getDocumentProxy: (d: Uint8Array, o?: object) => Promise<any>; extractText: (d: any, o: { mergePages: true }) => Promise<{ text: string }> };
  const doc = await getDocumentProxy(new Uint8Array(data), { isEvalSupported: false, verbosity: 0 });
  try {
    if (doc.numPages > 200) throw new Error('too many pages');
    return (await extractText(doc, { mergePages: true })).text;
  } finally {
    await doc.destroy?.();
  }
}

// ------------------------------------------------------------------ examinations

/** The examinations table. The page only carries the first nine rows of the list, newest first; rows we saw earlier are kept. */
export function parseExams(html: string): UpscExam[] {
  const $ = cheerio.load(html);
  const out: UpscExam[] = [];
  $('table tr').each((_, tr) => {
    const cells = $(tr).children('td');
    const href = cells.first().find('a[href*="/active-examinations/"]').attr('href') ?? '';
    const slug = /\/active-examinations\/([a-z0-9-]+)\/?$/i.exec(href)?.[1];
    const title = squash(cells.first().text());
    if (!slug || !title || cells.length < 4 || out.some((e) => e.slug === slug)) return;
    const notice = squash(cells.eq(1).text());
    out.push({
      slug,
      title,
      noticeNo: /\d/.test(notice) ? notice : null,
      examDate: parseNamedDate(cells.eq(2).text()),
      closesAt: parseNamedDate(cells.eq(3).text(), 23, 59),
      departmental: /\bLDCE\b|limited departmental/i.test(title),
      url: `${UPSC_EXAMS}${slug}/`,
    });
  });
  return out;
}
