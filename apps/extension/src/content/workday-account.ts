/**
 * Separate adaptive account flow for Workday portals (*.myworkdayjobs.com, *.myworkdaysite.com).
 * Handles pre-auth choosers, checking saved vault logins, creating accounts, already-existing accounts,
 * asking the user for their password directly on the page, forgot-password reset assistance, password
 * policy errors, locked accounts, unverified emails, SSO, MFA, and human checks.
 *
 * Security model:
 * - Passwords stay strictly in the local encrypted vault or Workday's own input (never sent to API/AI).
 * - Never auto-retries rejected passwords, never ticks terms/consent boxes, never bypasses CAPTCHAs,
 *   and never presses Forgot Password / Create Account submit buttons automatically.
 * - Pure DOM / no chrome.* usage so every edge case is unit-tested under jsdom.
 */
import type { AccountApi } from './account-flow';
import { fillText } from './dom';
import { humanCheckOpen, isShown } from './page';
import type { PanelView } from './panel';

export type WorkdayScreenKind =
  | 'chooser'
  | 'sign_in'
  | 'sign_up'
  | 'forgot_password'
  | 'verify_email'
  | 'sso'
  | 'application'
  | 'none';

export type WorkdayReply =
  | 'exists'
  | 'locked'
  | 'password_policy'
  | 'unverified'
  | 'no_account'
  | 'invalid_credentials';

export interface WorkdayScreen {
  kind: WorkdayScreenKind;
  email: HTMLInputElement | null;
  password: HTMLInputElement | null;
  verifyPassword: HTMLInputElement | null;
  consentBox: HTMLInputElement | null;
  submit: HTMLElement | null;
  createLink: HTMLElement | null;
  signInLink: HTMLElement | null;
  forgotLink: HTMLElement | null;
  applyManually: HTMLElement | null;
  autofillResume: HTMLElement | null;
  useLastApp: HTMLElement | null;
  /** Some tenants show Google or LinkedIn first and keep the email form behind this. */
  emailOption: HTMLElement | null;
  errors: string[];
}

export interface WorkdayAccountFlowOptions {
  doc: Document;
  api: AccountApi;
  render: (view: PanelView) => void;
  done: () => void;
  sleep: (ms: number) => Promise<void>;
  replySeconds?: number;
}

type Action = PanelView['actions'][number];

const WORKDAY_HOST_RE = /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/i;

