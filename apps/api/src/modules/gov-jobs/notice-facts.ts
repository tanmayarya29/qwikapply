import { indiaTime, namedQualifications, parseCount, parseNamedDate, type AgeLimits } from './upsc';

export interface NoticeFacts {
  opensAt: Date | null;
  closesAt: Date | null;
  noticeNo: string | null;
  vacancies: number | null;
  ageLimits: AgeLimits | null;
  qualifications: string[];
  feeRupees: number | null;
  feeExempt: string | null;
}

/** "24/12/2026", "24-12-2026 05:00 PM", "24/12/2026 at 10:00 AM" or "23/01/2027 @ 17.00 hrs", day first. */
export function parseNumericDate(text: string, defaultHour = 0, defaultMinute = 0): Date | null {
  const m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b(?:\s*(?:at|@|\()?\s*(\d{1,2})[:.](\d{2})\s*([ap]m|hrs)\b)?/i.exec(text);
  if (!m) return null;
  if (!m[4]) return indiaTime(+m[3], +m[2], +m[1], defaultHour, defaultMinute);
  const half = m[6].toLowerCase();
  return indiaTime(+m[3], +m[2], +m[1], half === 'hrs' ? +m[4] : (+m[4] % 12) + (half === 'pm' ? 12 : 0), +m[5]);
}

const day = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
const only = (values: number[]) => (new Set(values).size === 1 ? values[0] : null);
const numbers = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => +m[1]);

