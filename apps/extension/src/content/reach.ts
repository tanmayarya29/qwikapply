/**
 * Connection requests and referral messages on LinkedIn, for a user who turned that on after its warning. Works on
 * LinkedIn's own people search and its own invitation and message windows, one person at a time. It writes only to people
 * whose card says that they work at the job's company now, checks the window names that person, and never presses Send
 * twice. No chrome.* usage, so it runs under jsdom.
 */
import { looks } from '../shared/wait';
import { companyKeys } from '../../../api/src/modules/linkedin-connections/company-names';
import { findModal } from './easy-apply';
import { fillText } from './dom';

export type ReachKind = 'request' | 'message';
export type Outcome = 'sent' | 'unconfirmed' | 'skipped';
export interface Person {
  name: string;
  profileUrl: string;
  works: string[];
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const same = (s: string | null | undefined) => norm(s).toLowerCase();
const POLLS = 20;
const POLL_MS = 500;
export type Sleep = (ms: number) => Promise<void>;

async function until<T>(sleep: Sleep, look: () => T | null | undefined | false, polls = POLLS): Promise<T | null> {
  for (let i = 0; i < looks(polls); i++) {
    const found = look();
    if (found) return found;
    await sleep(POLL_MS);
  }
  return null;
}

/** The address of a profile without anything LinkedIn adds to it. */
export function profileUrl(href: string | null): string | null {
  const id = /^(?:https:\/\/www\.linkedin\.com)?\/in\/([^/?#\s]{1,200})/.exec(href ?? '')?.[1];
  return id ? `https://www.linkedin.com/in/${id}/` : null;
}

const cards = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>('main [role="listitem"], main li')).filter((c) => c.querySelector('a[href*="/in/"]'));
export const listShown = (doc: Document) => cards(doc).length > 0;
const hasButton = (card: HTMLElement) => Array.from(card.querySelectorAll('button')).some((b) => /^(connect|message|follow|following|pending)$/i.test(norm(b.textContent)));
/** LinkedIn draws the people first and what can be pressed beside them later, or never in a tab nobody looks at. */
export const buttonsShown = (doc: Document) => cards(doc).every(hasButton);
export const nobodyFound = (doc: Document) => /no results found|no matching people/i.test(norm(doc.querySelector('main')?.textContent));

/** The people on the page who can be written to: a request to someone at 2nd degree, a message to a connection. */
export function readPeople(doc: Document, kind: ReachKind): Person[] {
  const degree = kind === 'message' ? '1st' : '2nd';
  return cards(doc).flatMap((card) => {
    const pLines = Array.from(card.querySelectorAll('p')).map((p) => norm(p.textContent)).filter(Boolean);
    const subLines = Array.from(
      card.querySelectorAll('.entity-result__primary-subtitle, .entity-result__secondary-subtitle, .entity-result__summary'),
    ).map((el) => norm(el.textContent)).filter(Boolean);
    const lines = pLines.length >= 2 ? pLines : [...pLines, ...subLines];
    const head = /^(.+?)\s*•\s*(1st|2nd|3rd)/.exec(lines[0] ?? '');
    const titleLink = card.querySelector('a[href*="/in/"]');
    const fallbackName = norm(titleLink?.querySelector('span[aria-hidden="true"]')?.textContent ?? titleLink?.textContent).split(/\s*•\s*/)[0] || '';
    const fallbackDeg = /\b(1st|2nd|3rd)\b/.exec(norm(card.textContent))?.[1] ?? '';
    const name = head?.[1] || fallbackName;
    const deg = head?.[2] || fallbackDeg;
    const url = profileUrl(titleLink?.getAttribute('href') ?? null);
    const button = Array.from(card.querySelectorAll<HTMLElement>('button')).find((b) => {
      const label = b.getAttribute('aria-label') ?? '';
      return kind === 'message'
        ? /^message$/i.test(norm(b.textContent))
        : /^connect$/i.test(norm(b.textContent)) && (!label || /^invite .+ to connect$/i.test(label) || /^connect with /i.test(label));
    });
    // A card without any button is not drawn to the end: the invitation or message page shows whether it can be done.
    if (!name || deg !== degree || !url || (!button && hasButton(card))) return [];
    return [{ name, profileUrl: url, works: lines.slice(head ? 1 : 0) }];
  });
}

const placeless = (name: string) => companyKeys(name)?.key.replace(/ india$/, '') ?? null;
const PAST_ROLE = /\b(ex|former|formerly|previously|past|incoming|intern)\b/i;
/** "Current: …" is LinkedIn's own line about the job; without it, the person's headline has to say it. Past jobs don't count. */
export function worksAt(lines: string[], company: string): boolean {
  const want = placeless(company);
  if (!want) return false;
  const current = lines.find((l) => /^current:/i.test(l));
  const check = current ?? lines[0] ?? '';
  const parts = check.split(/[|,·•;–—]|\s-\s/).map((p) => p.trim()).filter(Boolean);
  return parts.some((part, i) => {
    if (PAST_ROLE.test(part)) return false;
    const at = /(?:\bat\s|@)\s*(.+)$/i.exec(part)?.[1];
    if (at && placeless(at) === want) return true;
    // Also match "Software Engineer | Acme" or "Current: Engineer - Acme" where the company sits alone in a segment,
    // unless the preceding role segment marks it as a past/ex/former/incoming/intern role.
    if (i > 0 && PAST_ROLE.test(parts[i - 1])) return false;
    const trimmed = part.replace(/^current:\s*/i, '').trim();
    return lines.length > 0 && placeless(trimmed) === want;
  });
}

/** People who build things or hire come first, then LinkedIn's own order. */
export function choose(people: Person[], company: string, skip: string[]): Person | null {
  const seen = new Set(skip.map((s) => s.toLowerCase()));
  const fit = people.filter((p) => !seen.has(p.profileUrl.toLowerCase()) && worksAt(p.works, company));
  return fit.find((p) => /engineer|developer|\bsde\b|software|recruit|talent|hiring|engineering|tech lead|\bcto\b|founder/i.test(p.works.join(' '))) ?? fit[0] ?? null;
}

/** The link behind "Message" on a profile. It opens the message on a page of its own, which also works in a tab nobody looks at. */
export const composeUrl = (doc: Document): string | null => {
  const href = doc.querySelector('main a[href*="/messaging/compose"]')?.getAttribute('href');
  const url = href ? new URL(href, 'https://www.linkedin.com') : null;
  return url?.origin === 'https://www.linkedin.com' && url.pathname.startsWith('/messaging/compose') ? url.href : null;
};
export const onProfile = (href: string) => /^https:\/\/www\.linkedin\.com\/in\//.test(href);
export const onMessaging = (href: string) => /^https:\/\/www\.linkedin\.com\/messaging\//.test(href);

const composerOf = (bubble: Element) => bubble.querySelector<HTMLElement>('[contenteditable="true"]');

/** The window for this one person: a new message names them in a pill, an earlier conversation in its heading. */
function messageWindow(doc: Document, name: string): HTMLElement | null {
  const bubbles = Array.from(doc.querySelectorAll<HTMLElement>('.msg-convo-wrapper'));
  return (
    bubbles.find((b) => {
      if (!composerOf(b)) return false;
      const pills = Array.from(b.querySelectorAll('.artdeco-pill__text')).map((p) => same(p.textContent));
      if (pills.length) return pills.length === 1 && pills[0] === same(name);
      return Array.from(b.querySelectorAll('h2, h2 a, h2 span')).some((h) => same(h.textContent) === same(name));
    }) ?? null
  );
}

const FAILED = /couldn.t|could not|unable to|wasn.t sent|not sent|failed|try again/i;
const notices = (root: ParentNode) => norm(Array.from(root.querySelectorAll('[role="alert"], [role="status"], .artdeco-toast-item')).map((e) => e.textContent).join(' '));

function write(box: HTMLElement, text: string) {
  const doc = box.ownerDocument;
  box.replaceChildren(
    ...text.split('\n').map((line) => {
      const p = doc.createElement('p');
      p.append(line || doc.createElement('br'));
      return p;
    }),
  );
  const view = doc.defaultView as unknown as { InputEvent: typeof InputEvent };
  box.dispatchEvent(new view.InputEvent('input', { bubbles: true, composed: true }));
}

/** getText takes the one attempt for this person: it runs only when the window is right and nothing stands in it. */
export async function sendMessage(doc: Document, name: string, getText: () => Promise<string>, sleep: Sleep): Promise<Outcome> {
  const bubble = await until(sleep, () => messageWindow(doc, name));
  const box = bubble && composerOf(bubble);
  // Something the user wrote and has not sent yet stays as it is.
  if (!bubble || !box || norm(box.textContent)) return 'skipped';
  const text = await getText();
  write(box, text);
  const send = await until(sleep, () => {
    const b = bubble.querySelector<HTMLButtonElement>('button.msg-form__send-button, form button[type="submit"]');
    return b && !b.disabled ? b : null;
  }, 10);
  if (!send || !norm(box.textContent)) {
    write(box, '');
    return 'skipped';
  }
  send.click();
  const gone = await until(sleep, () => !box.isConnected || !norm(box.textContent));
  return gone && !FAILED.test(notices(doc)) ? 'sent' : 'unconfirmed';
}

export const inviteUrl = (profile: string): string | null => {
  const slug = /\/in\/([^/?#]+)/.exec(profile)?.[1]?.trim();
  return slug ? `https://www.linkedin.com/preload/custom-invite/?vanityName=${encodeURIComponent(slug)}` : null;
};
export const onInvitePage = (href: string) => /^https:\/\/www\.linkedin\.com\/preload\/custom-invite\//.test(href);

const button = (root: ParentNode, re: RegExp) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((b) => re.test(norm(b.textContent)) && !b.disabled && b.getAttribute('aria-disabled') !== 'true') ?? null;

/**
 * LinkedIn's invitation window. A free account gets a few notes a month; without one left it answers 'no_note', and the
 * request goes out without a note after the page is loaded again.
 */
export async function sendInvitation(doc: Document, name: string, note: string | null, sleep: Sleep): Promise<Outcome | 'no_note'> {
  const modal = await until(sleep, () => {
    const m = findModal(doc);
    return m && button(m, /^(add a note|send without a note)$/i) ? m : null;
  });
  if (!modal || !same(modal.textContent).includes(same(name)) || modal.querySelector('input')) return 'skipped';
  let send: HTMLButtonElement | null;
  if (note) {
    const add = button(modal, /^add a note$/i);
    if (!add) return 'no_note';
    add.click();
    const area = await until(sleep, () => findModal(doc)?.querySelector('textarea'), 10);
    const open = findModal(doc);
    if (!area || !open || /(?<!\d)0 personali[sz]ed invitations? remaining/i.test(norm(open.textContent))) return 'no_note';
    fillText(area, note);
    send = await until(sleep, () => button(findModal(doc) ?? open, /^send( invitation)?$/i), 10);
    if (!send || area.value !== note) return 'no_note';
  } else {
    send = button(modal, /^send without a note$/i);
  }
  if (!send) return 'skipped';
  send.click();
  const closed = await until(sleep, () => !findModal(doc));
  return closed && !FAILED.test(notices(doc)) ? 'sent' : 'unconfirmed';
}
