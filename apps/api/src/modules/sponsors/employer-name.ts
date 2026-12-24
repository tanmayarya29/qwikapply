/** Words that say what kind of company it is or where its branch sits, not who it is. Removed from the end of a name. */
const TAIL = new Set(
  ('ltd limited plc llp llc lp inc incorporated corp corporation co company bv nv gmbh ag se sa sas sarl srl spa ab as aps oy pty pte pvt private ' +
    'holding holdings group uk gb us usa america americas europe emea eu netherlands nederland canada international global services operations').split(' '),
);

/**
 * One name in the form used to compare it with another: "Monzo Bank Ltd." and "MONZO BANK LIMITED" are the same.
 * Names must then be equal; part of a name is never enough, because many firms share a first word.
 */
export function employerKey(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ');
  while (words.length > 1 && (TAIL.has(words[words.length - 1]) || words[words.length - 1] === 'and')) words.pop();
  return words.join(' ');
}

/** A register entry can hold two names: "Acme Holdings Ltd t/a Rocket". */
export function employerKeys(name: string): string[] {
  return [...new Set(name.split(/\s+(?:t\/a|trading as|d\/b\/a|dba)\s+/i).map(employerKey).filter((k) => k.length > 1))];
}
