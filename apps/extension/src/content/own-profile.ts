/** Reads the user's own LinkedIn profile from the page they are shown. No chrome.* usage, so it runs under jsdom. */
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** One page after another, in the user's own tab. LinkedIn sends /in/me/ to whoever is signed in. */
export const PROFILE_STEPS = ['top', 'experience', 'skills', 'education'] as const;
export type ProfileStep = (typeof PROFILE_STEPS)[number];
export const profileUrl = (step: ProfileStep) => `https://www.linkedin.com/in/me/${step === 'top' ? '' : `details/${step}/`}`;

export function onStep(href: string, step: ProfileStep): boolean {
  const path = new URL(href).pathname;
  return step === 'top' ? /^\/in\/[^/]+\/?$/.test(path) : new RegExp(`^/in/[^/]+/details/${step}/?$`).test(path);
}

/** What follows the profile on the same page: suggestions, ads and LinkedIn's footer. */
const AFTER = /^(profile language|who your viewers also viewed|people you may know|you might like|public profile & url)$/i;
const HEADINGS = /^(suggested for you|dashboard|activity|featured|services|experience|education|about|skills)$/i;

/** The user's words on this page: name, headline and About, or the whole list. Posts they shared are other people's, and left out. */
export function profileText(shown: string, step: ProfileStep): string {
  const lines = shown.split('\n').map(norm).filter((l) => l && !/^(… more|show all|private to you)$/i.test(l));
  const end = lines.findIndex((l) => AFTER.test(l));
  const mine = end < 0 ? lines : lines.slice(0, end);
  if (step !== 'top') return mine.join('\n');
  const top = mine.slice(0, Math.max(0, mine.findIndex((l) => HEADINGS.test(l))) || mine.length);
  const about = mine.findIndex((l) => /^about$/i.test(l));
  const rest = about < 0 ? [] : mine.slice(about + 1);
  const next = rest.findIndex((l) => HEADINGS.test(l));
  return [...top, ...(next < 0 ? rest.slice(0, 60) : rest.slice(0, next))].join('\n');
}

/** Each skill's own block. A note such as "maximum number of skills" sits in one that is called a callout. */
export function skillNames(doc: Document): string[] {
  const names = Array.from(doc.querySelectorAll('main [componentkey]')).flatMap((el) => (/profile\.skill\((?!.*callout)/i.test(el.getAttribute('componentkey')!) ? [norm(el.querySelector('p')?.textContent)] : []));
  return [...new Set(names.filter((n) => n && n.length <= 100))];
}

/** LinkedIn's first part of the list. A shorter one is whole. */
const FIRST_PART = 10;

/**
 * The list grows as it is scrolled. Stops when it no longer does. partial: the tab was in the background, where LinkedIn
 * draws no more than the first part.
 */
export async function allSkills(doc: Document, sleep: (ms: number) => Promise<void>): Promise<{ skills: string[]; partial: boolean }> {
  let still = 0;
  for (let i = 0; i < 30 && still < 3; i++) {
    const before = skillNames(doc).length;
    const main = doc.querySelector('main');
    if (main) main.scrollTop = main.scrollHeight;
    doc.defaultView?.scrollTo?.(0, doc.documentElement.scrollHeight);
    await sleep(1200);
    still = skillNames(doc).length > before ? 0 : still + 1;
  }
  const skills = skillNames(doc);
  return { skills, partial: doc.hidden && skills.length >= FIRST_PART };
}
