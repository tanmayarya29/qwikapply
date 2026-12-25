/** The plain address of a LinkedIn post, from any of the links LinkedIn gives out. The sharer's name and tracking are dropped. */
export function canonicalPostUrl(href: string): string | null {
  let u: URL;
  try {
    u = new URL(href.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)linkedin\.com$/i.test(u.hostname)) return null;
  const path = decodeURIComponent(u.pathname);
  const m = /^\/feed\/update\/urn:li:(activity|share|ugcPost):(\d{10,25})\/?$/i.exec(path) ?? /^\/posts\/.*?-(activity|share|ugcPost)-(\d{10,25})(?:-[\w-]+)?\/?$/i.exec(path);
  if (!m) return null;
  const kind = m[1].toLowerCase() === 'ugcpost' ? 'ugcPost' : m[1].toLowerCase();
  return `https://www.linkedin.com/feed/update/urn:li:${kind}:${m[2]}/`;
}

const ROLE_END = '(?:Engineers?|Developers?|Programmers?|Architects?|Scientists?|SDE(?:[- ]?(?:[1-4]|I{1,3}))?|SDET|SRE)';
const LEVEL = '(?:\\s?[-–]?\\s?(?:[1-4]|I{1,3}|IV)\\b)?';
const WORD = '(?:[A-Z][\\w+#./-]*|of|and|&|/|-)';
const ROLE = new RegExp(`(?<![\\w@#])((?:${WORD}[ \\t]+){0,5}${ROLE_END}${LEVEL})(?!\\w)`, 'g');
/** Words that begin a sentence, not a job title. */
const NOT_TITLE = /^(?:We|We’re|We're|I|I’m|I'm|Hiring|Looking|Urgent|Urgently|Now|Join|Our|My|The|A|An|For|Position|Role|Title|Job|Opening|Openings|Hi|Hello|and|of|&|\/|-|is|are|Exciting|Opportunity|Immediate|Required|Need|Wanted|Multiple|Alert)[ \t]+/;
const NAME_WORD = "[A-Z][\\w&’'-]*(?:\\.\\w+)*";
const NAME = `(${NAME_WORD}(?:[ \\t]+(?:${NAME_WORD}|of|&)){0,3})`;
const COMPANY = [
  new RegExp(`(?:^|\\n)[ \\t]*Company(?: name)?[ \\t]*[:\\-–][ \\t]*${NAME}`, 'i'),
  new RegExp(`${NAME}[ \\t]+(?:is|are)[ \\t]+(?:now |actively |currently |urgently )?(?:hiring|looking|expanding)`),
  new RegExp(`(?:[Jj]oin(?:ing)?(?: us)?(?: at)?|[Hh]iring at|[Tt]eam at|[Rr]oles? at|[Oo]penings? at|${ROLE_END}[ \\t]+(?:at|@))[ \\t]+${NAME}`),
];
const NOT_COMPANY = /^(?:We|I|My|Our|The|This|Team|Who|Us|He|She|They|It|There|Company|LinkedIn|Everyone|Hiring|Now)$/i;

const tidy = (s: string) => s.replace(/[ \t]+/g, ' ').replace(/[\s.,:;!-]+$/, '').trim();

/** First guesses at the role and the company. The user checks both before anything is written from them. */
export function guessRole(text: string): string | null {
  // Emoji and bold "letters" are common in posts; the latter are turned into plain ones.
  for (const m of text.normalize('NFKC').matchAll(ROLE)) {
    let title = m[1];
    while (NOT_TITLE.test(title)) title = title.replace(NOT_TITLE, '');
    title = tidy(title);
    if (title.includes(' ') || /^S(?:DE|DET|RE)/.test(title)) return title.replace(/(Engineer|Developer|Programmer|Architect|Scientist)s$/, '$1').slice(0, 150);
  }
  return null;
}

export function guessCompany(text: string): string | null {
  const plain = text.normalize('NFKC');
  for (const re of COMPANY) {
    const m = re.exec(plain);
    const name = m && tidy(m[m.length - 1].replace(/^(?:We|I|And|At|The team at)\s+/, ''));
    if (name && !NOT_COMPANY.test(name)) return name.slice(0, 100);
  }
  return null;
}