/** "1 August 2027", "August 1, 2027", "Aug. 1, 2027" or "23/01/2027". */
function anyDate(text: string): Date | null {
  const us = /^\s*([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/i.exec(text);
  return us ? parseNamedDate(`${us[2]} ${us[1]} ${us[3]}`) : /^\s*\d{1,2}[/.-]/.test(text) ? parseNumericDate(text) : parseNamedDate(text.slice(0, 24));
}

/**
 * The age limit, only when the notice gives a single one for everybody and says what OBC and SC/ST candidates get. A
 * notice with a limit for each post, or with wording we do not know, gives null: the user is sent to the notice instead.
 */
export function parseAges(text: string): AgeLimits | null {
  // State Bank's table. It writes a range for each post in some notices, and then none of them is for everybody.
  const range = [...text.matchAll(/\bage ?: ?(\d{2}) ?[-–] ?(\d{2}) years/gi), ...text.matchAll(/\bmin(?:imum)?\.? ?[:–-] ?(\d{2})(?: years)? max(?:imum)?\.? ?[:–-] ?(\d{2})\b/gi)];
  if (range.length && (/\bmin max\b/i.test(text) || new Set(range.map((m) => `${m[1]}-${m[2]}`)).size > 1)) return null;
  const general = only([
    ...numbers(text, /not (?:have )?(?:attained|completed) (?:the age of )?(\d{2}) years/gi),
    ...numbers(text, /\b(?:UR|unreserved)(?: ?\/ ?EWS)? category (?:is|[-–—]) ?(\d{2}) years/gi),
    ...numbers(text, /\bage limit is (\d{2}) ?(?:yrs|years)/gi),
    ...numbers(text, /\bgeneral category ?[-–—:]+ ?(\d{2}) ?years/gi),
    ...range.map((m) => +m[2]),
    ...numbers(text, /\b(\d{2}) years (?:as on\b|\(candidates born before\b|for candidates having\b)/gi),
  ]);
  if (general === null) return null;

  const limits: Record<string, number> = { UR: general, EWS: general };
  const both = /relaxable by (\w+) years for OBC(?:-NCL)? and by (\w+) years for SC\/ST/i.exec(text);
  const obcStated = only([...numbers(text, /\bOBC ?\([^)]*\) ?[-–—:]+ ?(\d{2}) ?years/gi), ...numbers(text, /\bOBC ?(?:\([^)]*\) ?)?category ?[-–—] ?(\d{2}) years/gi)]);
  const reservedStated = only([...numbers(text, /\bSC ?\/ ?ST ?[-–—:]+ ?(\d{2}) ?years/gi), ...numbers(text, /\bSC(?: ?\/ ?ST)? category ?[-–—] ?(\d{2}) years/gi)]);
  // "by 13 years for OBC" is the total for OBC candidates with a disability, so a number after "by" is not taken here.
  const obcMore = both ? parseCount(both[1]) : only([
    ...numbers(text, /\bOBC candidates ?: ?upper age limit relaxed by (\d{1,2}) years/gi),
    ...numbers(text, /\bOBC ?\([^)]*\) ?: ?[-–—]+ ?by (\d{1,2}) years/gi),
    ...numbers(text, /(?<!\bby )\b(\d{1,2}) years for OBC\b/gi),
    ...numbers(text, /\b(\d{1,2}) years in case of OBC\b/gi),
    ...numbers(text, /\bOther Backward Classes \(OBC\) \(Non-Creamy Layer\) (\d{1,2}) b\)/gi),
  ]);
  const reservedMore = both ? parseCount(both[2]) : only([
    ...numbers(text, /\bSC ?\/ ?ST candidates ?: ?upper age limit relaxed by (\d{1,2}) years/gi),
    ...numbers(text, /\bSC ?\/ ?ST ?: ?[-–—]+ ?by (\d{1,2}) years/gi),
    ...numbers(text, /(?<!\bby )\b(\d{1,2}) years for SC ?\/ ?ST\b/gi),
    ...numbers(text, /\b(\d{1,2}) years in case of SC ?\/ ?ST\b/gi),
    ...numbers(text, /\bScheduled Tribes \(SC ?\/ ?ST\) (\d{1,2}) c\)/gi),
  ]);
  const obc = obcStated ?? (obcMore === null ? null : general + obcMore);
  const reserved = reservedStated ?? (reservedMore === null ? null : general + reservedMore);
  if (obc === null || reserved === null) return null; // a wrong "too old" is worse than none
  Object.assign(limits, { OBC: obc, SC: reserved, ST: reserved });

  const on = [...text.matchAll(/\bage\^? (?:criteria |limit |\(in years\) )?(?:is \d{2} ?(?:yrs|years)\.? )?\(?(?:age )?as on (.{8,24})/ig)].map((m) => anyDate(m[1])).find((d) => d !== null);
  const asOn = /\b\d{2} years (?:of age )?as on (.{8,24})/i.exec(text) ?? /\bage, etc\., as on (.{8,24})/i.exec(text);
  const bornBefore = /\bcandidates born before (\d{1,2}[/.-]\d{1,2}[/.-])(\d{4})/i.exec(text);
  const onDate = on ? on : asOn ? anyDate(asOn[1]) : bornBefore ? parseNumericDate(`${bornBefore[1]}${+bornBefore[2] + general}`) : null;
  return {
    limits,
    extraForDisability: only([...numbers(text, /- PwBD \(UR ?\/ ?EWS\) (\d{1,2})\b/gi), ...numbers(text, /\bdisabilities candidates ?: ?[-–—]* ?by (\d{1,2}) years for general\b/gi), ...numbers(text, /\bdisabilit(?:y|ies)\b[^.;:]{0,120}?(?:: ?upper age limit relaxed by|age relaxation of) (\d{1,2}) years/gi)]),
    minimum: only([...range.map((m) => +m[1]), ...numbers(text, /(?<!\bnot (?:have )?)completed (\d{2}) years of age/gi), ...numbers(text, /minimum age limit ?(?:\([^)]*\))? ?[-–—:]+ ?(\d{2}) years/gi)]),
    ...(onDate ? { on: day(onDate) } : {}),
    ...(/not (?:have )?(?:attained|completed) (?:the age of )?\d{2} years/i.test(text) ? { under: true } : {}),
  };
}