export function isWorkdayHost(href: string | undefined): boolean {
  try {
    const u = new URL(href ?? '');
    return u.protocol === 'https:' && WORKDAY_HOST_RE.test(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const firstShown = <T extends HTMLElement>(doc: Document, sel: string): T | null =>
  Array.from(doc.querySelectorAll<T>(sel)).find(isShown) ?? null;

function byText(doc: Document, re: RegExp, sel = 'a, button, [role="button"], [role="link"]'): HTMLElement | null {
  return Array.from(doc.querySelectorAll<HTMLElement>(sel)).find((el) => isShown(el) && re.test(norm(el.getAttribute('aria-label') || el.textContent))) ?? null;
}

/** Workday wraps submit buttons inside a `click_filter` overlay div that actually receives the click. */
function submitTarget(doc: Document, buttonSel: string, fallbackRe: RegExp): HTMLElement | null {
  const btn = firstShown<HTMLElement>(doc, buttonSel) ?? byText(doc, fallbackRe, 'button, input[type="submit"], [role="button"]');
  if (!btn) return null;
  const filter = btn.parentElement?.querySelector<HTMLElement>('[data-automation-id="click_filter"]');
  return filter && isShown(filter) ? filter : btn;
}

export function workdayErrors(doc: Document): string[] {
  const sels = '[data-automation-id="errorMessage"], [data-automation-id="alertMessage"], [data-automation-id="pageErrorMessage"], [role="alert"], [aria-live="assertive"]';
  return Array.from(doc.querySelectorAll<HTMLElement>(sels))
    .filter(isShown)
    .map((e) => norm(e.textContent))
    .filter((t) => t && t.length < 500);
}

const EXISTS_RE = /\balready (?:exists?|registered|in use|been (?:used|registered|taken))\b|\bemail address already\b|\baccount already exists\b/i;
const LOCKED_RE = /\b(?:account (?:is |has been )?(?:temporarily )?locked|too many (?:failed |login )?attempts|suspended)\b/i;
const POLICY_RE = /\b(?:password must|does not meet (?:the )?(?:password )?requirements|password requirements|weak password|at least \d+ characters|special character|uppercase|lowercase)\b/i;
const UNVERIFIED_RE = /\b(?:verify your (?:email|account)|email (?:is |not )?unverified|confirm your email|account (?:is )?not (?:yet )?(?:verified|activated)|sent (?:you )?a verification)\b/i;
const NO_ACCOUNT_RE = /\b(?:no (?:matching )?account|account (?:does not|doesn['’]t) exist|user not found|not registered|could not find an account)\b/i;
const INVALID_RE = /\b(?:invalid (?:user ?name|email|password|credentials)|incorrect (?:user ?name|email|password|credentials)|wrong (?:email|password)|credentials? do(?:es)? ?n['’]t match|unrecogni[sz]ed (?:user ?name|email)|login failed|unable to sign in)\b/i;

export function classifyWorkdayReply(messages: string[]): WorkdayReply | null {
  const text = messages.join(' | ');
  if (!text) return null;
  if (LOCKED_RE.test(text)) return 'locked';
  if (EXISTS_RE.test(text)) return 'exists';
  if (POLICY_RE.test(text)) return 'password_policy';
  if (UNVERIFIED_RE.test(text)) return 'unverified';
  if (NO_ACCOUNT_RE.test(text)) return /password/i.test(text) ? 'invalid_credentials' : 'no_account';
  if (INVALID_RE.test(text)) return 'invalid_credentials';
  return null;
}

export function readWorkdayState(doc: Document): WorkdayScreen {
  const email =
    firstShown<HTMLInputElement>(doc, '[data-automation-id="email"]') ??
    firstShown<HTMLInputElement>(doc, 'input[type="email"]');
  const password =
    firstShown<HTMLInputElement>(doc, '[data-automation-id="password"]') ??
    firstShown<HTMLInputElement>(doc, 'input[type="password"]');
  const verifyPassword = firstShown<HTMLInputElement>(doc, '[data-automation-id="verifyPassword"]');
  const consentBox =
    firstShown<HTMLInputElement>(doc, '[data-automation-id="createAccountCheckbox"]') ??
    Array.from(doc.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((el) => {
      if (!isShown(el)) return false;
      const labelText = [
        el.getAttribute('aria-label'),
        el.id && doc.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent,
        el.closest('label')?.textContent,
        el.parentElement?.textContent,
      ]
        .filter(Boolean)
        .join(' ');
      return /\b(?:consent|terms|agree|privacy|acknowledge|policy)\b/i.test(labelText);
    }) ??
    null;
  const createLink =
    firstShown<HTMLElement>(doc, '[data-automation-id="createAccountLink"]') ??
    byText(doc, /^create (?:an )?account$/i);
  const signInLink =
    firstShown<HTMLElement>(doc, '[data-automation-id="signInLink"]') ??
    byText(doc, /^sign ?in$/i);
  const forgotLink =
    firstShown<HTMLElement>(doc, '[data-automation-id="forgotPasswordLink"]') ??
    byText(doc, /forgot (?:your )?password|reset password/i);
  const applyManually =
    firstShown<HTMLElement>(doc, '[data-automation-id="applyManually"]') ??
    byText(doc, /^apply manually$/i);
  const autofillResume =
    firstShown<HTMLElement>(doc, '[data-automation-id="autofillWithResume"]') ??
    byText(doc, /^autofill with resume$/i);
  const useLastApp =
    firstShown<HTMLElement>(doc, '[data-automation-id="useMyLastApplication"]') ??
    byText(doc, /^use my last application$/i);
  const emailOption =
    firstShown<HTMLElement>(doc, '[data-automation-id="SignInWithEmailButton"]') ??
    byText(doc, /^sign ?in with email$/i);
  const errors = workdayErrors(doc);

  const headingText = Array.from(doc.querySelectorAll('h1, h2, h3, [role="heading"]'))
    .filter(isShown)
    .map((e) => norm(e.textContent))
    .join(' | ');
  const bodySnippet = norm(Array.from(doc.querySelectorAll('h1, h2, h3, p, [role="status"], [role="alert"]')).filter(isShown).map((e) => e.textContent).join(' ')).slice(0, 1500);

  // Actual multi-step application form (has file uploads or Workday step footer and no auth inputs).
  const hasAppForm =
    !!firstShown(doc, '[data-automation-id="pageFooterNextButton"], [data-automation-id="bottom-navigation-next-button"], [data-automation-id="submitButton"], [data-automation-id="progressBar"], input[type="file"]') &&
    !password &&
    !verifyPassword;

  let kind: WorkdayScreenKind = 'none';
  let submit: HTMLElement | null = null;

  if (verifyPassword || (/create account/i.test(headingText) && email && password)) {
    kind = 'sign_up';
    submit = submitTarget(doc, '[data-automation-id="createAccountSubmitButton"]', /^(create account|submit)$/i);
  } else if (email && password) {
    kind = 'sign_in';
    submit = submitTarget(doc, '[data-automation-id="signInSubmitButton"]', /^(sign ?in|log ?in|submit)$/i);
  } else if (email && (/forgot|reset password/i.test(headingText) || /reset your password/i.test(bodySnippet))) {
    kind = 'forgot_password';
    submit = submitTarget(doc, '[data-automation-id="forgotPasswordSubmitButton"]', /^(submit|send|reset password|continue)$/i);
  } else if (applyManually || autofillResume || useLastApp || emailOption) {
    kind = 'chooser';
  } else if (!hasAppForm && (/\/login\/warning\/?$/.test(doc.defaultView?.location.pathname ?? '') || /\b(?:verify your (?:email|account)|check your (?:email|inbox)|verification link|confirm your email)\b/i.test(bodySnippet))) {
    kind = 'verify_email';
  } else if (!hasAppForm && /\b(?:single sign[- ]?on|\bsso\b|sign in with (?:microsoft|google|okta|apple))\b/i.test(bodySnippet)) {
    kind = 'sso';
  } else if (hasAppForm) {
    kind = 'application';
  }

  return { kind, email, password, verifyPassword, consentBox, submit, createLink, signInLink, forgotLink, applyManually, autofillResume, useLastApp, emailOption, errors };
}

/** Triggers React-friendly input events so Workday enables its submit button and reads typed values. */
function setWorkdayInput(el: HTMLInputElement, value: string): void {
  fillText(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
}

export function createWorkdayAccountFlow(o: WorkdayAccountFlowOptions) {
  const { doc, api } = o;
  let busy = false;
  let round = 0;

  const say = (status: string, actions: Action[] = [], note?: string) => o.render({ status, groups: [], actions, note });
  const guard = (fn: () => Promise<void>) => () => {
    if (busy) return;
    busy = true;
    round++;
    void fn()
      .catch((e: Error) => say(e.message, [cont]))
      .finally(() => (busy = false));
  };
  const act = (label: string, fn: () => Promise<void>, primary = false): Action => ({ label, primary, run: guard(fn) });
  const cont: Action = { label: 'Continue', run: () => void run() };
  const logins: Action = { label: 'Open my logins', run: () => void api.openVault() };

  const isAccountPage = () => {
    const k = readWorkdayState(doc).kind;
    return k === 'chooser' || k === 'sign_in' || k === 'sign_up' || k === 'forgot_password' || k === 'verify_email' || k === 'sso';
  };

  async function until(ready: () => boolean, seconds: number): Promise<boolean> {
    for (let i = 0; i < seconds; i++) {
      if (ready()) return true;
      await o.sleep(1000);
    }
    return ready();
  }

  async function carryOnWhen(ready: () => boolean | Promise<boolean>) {
    const mine = ++round;
    for (let i = 0; i < 300; i++) {
      await o.sleep(2000);
      if (mine !== round) return;
      if (!busy && (await ready())) return mine === round ? run() : undefined;
    }
  }
  const waitFor = (ready: () => boolean | Promise<boolean>) => void carryOnWhen(ready).catch(() => undefined);
  /** Signed in by hand, or the login was added or corrected in the logins page. */
  const fixed = async () => readWorkdayState(doc).kind === 'application' || (await api.state()).login?.state === 'new';

  /** Workday draws its pages after they have loaded, so an empty one says nothing yet. */
  async function settled(): Promise<WorkdayScreen> {
    let still = 0;
    await until(() => {
      const s = readWorkdayState(doc);
      if (s.kind !== 'none') return true;
      still = firstShown(doc, 'h1, h2, button, a[href]') ? still + 1 : 0;
      return still >= 3;
    }, o.replySeconds ?? 15);
    return readWorkdayState(doc);
  }
  /** Past the sign-in pages, and Workday no longer offers to sign in. */
  const isIn = (s: WorkdayScreen) => s.kind === 'application' || ((s.kind === 'chooser' || s.kind === 'none') && !s.emailOption && !s.signInLink && !!firstShown(doc, 'h1, h2, button, a[href]'));

  /** Workday often misses the first press after typing. Pressed again only when nothing was sent, so it is still one try. */
  async function pressUntilSent(target: () => HTMLElement | null, kind: WorkdayScreenKind, path: string) {
    const from = doc.defaultView!.performance.now();
    const sent = () => doc.defaultView!.performance.getEntriesByType('resource').some((e) => {
      if (e.startTime < from) return false;
      try {
        return new URL(e.name).pathname.endsWith(path);
      } catch {
        return false;
      }
    });
    const before = workdayErrors(doc);
    target()?.click();
    // The browser lists a request only once it is answered, so a slow site gets time.
    for (let i = 0; i < 10; i++) {
      await o.sleep(1000);
      if (sent() || readWorkdayState(doc).kind !== kind || humanCheckOpen(doc) || workdayErrors(doc).some((m) => !before.includes(m))) return;
    }
    target()?.click();
  }

  async function promptManualPassword(host: string, email?: string) {
    const screen = readWorkdayState(doc);
    if (email && screen.email && !screen.email.value) setWorkdayInput(screen.email, email);
    screen.password?.focus();
    const actions: Action[] = [];
    if (screen.forgotLink) actions.push(act('Forgot password', () => startForgotPassword(host, email), false));
    actions.push(logins, cont);
    say(
      `Enter your Workday password for ${host} directly in the password box and press Sign In.`,
      actions,
      'Your password stays only on Workday (never sent to QwikApply or AI). QwikApply carries on once signed in.',
    );
    waitFor(() => readWorkdayState(doc).kind === 'application');
  }

  async function startForgotPassword(host: string, knownEmail?: string) {
    let screen = readWorkdayState(doc);
    const email = knownEmail || screen.email?.value?.trim() || (await api.state().then((s) => s.email ?? undefined, () => undefined));
    if (screen.kind !== 'forgot_password') {
      if (!screen.forgotLink) {
        return say(`Open “Forgot your password?” on ${host}, reset it via email, then update your logins and continue.`, [logins, cont]);
      }
      say(`Opening password reset on ${host}…`);
      screen.forgotLink.click();
      await until(() => readWorkdayState(doc).kind === 'forgot_password', o.replySeconds ?? 15);
      screen = readWorkdayState(doc);
    }
    if (screen.email && email) setWorkdayInput(screen.email, email);
    say(
      `Password reset opened on ${host}${email ? ` for ${email}` : ''}. Press Submit on Workday, set your new password from the email link, then sign in.`,
      [act('I reset it — sign in', () => openSignIn(host, email), true), logins],
      'QwikApply never submits password resets for you. Update your saved password in My logins after resetting.',
    );
    waitFor(() => readWorkdayState(doc).kind === 'application');
  }

  async function openSignIn(host: string, knownEmail?: string) {
    let screen = readWorkdayState(doc);
    if (screen.kind !== 'sign_in' && screen.signInLink) {
      screen.signInLink.click();
      await until(() => readWorkdayState(doc).kind === 'sign_in', o.replySeconds ?? 15);
      screen = readWorkdayState(doc);
    }
    if (screen.kind === 'sign_in') return promptManualPassword(host, knownEmail);
    say(`Open the Sign In page on ${host}, then continue.`, [cont]);
  }

  async function handleExistingOrRefused(host: string, email: string | undefined, reply: WorkdayReply, detail?: string) {
    const actions: Action[] = [act('Type password myself', () => promptManualPassword(host, email), true)];
    if (readWorkdayState(doc).forgotLink) actions.push(act('Forgot password', () => startForgotPassword(host, email)));
    actions.push(logins);

    if (reply === 'locked') {
      return say(
        `${host} temporarily locked this account or saw too many attempts. QwikApply stopped so it won’t make it worse.`,
        actions,
        detail ? `Workday said: “${detail}”. Wait or reset your password, then continue.` : 'Use Forgot password or wait before trying again.',
      );
    }
    if (reply === 'unverified') {
      say(
        `${host} wants you to confirm your email first. Open the link Workday emailed you, then press the button here.`,
        [act('I confirmed it, sign in', () => signInAgain(host), true), logins],
        detail ? `Workday said: “${detail}”.` : undefined,
      );
      return waitFor(() => readWorkdayState(doc).kind === 'application');
    }
    if (reply === 'exists') {
      await api.outcome('exists').catch(() => undefined);
      const screen = readWorkdayState(doc);
      if (screen.signInLink) {
        screen.signInLink.click();
        await until(() => readWorkdayState(doc).kind === 'sign_in', o.replySeconds ?? 10);
        const after = readWorkdayState(doc);
        if (after.email && email) setWorkdayInput(after.email, email);
        after.password?.focus();
      }
      say(
        `An account already exists on ${host}${email ? ` for ${email}` : ''}. Enter your password to sign in, or reset it with Forgot password.`,
        actions,
        'QwikApply never resets passwords or guesses them.',
      );
      return waitFor(fixed);
    }
    if (reply === 'password_policy') {
      return say(
        `${host} rejected the password format during account creation. Update your draft password in My logins before trying again.`,
        [logins, cont],
        detail ? `Workday said: “${detail}”.` : 'Workday usually requires uppercase, lowercase, a number, and a special character.',
      );
    }
    actions.push(act('Try saved login once more', () => trySignIn(host, true)));
    say(
      `${host} did not accept the saved password. Type your password yourself, correct it in your logins, or use Forgot password.`,
      actions,
      detail ? `Workday said: “${detail}”.` : 'QwikApply stopped retrying automatically to avoid locking your account.',
    );
    return waitFor(fixed);
  }

  /** The user asked for the saved login, from whatever sign-in page is showing. */
  async function signInAgain(host: string) {
    const screen = readWorkdayState(doc);
    const link = screen.emailOption ?? (screen.kind === 'sign_in' ? null : screen.signInLink);
    if (link) {
      link.click();
      await until(() => readWorkdayState(doc).kind === 'sign_in', o.replySeconds ?? 15);
    }
    if (readWorkdayState(doc).kind !== 'sign_in') return say(`Open the Sign In page on ${host}, then continue.`, [cont]);
    return trySignIn(host, true);
  }

  /** Workday goes back to signing in without a word when the email has an account already, and sometimes after making one. */
  function afterSignUp(host: string, email?: string) {
    const actions: Action[] = [
      act('Type password myself', () => promptManualPassword(host, email), true),
      act('Sign in with the password QwikApply made', () => signInAgain(host)),
    ];
    if (readWorkdayState(doc).forgotLink) actions.push(act('Forgot password', () => startForgotPassword(host, email)));
    say(
      `${host} went back to its sign-in page. That usually means ${email ?? 'this email'} already has an account there.`,
      [...actions, logins],
      'If you are sure the account is new, sign in with the password QwikApply made.',
    );
    waitFor(fixed);
  }

  async function trySignIn(host: string, retry: boolean) {
    const screen = readWorkdayState(doc);
    if (!screen.email || !screen.password || !screen.submit) {
      return promptManualPassword(host);
    }
    if (humanCheckOpen(doc)) {
      say(`Complete the human check on ${host} yourself. QwikApply then carries on.`, [cont]);
      return waitFor(() => !humanCheckOpen(doc));
    }
    const before = workdayErrors(doc);
    const { username, password } = await api.signIn('password', retry);
    setWorkdayInput(screen.email, username);
    setWorkdayInput(screen.password, password);
    say(`Signing in to Workday (${host})…`);
    await pressUntilSent(() => readWorkdayState(doc).submit, 'sign_in', '/login');

    const freshErrors = () => workdayErrors(doc).filter((m) => !before.includes(m));
    await until(() => {
      const k = readWorkdayState(doc).kind;
      return !!classifyWorkdayReply(freshErrors()) || k !== 'sign_in' || humanCheckOpen(doc);
    }, o.replySeconds ?? 15);

    const errs = freshErrors();
    const reply = classifyWorkdayReply(errs);
    if (reply === 'no_account') {
      await api.outcome('no_account').catch(() => undefined);
      const s = await api.state();
      return askNoLogin(s, `${host} says there is no account for ${username}.`);
    }
    if (reply) {
      // Not confirmed yet says nothing against the password.
      await api.outcome(reply === 'unverified' ? 'unknown' : 'failed').catch(() => undefined);
      return handleExistingOrRefused(host, username, reply, errs[0]);
    }
    if (humanCheckOpen(doc)) {
      say(`Complete the human check on ${host} yourself, then finish signing in.`, [cont]);
      return waitFor(() => readWorkdayState(doc).kind === 'application' && !humanCheckOpen(doc));
    }
    const after = await settled();
    if (after.kind === 'verify_email') {
      await api.outcome('unknown').catch(() => undefined);
      return handleExistingOrRefused(host, username, 'unverified', after.errors[0]);
    }
    if (after.kind === 'sign_in') {
      await api.outcome('unknown').catch(() => undefined);
      return handleExistingOrRefused(host, username, 'invalid_credentials', after.errors[0]);
    }
    await api.outcome('signed_in').catch(() => undefined);
    say('Signed in to Workday.');
    o.done();
  }

  async function startCreate(host: string) {
    await api.wantCreate();
    let screen = readWorkdayState(doc);
    if (screen.kind !== 'sign_up') {
      if (!screen.createLink) {
        return say(`Open “Create Account” on ${host}, then click Continue.`, [cont]);
      }
      say(`Opening Create Account on ${host}…`);
      screen.createLink.click();
      await until(() => readWorkdayState(doc).kind === 'sign_up', o.replySeconds ?? 15);
      screen = readWorkdayState(doc);
    }
    if (!screen.email || !screen.password) {
      return say(`Open “Create Account” on ${host}, then click Continue.`, [cont]);
    }
    const limits = [screen.password.maxLength, screen.verifyPassword?.maxLength ?? -1].filter((n) => n > 0);
    const before = workdayErrors(doc);
    const { username, password } = await api.create(limits.length ? Math.min(...limits) : undefined);
    setWorkdayInput(screen.email, username);
    setWorkdayInput(screen.password, password);
    if (screen.verifyPassword) setWorkdayInput(screen.verifyPassword, password);

    let pressed = false;
    const onPress = (e: Event) => {
      if (!e.isTrusted && e.type === 'click') return;
      pressed = true;
      void api.pressed().catch(() => undefined);
    };
    const submitBtn = screen.submit;
    const formEl = screen.email.form;
    submitBtn?.addEventListener('click', onPress);
    formEl?.addEventListener('submit', onPress);
    const cleanup = () => {
      submitBtn?.removeEventListener('click', onPress);
      formEl?.removeEventListener('submit', onPress);
    };

    const mine = ++round;
    say(
      `Workday Create Account form is filled for ${username}.${screen.consentBox && !screen.consentBox.checked ? ' Tick the consent box if you agree,' : ''}${humanCheckOpen(doc) ? ' complete the human check,' : ''} then press Create Account.`,
      [act('I already have an account', () => openSignIn(host, username)), act('Forgot password', () => startForgotPassword(host, username)), cont],
      'The generated password is stored in your local encrypted logins. QwikApply never accepts terms for you.',
    );

    void (async () => {
      try {
        for (let i = 0; i < 600 && mine === round; i++) {
          await o.sleep(1000);
          if (mine !== round || busy) return;
          const fresh = workdayErrors(doc).filter((m) => !before.includes(m));
          const reply = classifyWorkdayReply(fresh);
          if (reply === 'exists' || reply === 'password_policy' || reply === 'unverified') {
            busy = true;
            try { await handleExistingOrRefused(host, username, reply, fresh[0]); } finally { busy = false; }
            return;
          }
          const now = readWorkdayState(doc);
          if (now.kind === 'verify_email') {
            busy = true;
            await api.outcome('created').catch(() => undefined);
            try { await handleExistingOrRefused(host, username, 'unverified', now.errors[0]); } finally { busy = false; }
            return;
          }
          if (pressed && now.kind === 'sign_in') return afterSignUp(host, username);
          if (pressed && now.kind !== 'sign_up' && isIn(await settled())) {
            await api.outcome('created').catch(() => undefined);
            say('Workday account created.');
            o.done();
            return;
          }
        }
      } finally {
        cleanup();
      }
    })();
  }

  function askNoLogin(s: Awaited<ReturnType<AccountApi['state']>>, why?: string) {
    const actions: Action[] = [];
    if (s.login?.state === 'draft') actions.push(act('Sign in with the password QwikApply made', () => signInAgain(s.host)));
    if (s.create.allowed) actions.push(act('Create account', () => startCreate(s.host), true));
    actions.push(act('I have an account — enter password', () => openSignIn(s.host, s.email ?? undefined), !s.create.allowed));
    if (readWorkdayState(doc).forgotLink || readWorkdayState(doc).signInLink) {
      actions.push(act('Forgot password', () => startForgotPassword(s.host, s.email ?? undefined)));
    }
    actions.push(logins);
    say(
      why ?? `No saved Workday login for ${s.host}. Do you already have an account here?`,
      actions,
      s.create.allowed
        ? `A new account uses ${s.email} with a random password kept in your encrypted logins.`
        : `${s.create.reason} You can sign in or create the account directly on Workday.`,
    );
    waitFor(async () => {
      const k = readWorkdayState(doc).kind;
      return k === 'application' || (await api.state()).login?.state === 'new';
    });
  }

  async function decide(resumed = false) {
    round++;
    const screen = resumed ? await settled() : readWorkdayState(doc);
    if (resumed) {
      // The page changed after a press: what it shows now is the answer.
      const s = await api.state().catch(() => null);
      const email = s?.login?.username ?? s?.email ?? undefined;
      if (s?.stage === 'create_sent') {
        if (screen.kind === 'sign_in') return afterSignUp(s.host, email);
        if (screen.kind === 'verify_email' || isIn(screen)) await api.outcome('created').catch(() => undefined);
      } else if (s?.stage === 'password_sent' && isIn(screen)) {
        await api.outcome('signed_in').catch(() => undefined);
      }
    }
    if (screen.kind === 'application' || screen.kind === 'none') return o.done();

    if (screen.kind === 'chooser') {
      if (screen.emailOption) {
        screen.emailOption.click();
        if (await until(() => !readWorkdayState(doc).emailOption, o.replySeconds ?? 10)) return decide();
        say('Press “Sign in with email” on this page. QwikApply then carries on.', [cont]);
        return waitFor(() => !readWorkdayState(doc).emailOption);
      }
      if (screen.applyManually) {
        say('Opening Workday sign-in (Apply Manually)…');
        screen.applyManually.click();
        await until(() => readWorkdayState(doc).kind !== 'chooser', o.replySeconds ?? 10);
        if (readWorkdayState(doc).kind !== 'chooser') return decide();
      }
      say('Choose “Apply Manually” or “Autofill with Resume” on Workday to continue.', [cont]);
      return waitFor(() => readWorkdayState(doc).kind !== 'chooser');
    }

    if (screen.kind === 'sso') {
      say('Complete Single Sign-On (SSO) directly on Workday. QwikApply then carries on.', [cont]);
      return waitFor(() => readWorkdayState(doc).kind === 'application');
    }

    if (screen.kind === 'verify_email') {
      const s = await api.state().catch(() => null);
      return handleExistingOrRefused(s?.host ?? 'Workday', s?.email ?? undefined, 'unverified', screen.errors[0]);
    }

    if (screen.kind === 'forgot_password') {
      const s = await api.state().catch(() => null);
      return startForgotPassword(s?.host ?? 'Workday', s?.email ?? undefined);
    }

    const s = await api.state();
    if (s.vault === 'closed' || (!s.signIn.allowed && !s.create.allowed)) {
      return promptManualPassword(s.host, s.email ?? undefined);
    }
    if (s.vault !== 'open') {
      say(
        s.vault === 'none'
          ? `Set up your encrypted logins to save Workday credentials for ${s.host}, or sign in directly on this page.`
          : `Unlock your encrypted logins for ${s.host}, or type your password directly on this page.`,
        [{ ...logins, primary: true }, act('Type password myself', () => promptManualPassword(s.host, s.email ?? undefined)), cont],
      );
      return waitFor(async () => readWorkdayState(doc).kind === 'application' || (await api.state()).vault === 'open');
    }

    const loginState = s.login?.state;
    if (loginState === 'absent') return askNoLogin(s, `${s.host} says there is no account for ${s.login!.username}.`);
    if (!loginState || loginState === 'draft') return askNoLogin(s);
    if (loginState === 'failed') return handleExistingOrRefused(s.host, s.login?.username ?? s.email ?? undefined, 'invalid_credentials');
    if (screen.kind === 'sign_up') {
      if (screen.signInLink) {
        screen.signInLink.click();
        await until(() => readWorkdayState(doc).kind === 'sign_in', o.replySeconds ?? 10);
      }
      if (readWorkdayState(doc).kind !== 'sign_in') return openSignIn(s.host, s.login?.username ?? undefined);
    }
    if (loginState === 'trying') {
      return handleExistingOrRefused(s.host, s.login?.username ?? undefined, 'invalid_credentials', 'Previous sign-in outcome was unclear.');
    }
    if (!s.signIn.allowed) return promptManualPassword(s.host, s.login?.username ?? undefined);
    return trySignIn(s.host, false);
  }

  async function run(resumed = false): Promise<void> {
    try {
      await decide(resumed);
    } catch (e) {
      say((e as Error).message, [cont]);
    }
  }

  return { run, isAccountPage, stop: () => void round++ };
}
