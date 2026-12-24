/**
 * Turns an uploaded resume into text a person would recognise: lines in reading order, words kept apart, side columns
 * read one after the other, and the addresses hidden behind links ("LinkedIn", "Portfolio") kept.
 */
import * as cheerio from 'cheerio';

export interface ResumeLink {
  url: string;
  /** The words the link sits on; '' when unknown. */
  text: string;
  /** Near the top of the first page, among the contact details. */
  top?: boolean;
}
export interface ResumeFileText {
  text: string;
  links: ResumeLink[];
  /** The line in the largest type on the first page, usually the person's name. */
  largest: string;
}

/** One run of text on a page; y grows upwards, as in PDF. */
export interface Run {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Segment {
  text: string;
  x0: number;
  x1: number;
  y: number;
  h: number;
}

const MAX_PAGES = 15;

/** Runs on the same baseline, joined into segments; a wide gap (a right-aligned date, another column) starts a new one. */
export function toSegments(runs: Run[]): Segment[] {
  const rows: Run[][] = [];
  for (const r of [...runs].sort((a, b) => b.y - a.y)) {
    const row = rows.find((x) => Math.abs(x[0].y - r.y) <= 0.4 * Math.min(x[0].h, r.h));
    if (row) row.push(r);
    else rows.push([r]);
  }
  const out: Segment[] = [];
  for (const row of rows) {
    let cur: Segment | null = null;
    for (const r of row.sort((a, b) => a.x - b.x)) {
      const gap: number = cur ? r.x - cur.x1 : 0;
      const size = Math.max(r.h, 1);
      if (cur && gap < 1.8 * size) {
        cur.text += (gap > 0.16 * size && !/\s$/.test(cur.text) && !/^\s/.test(r.str) ? ' ' : '') + r.str;
        cur.x1 = Math.max(cur.x1, r.x + r.w);
        cur.h = Math.max(cur.h, r.h);
      } else {
        cur = { text: r.str, x0: r.x, x1: r.x + r.w, y: row[0].y, h: r.h };
        out.push(cur);
      }
    }
  }
  return out.map((s) => ({ ...s, text: s.text.replace(/\s+/g, ' ').trim() })).filter((s) => s.text);
}

/** Where a second column starts, or null for an ordinary page. Right-aligned dates are not a column. */
function columnStart(segs: Segment[]): number | null {
  if (segs.length < 16) return null;
  const left = Math.min(...segs.map((s) => s.x0));
  const width = Math.max(...segs.map((s) => s.x1)) - left;
  const at = new Map<number, Segment[]>();
  for (const s of segs) {
    if (s.x0 < left + 0.22 * width) continue;
    const key = [...at.keys()].find((k) => Math.abs(k - s.x0) <= 3) ?? s.x0;
    at.set(key, [...(at.get(key) ?? []), s]);
  }
  for (const [x, starts] of [...at].sort((a, b) => b[1].length - a[1].length)) {
    if (starts.length < 7) break;
    const top = Math.max(...starts.map((s) => s.y));
    const right = segs.filter((s) => s.x0 >= x - 3);
    const leftSide = segs.filter((s) => s.x0 < x - 3 && s.y <= top + 2);
    const crossing = leftSide.filter((s) => s.x1 > x);
    if (leftSide.length < 6 || crossing.length > 0.12 * leftSide.length) continue;
    // Dates or labels in a narrow left column belong to the text beside them: read those row by row.
    const paired = leftSide.filter((s) => right.some((r) => Math.abs(r.y - s.y) <= 1.5)).length;
    if (paired > 0.7 * leftSide.length) continue;
    return x;
  }
  return null;
}

/** The page's lines in reading order. Parts of one line far apart are separated by a tab. */
export function toLines(runs: Run[]): string[] {
  const segs = toSegments(runs);
  const split = columnStart(segs);
  const read = (list: Segment[]) => {
    const lines: { y: number; h: number; parts: Segment[] }[] = [];
    for (const s of [...list].sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - s.y) <= 0.4 * Math.min(last.h, s.h)) last.parts.push(s);
      else lines.push({ y: s.y, h: s.h, parts: [s] });
    }
    return lines.map((l) => l.parts.sort((a, b) => a.x0 - b.x0).map((p) => p.text).join('\t'));
  };
  if (split === null) return read(segs);
  const right = segs.filter((s) => s.x0 >= split - 3);
  const top = Math.max(...right.map((s) => s.y));
  const wide = segs.filter((s) => s.x0 < split - 3 && s.x1 > split && s.y >= top - 1);
  const rest = segs.filter((s) => s.x0 < split - 3 && !wide.includes(s));
  return [...read(wide), ...read(rest), '', ...read(right)];
}

