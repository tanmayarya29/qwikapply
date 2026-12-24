/** Legal endings: "Acme Inc." and "Acme" are the same company. */
const LEGAL = new Set('inc incorporated llc llp lp ltd limited pvt private plc corp corporation co company gmbh ag se sa sas sarl srl spa bv nv ab as oy aps pte pty kk fzco fze dmcc'.split(' '));
/** Words that often tell an office or a brand apart from its parent, but can also be another company. */
const COMMON = new Set(
  'india usa us uk uae europe emea apac singapore canada germany global international worldwide group holdings technologies technology tech software solutions services systems labs lab studio studios platform platforms app hq com io ai dev official'.split(' '),
);

export interface CompanyKeys {
  key: string;
  core: string;
}

/** null when nothing is left to compare. */
export function companyKeys(name: string | null | undefined): CompanyKeys | null {
  const words = (name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, (c, i: number, s: string) => (c === '.' && /[a-z0-9]{2}$/.test(s.slice(0, i)) ? ' ' : ''))
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (words[0] === 'the' && words.length > 1) words.shift();
  while (words.length > 1 && LEGAL.has(words[words.length - 1])) words.pop();
  if (!words.length) return null;
  const core = words.slice();
  while (core.length > 1 && COMMON.has(core[core.length - 1])) core.pop();
  return { key: words.join(' '), core: core.join(' ') };
}