const SCHOOL: [string, RegExp][] = [
  ['CA or CMA', /\bCA ?\/ ?CMA\b/],
  ['ITI', /\bI\.?T\.?I\b/],
  ['12th pass', /\b12th\b(?! ?pay)|\bclass XII\b|\bhigher secondary\b/i],
  ['10th pass', /\bmatriculation\b|\b10th (?:class|pass|standard)\b|\bSSLC\b/i],
];

/** The first date in either style. */
const firstDate = (text: string, hour = 0, minute = 0) => {
  const numeric = text.search(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/);
  const named = text.search(/\b\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}\.?,?\s+\d{4}\b/i);
  return numeric >= 0 && (named < 0 || numeric < named) ? parseNumericDate(text, hour, minute) : parseNamedDate(text, hour, minute);
};

/** Reads the wording these recruiters use. Whatever is not found with certainty stays empty. */
export function parseNotice(raw: string): NoticeFacts {
  const text = raw.replace(/\s+/g, ' ').replace(/\b(\d{1,2}\.\d{1,2}\.) (20\d{2})\b/g, '$1$2');
  const after = (re: RegExp, length: number) => {
    const m = re.exec(text);
    return m ? text.slice(m.index + m[0].length, m.index + m[0].length + length) : '';
  };
  /** The date that follows these words. Notices often use the words once in a sentence before the table that has the date. */
  const dateAfter = (re: RegExp, length: number, hour = 0, minute = 0) => {
    for (const m of text.matchAll(new RegExp(re, 'gi'))) {
      const date = firstDate(text.slice(m.index + m[0].length, m.index + m[0].length + length), hour, minute);
      if (date) return date;
    }
    return null;
  };
  const qualification = after(/\b(?:essential qualifications? ?:|educational qualifications? ?:|qualifying degree ?:)/i, 700) || (/\bfull[ -]time (?:regular )?(?:bachelor|degree|diploma)[^.;]{0,200}/i.exec(text)?.[0] ?? '')
    || after(/\bbasic qualification ?:? ?(?:\(as on [\d./]+\) ?)?mandatory ?:/i, 400).split(/\b(?:preferred|preferable|desirable)\b/i)[0]
    || after(/\bqualification ?: (?=A\. )/i, 500).split(/\bAll above qualification/i)[0] // lettered alternatives
    || [...text.matchAll(/\b\d\) qualification ?:(.{0,300})/gi)].map((m) => m[1]).join(' '); // a numbered list of alternatives
  const fee = /application fee(?: \(non-refundable\))? (?:is|of) (?:₹|Rs\.?) ?([\d,]{2,6})/i.exec(text) ??
    /\bfee payable ?: ?(?:₹|Rs\.?) ?([\d,]{2,6})/i.exec(text) ??
    /processing fee of (?:₹|Rs\.?) ?([\d,]{2,6})/i.exec(text) ??
    /\bapplication fees and intimation charges \(non- ?refundable\) is (?:₹|Rs\.?)? ?([\d,]{2,6})\/-/i.exec(text) ??
    /\bUR ?\/ ?EWS ?\/ ?OBC (?:(?:₹|Rs\.?) ?\d+ ){2}\+ ?GST (?:₹|Rs\.?) ?([\d,]{2,6})/i.exec(text); // the last is BHEL's total
  const free = /No fee is required to be paid by ([A-Za-z/, ]{2,60}?) (?:applicants|candidates)/i.exec(text) ?? /\bno fees ?\/ ?intimation charges for ([A-Za-z/ ]{2,40}?) candidates/i.exec(text) ?? /((?:[A-Za-z-]+\/)+[A-Za-z-]+) (?:candidates )?are exempted/.exec(text);
  const sscFree = /\bWomen candidates and candidates belonging to Scheduled Castes ?\(SC\), Scheduled Tribes ?\(ST\) and Ex-Servicemen eligible for reservation are exempted/i.test(text);
  const notRequired = /\b(SC\/ST\/[A-Za-z/ -]{2,60}?) (?:candidates|category) are not required to pay/i.exec(text);
  const seats = [...text.matchAll(/\bagainst ([\d,]{1,7}) (?:slots|vacancies|posts)\b|\brecruitment of ([\d,]{1,7})\*? (?!posts\b)[A-Z]|\b(\d{1,5}) positions of\b|\bnumber of vacancies ?: ?(\d{1,5})\b/gi)].map((m) => +(m[1] ?? m[2] ?? m[3] ?? m[4]).replace(/,/g, ''));
  // Rows of "SC ST OBC EWS UR Total" that add up, or the last row when it gives the sum of several posts.
  const rows = /SC ST OBC EWS UR Total\b/i.test(text)
    ? [...text.matchAll(/(?<![\d.])(?=(Total )?(\d{1,4}) (\d{1,4}) (\d{1,4}) (\d{1,4}) (\d{1,4}) (\d{1,5})\b)/gi)].filter((m) => +m[2] + +m[3] + +m[4] + +m[5] + +m[6] === +m[7]) : [];
  const totals = rows.filter((m) => m[1]);
  return {
    opensAt: dateAfter(/\bopening date(?: and time)?/, 40)
      ?? dateAfter(/\b(?:opening|commencement) of (?:on-?line )?(?:submission|registration) of (?:on-?line )?applications?\b/, 40)
      ?? dateAfter(/\bof (?:start|opening) of online application\b/, 30)
      ?? dateAfter(/\bdates for submission of online applications\b/, 30),
    closesAt: dateAfter(/\bclosing date and time/, 40, 23, 59)
      ?? dateAfter(/\bclosing of (?:on-?line )?(?:submission|registration) of (?:on-?line )?applications?\b/, 40, 23, 59)
      // A table can run its two dates together after both headings: the second is the closing one.
      ?? dateAfter(/\bof closing of online application(?: \d{1,2}[/.-]\d{1,2}[/.-]\d{4}(?= \d{1,2}[/.-]\d))?/, 45, 23, 59)
      ?? dateAfter(/\blast date (?:and time )?for receipt of (?:online )?applications?\b/, 60, 23, 59)
      ?? dateAfter(/\blast date (?:for|of) submission of (?:on-?line )?applications?\b/, 40, 23, 59)
      ?? dateAfter(/\bso as to reach on or before\b/, 30, 23, 59)
      ?? dateAfter(/\bby e-?mail\b.{0,140}?\bon or before\b/, 30, 23, 59)
      // "send it by 26.12.2026" in Hindi. The word for "by" alone also follows the day the age is counted on.
      ?? parseNumericDate(/(\d{1,2}[/.-]\d{1,2}[/.-]\d{4}) तक भेज/.exec(text)?.[1] ?? '', 23, 59)
      // Walk-in posts take nobody after the interview day.
      ?? dateAfter(/\bwalk-in for personal interview on\b/, 40, 23, 59)
      ?? dateAfter(/\breport for interviews from [\d./-]+ to\b/, 20, 23, 59),
    noticeNo: /\bnotification no\.? ?([A-Z0-9][A-Z0-9/-]{4,40}\d)\b/i.exec(text)?.[1] ?? null,
    vacancies: only(seats) ?? only((totals.length ? totals : rows).map((m) => +m[7])),
    ageLimits: parseAges(text),
    qualifications: [...namedQualifications(qualification), ...SCHOOL.filter(([, re]) => re.test(qualification)).map(([name]) => name)],
    feeRupees: fee ? +fee[1].replace(/,/g, '') : null,
    feeExempt: fee && sscFree ? 'women, SC, ST and eligible ex-servicemen' : fee && notRequired ? notRequired[1].replace(/ category/gi, '').replace(/ExSM|Ex-Serviceman/i, 'ex-servicemen').replace(/Female/i, 'women').split('/').join(', ') : fee && free ? free[1].replace(/PwBD/i, 'PwBD').split('/').map((s) => (s === 'Women' ? 'women' : s.trim())).join(', ') : null,
  };
}