/** The words of a run that lie between two positions, taking letters as equally wide. */
function wordsWithin(r: Run, x0: number, x1: number): string {
  const per = r.w / Math.max(r.str.length, 1);
  return [...r.str.matchAll(/[^\s|•·]+/g)].filter((m) => { const mid = r.x + (m.index + m[0].length / 2) * per; return mid >= x0 - 1 && mid <= x1 + 1; }).map((m) => m[0]).join(' ');
}

const safeUrl = (u: unknown): u is string => typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= 500;

export async function readPdf(data: Uint8Array): Promise<ResumeFileText> {
  // An ES module; Node loads it with require.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { getDocumentProxy } = require('unpdf') as { getDocumentProxy: (data: Uint8Array, options?: object) => Promise<any> };
  // A copy: the reader takes over the memory it is given.
  const doc = await getDocumentProxy(new Uint8Array(data), { isEvalSupported: false, verbosity: 0 });
  const lines: string[] = [];
  const links: ResumeLink[] = [];
  let largest = '';
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const { items } = (await page.getTextContent()) as { items: any[] };
      const runs: Run[] = items
        .filter((i) => typeof i.str === 'string' && i.str.trim() && Math.abs(i.transform[1]) < 0.01)
        .map((i) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height || Math.abs(i.transform[3]) || 10 }));
      if (n === 1 && runs.length) {
        const max = Math.max(...runs.map((r) => r.h));
        largest = toSegments(runs.filter((r) => r.h >= 0.92 * max)).map((s) => s.text).slice(0, 3).join(' ');
      }
      if (n > 1) lines.push('');
      lines.push(...toLines(runs));
      for (const a of (await page.getAnnotations()) as any[]) {
        const url = a.url ?? a.unsafeUrl;
        if (!safeUrl(url)) continue;
        const [x0, y0, x1, y1] = a.rect;
        const text = runs.filter((r) => r.y >= y0 - 2 && r.y <= y1 + 2).map((r) => wordsWithin(r, x0, x1)).filter(Boolean).join(' ');
        const top = n === 1 && y0 > page.view[1] + 0.78 * (page.view[3] - page.view[1]);
        if (!links.some((l) => l.url === url)) links.push({ url, text, top });
      }
    }
  } finally {
    await doc.loadingTask?.destroy?.();
  }
  return { text: tidy(lines.join('\n')), links, largest };
}

export async function readDocx(buffer: Buffer): Promise<ResumeFileText> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mammoth = require('mammoth');
  const { value: html } = await mammoth.convertToHtml({ buffer });
  const $ = cheerio.load(html);
  const tag = (el: unknown) => (el as { tagName?: string }).tagName;
  const links: ResumeLink[] = $('a[href]').toArray().map((a) => ({ url: $(a).attr('href') ?? '', text: $(a).text().trim() })).filter((l) => safeUrl(l.url));
  $('br').replaceWith('\n');
  const lines: string[] = [];
  // A list item keeps its bullet, and the cells of a table row stay on one line.
  $('p, li, h1, h2, h3, h4, h5, h6, tr').each((_, el) => {
    if (tag(el) !== 'tr' && $(el).closest('tr').length) return;
    if (tag(el) === 'p' && $(el).closest('li').length) return;
    if (tag(el) === 'tr') {
      const cells = $(el).children().toArray().map((c) => $(c).find('p, li').toArray().map((p) => (tag(p) === 'li' ? '• ' : '') + $(p).text().trim()).filter(Boolean));
      // A layout table holds whole columns in its cells; a data table one line in each.
      if (cells.every((c) => c.length <= 1)) lines.push(cells.flat().join('\t'));
      else cells.forEach((c) => lines.push(...c, ''));
      return;
    }
    const own = $(el).clone();
    own.children('ul, ol').remove();
    lines.push((tag(el) === 'li' ? '• ' : '') + own.text().trim());
  });
  return { text: tidy(lines.join('\n')), links, largest: '' };
}

/** Ligatures and soft hyphens from PDFs, icon-font leftovers, and spaced-out headings ("S K I L L S"). */
export function tidy(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\ufb00-\ufb04]/g, (c) => ['ff', 'fi', 'fl', 'ffi', 'ffl'][c.charCodeAt(0) - 0xfb00])
    .replace(/[\u00ad\u200b-\u200f\ufeff\ue000-\uf8ff]/g, '')
    .replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ')
    .split('\n')
    .map((l) => {
      const t = l.replace(/ {2,}/g, ' ').trim();
      return /^(?:\p{Lu} ){3,}\p{Lu}$/u.test(t) ? t.replace(/ /g, '') : t;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
