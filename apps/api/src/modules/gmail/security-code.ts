/** Pure helpers for reading ATS security codes out of email text. Never log inputs or outputs of these. */

const PHRASE = /(?:security|verification)\s+code/gi;
const TOKEN = /(?<![A-Za-z0-9])[A-Za-z0-9]{8}(?![A-Za-z0-9])/g;

/** Strip tags/entities so HTML-only emails read like text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(?:style|script)[\s\S]*?<\/(?:style|script)>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h\d|td)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ');
}

/**
 * Whether an 8-char token plausibly is a generated code rather than a word, date or order number:
 * it mixes letters and digits, or mixes upper/lower case beyond a leading capital ("Security" is not a code).
 */
function looksLikeCode(tok: string, strictDigitsOk: boolean): boolean {
  const hasDigit = /\d/.test(tok);
  const hasLetter = /[A-Za-z]/.test(tok);
  if (hasDigit && hasLetter) return true;
  if (hasDigit) return strictDigitsOk; // all digits: only when it directly follows "security code"
  const body = tok.slice(1);
  return /[a-z]/.test(tok) && /[A-Z]/.test(body); // all letters: needs an interior capital
}

/**
 * Extracts the 8-character security code from an email's subject + body. The code must appear shortly after the
 * words "security code" / "verification code" (alphanumeric, case preserved), or alone on its own line when such a
 * phrase appears elsewhere in the email. Returns null when nothing plausible is found.
 */
export function extractSecurityCode(subject: string, body: string): string | null {
  const text = `${subject}\n${/<\w+[^>]*>/.test(body) ? htmlToText(body) : body}`;
  PHRASE.lastIndex = 0;
  let found = false;
  let m: RegExpExecArray | null;
  while ((m = PHRASE.exec(text))) {
    found = true;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 260);
    // Direct form: "security code: AbCd1234" / "security code is AbCd1234"
    const direct = /^\s*(?:is|:|-|—)?\s*:?\s*["“'`]?([A-Za-z0-9]{8})(?![A-Za-z0-9])/.exec(after);
    if (direct && looksLikeCode(direct[1], true)) return direct[1];
    // Greenhouse: "paste this code into the security code field on your application: 48291735". Often all digits.
    const labelled = /^[^.:]{0,80}:\s*([A-Za-z0-9]{8})(?![A-Za-z0-9])/.exec(after);
    if (labelled && looksLikeCode(labelled[1], true)) return labelled[1];
    TOKEN.lastIndex = 0;
    let t: RegExpExecArray | null;
    while ((t = TOKEN.exec(after))) {
      if (looksLikeCode(t[0], false)) return t[0];
    }
  }
  if (!found) return null;
  // Fallback: a token alone on its own line
  for (const line of text.split('\n')) {
    const tok = /^\s*([A-Za-z0-9]{8})\s*$/.exec(line)?.[1];
    if (tok && looksLikeCode(tok, false)) return tok;
  }
  return null;
}

/** Greenhouse's mail senders (no-reply@us.greenhouse-mail.io, no-reply@greenhouse.io, ...). */
export const GREENHOUSE_SENDER = /greenhouse/i;

/** False when the subject names another company: "Security code for your application to Acme". */
export function codeIsFor(subject: string, company: string | undefined): boolean {
  const named = /\bapplication (?:to|at|with|for) (.+?)\s*$/i.exec(subject)?.[1];
  if (!named || !company) return true;
  const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const [a, b] = [words(named), words(company)];
  return !a || !b || ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);
}
