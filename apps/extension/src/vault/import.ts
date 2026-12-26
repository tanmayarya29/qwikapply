import { loginOrigin } from './sites';

/** A login read from another password manager's file. Lives in the logins page only, until the user picks it. */
export interface ImportedLogin {
  origin: string;
  username: string;
  password: string;
  /** Looks like a careers site, so it is ticked for the user. A guess from the address, made in the browser. */
  job: boolean;
}

/** Quoted cells may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') cell += s[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some(Boolean));
}

const JOB_HOSTS =
  /(^|\.)(myworkdayjobs|myworkdaysite|icims|taleo|successfactors|smartrecruiters|workable|ashbyhq|oraclecloud|brassring|jobvite|bamboohr|eightfold|avature|phenompeople|recruitee|teamtailor|darwinbox|zohorecruit)\.[a-z.]+$/;
const JOB_WORD = /(^|[./_-])(careers?|jobs?|recruit(ing|ment)?|talent|hiring|candidates?|applicants?)($|[./_-])/;

export const looksLikeJobSite = (url: string): boolean => {
  const u = new URL(url);
  return JOB_HOSTS.test(u.hostname) || JOB_WORD.test(u.hostname) || JOB_WORD.test(u.pathname.toLowerCase());
};

/** Chrome's export: name,url,username,password,note. Edge, Brave and our own export have the same columns. */
export function readLogins(text: string): { logins: ImportedLogin[]; skipped: number } {
  const [head, ...rows] = parseCsv(text);
  const at = (name: string) => (head ?? []).findIndex((h) => h.trim().toLowerCase() === name);
  const [url, user, pass] = [at('url'), at('username'), at('password')];
  if (url < 0 || user < 0 || pass < 0) throw new Error('This is not a password file from Chrome. Export it from Chrome’s Password Manager and choose that file.');

  const found = new Map<string, ImportedLogin>();
  let skipped = 0;
  for (const r of rows) {
    const origin = loginOrigin(r[url]);
    const [username, password] = [r[user]?.trim() ?? '', r[pass] ?? ''];
    if (!origin || !username || !password) {
      skipped++;
      continue;
    }
    // Chrome keeps one entry per sign-in page, so a site can come up more than once with the same login.
    const key = `${origin}\n${username}\n${password}`;
    const job = looksLikeJobSite(r[url]!) || !!found.get(key)?.job;
    found.set(key, { origin, username, password, job });
  }
  const logins = [...found.values()].sort((a, b) => Number(b.job) - Number(a.job) || a.origin.localeCompare(b.origin));
  return { logins, skipped };
}

/** Ticked at first: careers sites with one login in the file and none saved here. Anything else is the user's choice. */
export function preTicked(logins: ImportedLogin[], saved: string[]): boolean[] {
  return logins.map((l) => l.job && !saved.includes(l.origin) && logins.filter((x) => x.origin === l.origin).length === 1);
}
