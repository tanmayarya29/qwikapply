import { type CompanyKeys, companyKeys } from './company-names';

export interface ConnectionRow {
  name: string;
  profileUrl: string;
  company: string | null;
  position: string | null;
  connectedOn: Date | null;
  companyKey: string | null;
  companyCore: string | null;
}

export class NotAConnectionsFile extends Error {}

/** Quoted fields may hold commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field);
    if (row.some((f) => f.trim())) rows.push(row);
    row = [];
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"' && !field) quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
  }
  if (field || row.length) endRow();
  return rows;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function exportDate(text: string): Date | null {
  const m = /^(\d{1,2}) ([a-z]{3})[a-z]* (\d{4})$/i.exec(text.trim());
  const month = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
  return m && month >= 0 ? new Date(Date.UTC(Number(m[3]), month, Number(m[1]))) : null;
}

const PROFILE = /^https:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[^\s/?#]+/i;
const clean = (s: string | undefined, max: number) => s?.replace(/\s+/g, ' ').trim().slice(0, max) || null;

/** LinkedIn's Connections.csv: a few lines of notes, then the table. Its email addresses are left out on purpose. */
export function readConnections(text: string): ConnectionRow[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  const start = rows.findIndex((r) => {
    const names = r.map((c) => c.trim().toLowerCase());
    return ['first name', 'url', 'company'].every((n) => names.includes(n));
  });
  if (start < 0) throw new NotAConnectionsFile();
  const header = rows[start].map((c) => c.trim().toLowerCase());
  const at = (name: string) => header.indexOf(name);
  const [first, last, url, company, position, date] = ['first name', 'last name', 'url', 'company', 'position', 'connected on'].map(at);

  const people = new Map<string, ConnectionRow>();
  for (const r of rows.slice(start + 1)) {
    const profileUrl = PROFILE.exec(r[url]?.trim() ?? '')?.[0];
    const name = clean(`${r[first] ?? ''} ${r[last] ?? ''}`, 200);
    // People who left LinkedIn stay in the file as empty lines.
    if (!profileUrl || !name) continue;
    const companyName = clean(r[company], 200);
    const keys: CompanyKeys | null = companyKeys(companyName);
    people.set(profileUrl, {
      name,
      profileUrl,
      company: companyName,
      position: clean(r[position], 200),
      connectedOn: exportDate(r[date] ?? ''),
      companyKey: keys?.key ?? null,
      companyCore: keys?.core ?? null,
    });
  }
  return [...people.values()];
}
