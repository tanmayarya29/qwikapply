/**
 * Reads sign-in and sign-up pages: which form is which, where the email and password go, and what the site answered.
 * Text on the page only ever picks between these fixed meanings. Anything unclear is left to the user. No chrome.* usage.
 */
import { queryControls, type Root } from './dom';
import { isShown } from './page';

export interface AccountForm {
  root: Root;
  /** Missing on a second step that only asks for the password. */
  user: HTMLInputElement | null;
  /** One password field, or two when the site asks to repeat it. Empty on a first step that only asks for the email. */
  passwords: HTMLInputElement[];
  button: HTMLElement | null;
}
export interface AccountPage {
  signIn: AccountForm | null;
  signUp: AccountForm | null;
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const nameOf = (b: Element) => norm(b.getAttribute('aria-label')) || norm(b.textContent) || norm((b as HTMLInputElement).value);

const SIGN_IN = /^(sign|log) ?in( (now|with (email|password)|to (your|my) account))?$|^log ?on$/i;
const SIGN_UP = /^(create( (an?|my|your|new))*( free)?( candidate)? (account|profile)|sign ?up( now)?|register( now)?|join( now)?)$/i;
const NEXT = /^(next|continue)( with email)?$/i;
/** Sign-in through another company stays with the user. */
const OTHER = /google|apple|facebook|linkedin|microsoft|github|sso|passkey/i;

/** A box for a code, which can mention the email it was sent to. */
const CODE = /one-?time|\botp\b|pass ?code|(verif\w*|security|confirm\w*|access|email|auth\w*)[ _-]?(code|pin)\b|\bcode\b/i;
const NOT_CODE = /zip|post(al)?[ _-]?code|country|area|dial|phone|promo|referr|coupon|captcha/i;
const usable = (el: HTMLInputElement) => !el.disabled && !el.readOnly && isShown(el);
const describe = (el: HTMLInputElement) => `${el.name} ${el.id} ${el.autocomplete} ${el.getAttribute('aria-label') ?? ''} ${el.placeholder} ${norm(el.labels?.[0]?.textContent)}`;
const isCode = (el: HTMLInputElement) => el.autocomplete === 'one-time-code' || (el.type !== 'email' && CODE.test(describe(el)) && !NOT_CODE.test(describe(el)));
const isUser = (el: HTMLInputElement) => !isCode(el) && (el.type === 'email' || (el.type === 'text' && /e-?mail|user.?name|login/i.test(describe(el)))) && !/confirm|repeat|re-?enter|verify/i.test(describe(el));

function buttonsIn(root: Root): HTMLElement[] {
  return Array.from((root as ParentNode).querySelectorAll<HTMLElement>('button, input[type="submit"], [role="button"]')).filter(
    (b) => isShown(b) && !OTHER.test(nameOf(b)),
  );
}

/** The part of the page around these fields: their form, or the smallest block that also holds a button. */
function around(el: HTMLInputElement): Root {
  if (el.form) return el.form;
  for (let n = el.parentElement; n; n = n.parentElement) if (buttonsIn(n).length) return n;
  return el.ownerDocument;
}
/** A site may only send the login to itself. */
function sendsElsewhere(root: Root): boolean {
  const action = (root as Element).getAttribute?.('action');
  if (!action) return false;
  const loc = (root as Element).ownerDocument.defaultView!.location;
  try {
    return new URL(action, loc.href).origin !== loc.origin;
  } catch {
    return true;
  }
}
const one = (list: HTMLElement[]) => (list.length === 1 ? list[0] : null);

export function readAccountPage(doc: Document): AccountPage {
  const page: AccountPage = { signIn: null, signUp: null };
  // The page itself only: a frame could belong to someone else's form.
  const inputs = queryControls(doc).filter((e): e is HTMLInputElement => e.tagName === 'INPUT' && e.ownerDocument === doc).filter(usable);
  const roots = new Set(inputs.filter((i) => i.type === 'password').map(around));

  for (const root of roots) {
    if (sendsElsewhere(root)) continue;
    const mine = inputs.filter((i) => (root as Node).contains(i));
    const passwords = mine.filter((i) => i.type === 'password');
    const users = mine.filter(isUser);
    const buttons = buttonsIn(root);
    const up = buttons.filter((b) => SIGN_UP.test(nameOf(b)));
    const into = buttons.filter((b) => SIGN_IN.test(nameOf(b)));
    const isNew = passwords.some((p) => p.autocomplete === 'new-password');
    if (users.length > 1 || passwords.length > 2) continue; // changing a password, or something else
    // An application form that also makes an account: its button sends the application, so it stays with the user.
    if (mine.some((i) => i.type === 'file')) continue;
    if (passwords.length === 2 || isNew || (up.length && !into.length)) {
      // Without an email field it is a password reset, which is never automatic.
      if (users.length === 1 && !page.signUp) page.signUp = { root, user: users[0], passwords, button: one(up) ?? one(buttons.filter((b) => /^(submit|continue|next)$/i.test(nameOf(b)))) };
    } else if (!page.signIn) {
      const button = one(into) ?? one(buttons.filter((b) => NEXT.test(nameOf(b)) || /^submit$/i.test(nameOf(b))));
      if (button) page.signIn = { root, user: users[0] ?? null, passwords, button };
    }
  }

  // "Enter your email", then the password on the next step.
  if (!roots.size) {
    const users = inputs.filter(isUser);
    const root = users.length === 1 ? around(users[0]) : null;
    if (root && !sendsElsewhere(root)) {
      const others = inputs.filter((i) => (root as Node).contains(i) && !['checkbox', 'hidden', 'submit', 'button'].includes(i.type));
      const heading = Array.from(doc.querySelectorAll('h1, h2, [role="heading"]')).filter(isShown).some((h) => /\b(sign|log) ?in\b/i.test(norm(h.textContent)));
      const button = one(buttonsIn(root).filter((b) => SIGN_IN.test(nameOf(b)) || NEXT.test(nameOf(b))));
      if (others.length === 1 && button && (heading || SIGN_IN.test(nameOf(button)))) page.signIn = { root, user: users[0], passwords: [], button };
    }
  }
  return page;
}

/** The one control that leads to the sign-up (or sign-in) form, when it stays on this site. */
export function findSwitch(doc: Document, to: 'signUp' | 'signIn'): HTMLElement | null {
  const re = to === 'signUp' ? SIGN_UP : SIGN_IN;
  const hits = Array.from(doc.querySelectorAll<HTMLElement>('a[href], button, [role="button"], [role="link"], [role="tab"]')).filter((e) => {
    if (!isShown(e) || !re.test(nameOf(e))) return false;
    if (e.tagName !== 'A') return true;
    try {
      const u = new URL((e as HTMLAnchorElement).href);
      return u.origin === doc.defaultView!.location.origin && !(e as HTMLAnchorElement).target;
    } catch {
      return false;
    }
  });
  return one(hits);
}

/** Boxes a person has to read and tick themselves. */
export function boxesToTick(form: AccountForm): HTMLInputElement[] {
  return queryControls(form.root).filter((e): e is HTMLInputElement => (e as HTMLInputElement).type === 'checkbox' && !(e as HTMLInputElement).checked && isShown(e));
}

export type SiteReply = 'failed' | 'no_account' | 'exists';

const NO_ACCOUNT = /(\b(no|find no|not find( an?| any)?)|n['’]t find( an?| any)?) (matching )?(account|user|profile)\b|\b(account|user|profile|email( address)?) (does ?n['’]t|does not) exist\b|\b(email( address)?|account) is ?(n['’]t| not) registered\b/i;
const EXISTS = /\balready (exists?|registered|in use|been (used|registered|taken)|taken)\b|\balready have an account (with|for|under)\b/i;
const FAILED = /\b(incorrect|invalid|wrong|not recogni[sz]ed|(does|do|did) ?(n['’]t| not) match|try again|locked|too many|failed)\b/i;

/** Error messages on the page now. Taken before and after a press, so standing text is not read as an answer. */
export function siteMessages(doc: Document): string[] {
  return Array.from(doc.querySelectorAll('[role="alert"], [aria-live="assertive"], [class*="error" i], [id*="error" i], [data-automation-id*="error" i]'))
    .filter(isShown)
    .map((e) => norm(e.textContent))
    .filter((t) => t && t.length < 400);
}

export function readReply(messages: string[]): SiteReply | null {
  const text = messages.join(' | ');
  if (EXISTS.test(text)) return 'exists';
  // "No account with that email or password" does not say which one was wrong, so it proves nothing.
  if (NO_ACCOUNT.test(text)) return /password/i.test(text) ? 'failed' : 'no_account';
  return FAILED.test(text) ? 'failed' : null;
}

export interface CodeForm {
  /** One box, or one for each character. */
  boxes: HTMLInputElement[];
  /** Missing where the site goes on by itself once the code is in. */
  button: HTMLElement | null;
}

/** Where an emailed code goes, when the page leaves no doubt about it. */
export function readCodeForm(doc: Document): CodeForm | null {
  const inputs = queryControls(doc)
    .filter((e): e is HTMLInputElement => e.tagName === 'INPUT' && e.ownerDocument === doc)
    .filter((e) => usable(e) && ['text', 'tel', 'number', 'password'].includes(e.type));
  const single = inputs.filter((e) => e.maxLength === 1);
  const boxes = single.length >= 4 && single.length <= 8 ? single : inputs.filter(isCode);
  if (!boxes.length || (boxes !== single && boxes.length > 1)) return null;
  const root = around(boxes[0]!);
  if (sendsElsewhere(root)) return null;
  const button = one(buttonsIn(root).filter((b) => SIGN_IN.test(nameOf(b)) || /^(verify|confirm|continue|submit|next)( (the |my )?(code|email|account|identity))?$/i.test(nameOf(b))));
  return { boxes, button };
}

/** The code goes to a phone or an app, so there is nothing to find in the mailbox. */
export const codeByPhone = (doc: Document): boolean =>
  /\b(text message|sms|texted|authenticator|to your (phone|mobile))\b/i.test(norm(Array.from(doc.querySelectorAll('h1, h2, h3, p, label')).filter(isShown).map((e) => e.textContent).join(' ')).slice(0, 5000));

/** The site waits for a code or an emailed link. */
export function wantsCode(doc: Document): boolean {
  if (queryControls(doc).some((e) => (e as HTMLInputElement).autocomplete === 'one-time-code' && isShown(e))) return true;
  const text = Array.from(doc.querySelectorAll('h1, h2, h3, p, [role="alert"], [role="status"]')).filter(isShown).map((e) => norm(e.textContent)).filter((t) => t.length < 400).join(' | ');
  return /\b(verify|confirm) your (email|account|identity)\b|\bcheck your (email|inbox)\b|\b(verification|security|one-time) code\b|\bsent (you )?an? (email|code|link)\b/i.test(text);
}
