/**
 * Getting past a site's sign-in page: the saved login first, and a new account only when the site says there is none or
 * the user does. One try each time. Terms and human checks are always the user's; an emailed code is looked up in their
 * connected mailbox, once. When the user has done their part on the page, it carries on by itself. No chrome.* usage.
 */
import type { AccountOutcome, AccountState, CodeReply, Credentials } from '../vault/messages';
import { AccountForm, boxesToTick, codeByPhone, findSwitch, readAccountPage, readCodeForm, readReply, siteMessages, wantsCode } from './account-page';
import { fillText } from './dom';
import { humanCheckOpen } from './page';
import type { PanelView } from './panel';

export interface AccountApi {
  state: () => Promise<AccountState>;
  signIn: (step: 'email' | 'password', again: boolean) => Promise<Credentials>;
  wantCreate: () => Promise<unknown>;
  create: (maxLength?: number) => Promise<Credentials>;
  pressed: () => Promise<unknown>;
  outcome: (o: AccountOutcome) => Promise<unknown>;
  code: () => Promise<CodeReply>;
  openVault: () => Promise<unknown>;
}
export interface AccountFlowOptions {
  doc: Document;
  api: AccountApi;
  render: (view: PanelView) => void;
  /** Fills the other fields of a sign-up form (name, phone) the usual way. */
  fillRest: (form: AccountForm) => Promise<void>;
  /** The sign-in page is behind us: carry on with the application. */
  done: () => void;
  sleep: (ms: number) => Promise<void>;
  replySeconds?: number;
  /** How long to wait for an emailed code. */
  codeSeconds?: number;
}

type Action = PanelView['actions'][number];

export function createAccountFlow(o: AccountFlowOptions) {
  const { doc, api } = o;
  let busy = false;
  let round = 0; // a newer request ends the older one's watching
  const say = (status: string, actions: Action[] = [], note?: string) => o.render({ status, groups: [], actions, note });
  const again: Action = { label: 'Continue', run: () => void run() };
  const logins: Action = { label: 'Open my logins', run: () => void api.openVault() };
  const guard = (fn: () => Promise<void>) => () => {
    if (busy) return;
    busy = true;
    round++;
    void fn()
      .catch((e: Error) => say(e.message, [again]))
      .finally(() => (busy = false));
  };
  const act = (label: string, fn: () => Promise<void>, primary = false): Action => ({ label, primary, run: guard(fn) });

  const passwordShown = () => {
    const p = readAccountPage(doc);
    return !!(p.signIn?.passwords.length || p.signUp);
  };

  /** Waits for `ready`, a second at a time. */
  async function until(ready: () => boolean, seconds: number): Promise<boolean> {
    for (let i = 0; i < seconds; i++) {
      if (ready()) return true;
      await o.sleep(1000);
    }
    return ready();
  }

  /** The user has something to do here. Once it is done, carry on without another press. */
  async function carryOnWhen(ready: () => boolean | Promise<boolean>, resumed = false) {
    const mine = ++round;
    for (let i = 0; i < 300; i++) {
      await o.sleep(2000);
      if (mine !== round) return;
      if (!busy && (await ready())) return mine === round ? run(resumed) : undefined;
    }
  }
  const waitFor = (ready: () => boolean | Promise<boolean>, resumed = false) => void carryOnWhen(ready, resumed).catch(() => undefined);
  /** Signed in by hand, or a login was added or corrected in the logins page. */
  const newLogin = async () => !isAccountPage() || (await api.state()).login?.state === 'new';
  const atCode = () => wantsCode(doc) && !isAccountPage();

  // ---------------------------------------------------------------- signing in

  async function signIn(host: string, retry: boolean): Promise<void> {
    let form = readAccountPage(doc).signIn;
    if (!form) return say('The sign-in form is no longer on this page.', [again]);
    if (humanCheckOpen(doc)) {
      say('This site has a human check. Do it yourself and QwikApply carries on.', [again]);
      return waitFor(() => !humanCheckOpen(doc));
    }
    say(`Signing in to ${host}…`);
    const before = siteMessages(doc);

    if (!form.passwords.length) {
      const { username } = await api.signIn('email', retry);
      fillText(form.user!, username);
      form.button!.click();
      const fresh = () => siteMessages(doc).filter((m) => !before.includes(m));
      await until(() => !!readAccountPage(doc).signIn?.passwords.length || !!readReply(fresh()) || humanCheckOpen(doc) || atCode(), o.replySeconds ?? 15);
      const reply = readReply(fresh());
      form = readAccountPage(doc).signIn;
      if (reply || !form?.passwords.length) return signedInOrNot(host, reply);
    }
    await sendPassword(host, form, retry);
  }

  async function sendPassword(host: string, form: AccountForm, retry: boolean) {
    const before = siteMessages(doc);
    const { username, password } = await api.signIn('password', retry);
    if (form.user && form.user.value !== username) fillText(form.user, username);
    fillText(form.passwords[0], password);
    form.button!.click(); // once
    const fresh = () => siteMessages(doc).filter((m) => !before.includes(m));
    await until(() => !!readReply(fresh()) || !passwordShown() || humanCheckOpen(doc), o.replySeconds ?? 15);
    await signedInOrNot(host, readReply(fresh()));
  }

  async function signedInOrNot(host: string, reply: ReturnType<typeof readReply>): Promise<void> {
    if (reply === 'no_account') {
      await api.outcome('no_account');
      return run();
    }
    if (reply) {
      await api.outcome('failed');
      return refused(host);
    }
    if (humanCheckOpen(doc)) {
      say('The site asks for a human check. Do it yourself and finish signing in. QwikApply then carries on.', [again]);
      return waitFor(() => !isAccountPage() && !humanCheckOpen(doc), true);
    }
    if (atCode()) return emailedCode(host, () => signedInOrNot(host, null));
    const page = readAccountPage(doc);
    if (page.signIn || page.signUp) {
      await api.outcome('unknown');
      say(`${host} did not say whether the sign-in worked. Check the page before trying again.`, [again]);
      return waitFor(() => !isAccountPage());
    }
    await api.outcome('signed_in');
    say('Signed in.');
    o.done();
  }

  /** Looks the code up in the user's mailbox and enters it once. Otherwise the user does it, and we carry on after that. */
  async function emailedCode(host: string, next: () => Promise<void>): Promise<void> {
    const asked = (await api.state()).codeAsked;
    const byUser = (why: string) => {
      say(`${why} Do that on this page yourself. QwikApply then carries on.`, [again], 'If the site emailed you a link, open it, then come back here and press Continue.');
      return waitFor(() => !atCode(), true);
    };
    const mine = ++round;
    let r = await api.code(); // also notes that the site asked
    if (asked) return byUser(`${host} still wants a code or for you to confirm your email.`);
    if (!readCodeForm(doc) || codeByPhone(doc) || !r.mailbox) return byUser(`${host} asks for a code or for you to confirm your email.`);
    say(`${host} asks for a code. Looking for its email in your Gmail…`);
    for (let left = o.codeSeconds ?? 90; !r.code && r.mailbox && left > 0; left -= 5) {
      await o.sleep(5000);
      if (mine !== round) return;
      if (!atCode()) return next(); // the user was faster
      r = await api.code();
    }
    const form = readCodeForm(doc);
    if (!r.code || !form) return byUser(`No code from ${host} has reached your Gmail.`);
    // Typed over by the user already: theirs counts.
    if (form.boxes.some((b) => b.value)) return byUser('You have started on the code.');
    if (form.boxes.length === 1) fillText(form.boxes[0], r.code);
    else if (form.boxes.length === r.code.length) form.boxes.forEach((b, i) => fillText(b, r.code![i]!));
    else return byUser(`The code ${host} emailed does not fit this page.`);
    say('Entering the code…');
    await o.sleep(500); // some sites go on by themselves, others wake their button now
    if (atCode()) readCodeForm(doc)?.button?.click(); // once
    if (!(await until(() => !atCode(), o.replySeconds ?? 15))) return byUser(`${host} did not take the emailed code.`);
    return next();
  }

  const refused = (host: string): void => {
    say(
      `${host} did not accept the saved login. QwikApply won’t try again by itself, and it never resets a password.`,
      [logins, act('Try once more', () => signIn(host, true))],
      'This does not mean that you have no account. Check the password first. If you just made this account, confirm your email.',
    );
    waitFor(newLogin);
  };

  // ---------------------------------------------------------------- creating an account

  function askFirst(s: AccountState, why?: string) {
    const actions: Action[] = [];
    if (s.login?.state === 'draft') actions.push(act('Sign in with the password QwikApply made', () => signIn(s.host, true)));
    if (s.create.allowed) actions.push(act('I have no account, create one', () => create(s.host), true));
    actions.push({
      label: 'I have an account',
      run: () => {
        say(`Sign in to ${s.host} yourself, or add the login to your logins. QwikApply then carries on.`, [logins, again]);
        waitFor(newLogin);
      },
    });
    say(
      why ?? `Do you already have an account on ${s.host}? QwikApply has no login for it.`,
      actions,
      s.create.allowed ? `A new account gets ${s.email} and a random password, kept in your logins.` : `${s.create.reason} You can create the account yourself.`,
    );
    waitFor(newLogin);
  }

  async function create(host: string) {
    await api.wantCreate();
    if (!readAccountPage(doc).signUp) {
      const link = findSwitch(doc, 'signUp');
      if (!link) return say('Open the site’s “Create account” page, then continue.', [again]);
      say('Opening the site’s sign-up form…');
      link.click();
      if (!(await until(() => !!readAccountPage(doc).signUp, o.replySeconds ?? 15))) return say('Open the site’s “Create account” page, then continue.', [again]);
    }
    await fillSignUp(host);
  }

  async function fillSignUp(host: string) {
    const form = readAccountPage(doc).signUp;
    if (!form) return say('Open the site’s “Create account” page, then continue.', [again]);
    say('Filling the sign-up form…');
    const limits = form.passwords.map((p) => p.maxLength).filter((n) => n > 0);
    const before = siteMessages(doc);
    const { username, password } = await api.create(limits.length ? Math.min(...limits) : undefined);
    fillText(form.user!, username);
    form.passwords.forEach((p) => fillText(p, password));
    await o.fillRest(form);
    let pressed = false;
    const press = (e: Event) => {
      if (!e.isTrusted && e.type === 'click') return;
      pressed = true;
      void api.pressed().catch(() => undefined);
    };
    form.button?.addEventListener('click', press);
    (form.root as Element).addEventListener('submit', press);
    const cleanup = () => {
      form.button?.removeEventListener('click', press);
      (form.root as Element).removeEventListener('submit', press);
    };
    void watchSignUp(host, before, ++round, () => pressed, cleanup);
  }

  const alreadyThere = (host: string): void => {
    say(`${host} says there is already an account for this email. Sign in with your own password and QwikApply carries on, or use the site’s “Forgot password”.`, [logins, again]);
    waitFor(newLogin);
  };

  /** The user reads the terms, does any human check and presses the site's button. That press is their acceptance. */
  async function watchSignUp(host: string, before: string[], mine: number, pressed: () => boolean, cleanup: () => void) {
    try {
      for (let i = 0; i < 900 && mine === round; i++) {
        const reply = readReply(siteMessages(doc).filter((m) => !before.includes(m)));
        if (reply === 'exists') {
          await api.outcome('exists');
          return alreadyThere(host);
        }
        const form = readAccountPage(doc).signUp;
        if (!form) return pressed() ? created() : askCreated(host);
        const boxes = boxesToTick(form).length;
        const check = humanCheckOpen(doc);
        say(
          `The sign-up form is filled. Complete anything still empty, ${boxes ? 'read the site’s terms and tick what you agree to' : 'read the site’s terms'}${check ? ', do the human check' : ''}, then press the site’s own button to create the account.`,
          [again],
          'QwikApply never accepts terms for you. The password is already in your logins.',
        );
        await o.sleep(1000);
      }
    } catch (e) {
      say((e as Error).message, [again]);
    } finally {
      cleanup();
    }
  }

  /** The form is gone, but nobody pressed its button: the user may only have opened the terms. */
  const askCreated = (host: string): void =>
    say(`Did you create the account on ${host}?`, [act('Yes, I created it', created, true), { label: 'Not yet', run: () => say('Go back to the sign-up form, then continue.', [again]) }]);

  async function created() {
    await o.sleep(1500); // the next screen may still be on its way
    if (atCode()) {
      const { host } = await api.state();
      return emailedCode(host, created);
    }
    const page = readAccountPage(doc);
    if (page.signUp) return fillAgain();
    await api.outcome('created');
    if (page.signIn) return run();
    say('The account is made.');
    o.done();
  }
  const fillAgain = () => say('Check the sign-up form. The site may want something changed.', [again]);

  // ---------------------------------------------------------------- what to do on this page

  /** Whether this page is about an account at all. */
  const isAccountPage = () => {
    const p = readAccountPage(doc);
    return !!(p.signIn || p.signUp);
  };

  async function decide(resumed: boolean): Promise<void> {
    round++;
    const page = readAccountPage(doc);
    const s = await api.state();

    // The page changed after a press: what it shows now is the answer.
    if (resumed && s.stage) {
      const reply = readReply(siteMessages(doc));
      // "That code is wrong" is about the code, not the login.
      if ((s.stage === 'password_sent' || s.stage === 'email_sent') && atCode()) return emailedCode(s.host, () => signedInOrNot(s.host, null));
      if (s.stage === 'password_sent') {
        // Back at a sign-in form, so it was not accepted, whatever the site says.
        if (page.signIn) return signedInOrNot(s.host, s.codeAsked ? null : reply === 'no_account' ? reply : 'failed');
        return signedInOrNot(s.host, null);
      }
      if (s.stage === 'email_sent') {
        if (reply) return signedInOrNot(s.host, reply);
        return page.signIn?.passwords.length ? sendPassword(s.host, page.signIn, false) : signedInOrNot(s.host, null);
      }
      if (s.stage === 'create_wanted') return page.signUp ? fillSignUp(s.host) : say('Open the site’s “Create account” page, then continue.', [again]);
      if (s.stage === 'creating' && !page.signUp) return askCreated(s.host);
      if (s.stage === 'creating' || s.stage === 'create_sent') {
        if (!page.signUp) return created();
        if (reply === 'exists') {
          await api.outcome('exists');
          return alreadyThere(s.host);
        }
        return fillAgain();
      }
    }

    if (!page.signIn && !page.signUp) {
      if (s.stage && s.stage !== 'create_wanted' && s.stage !== 'creating' && atCode()) return emailedCode(s.host, s.stage === 'create_sent' ? created : () => signedInOrNot(s.host, null));
      if (s.stage === 'password_sent') await api.outcome('signed_in');
      if (s.stage === 'create_sent') await api.outcome('created');
      return o.done();
    }
    if (s.vault === 'closed' || (!s.signIn.allowed && !s.create.allowed)) return say(s.signIn.reason, [again], 'You can sign in or create the account on this page yourself.');
    if (s.vault !== 'open') {
      say(s.vault === 'none' ? 'Set up your logins to let QwikApply sign in for you, or sign in yourself. It then carries on.' : 'Unlock your logins, or sign in yourself. QwikApply then carries on.', [{ ...logins, primary: true }, again]);
      return waitFor(async () => !isAccountPage() || (await api.state()).vault === 'open');
    }

    // Creating was chosen here already, and the user pressed Continue on the sign-up page.
    if ((s.stage === 'create_wanted' || s.stage === 'creating' || s.stage === 'create_sent') && page.signUp) return fillSignUp(s.host);

    const state = s.login?.state;
    if (state === 'absent') return askFirst(s, `${s.host} says there is no account for ${s.login!.username}.`);
    if (!state || state === 'draft') return askFirst(s);
    if (!s.signIn.allowed) return say(s.signIn.reason, [again]);
    if (state === 'failed') return refused(s.host);
    if (state === 'trying') {
      return say('It is not clear whether the last sign-in worked. If you just made this account, confirm your email first.', [act('Try the saved login', () => signIn(s.host, true), true), logins]);
    }
    if (!page.signIn) {
      const link = findSwitch(doc, 'signIn');
      if (link) {
        link.click();
        await until(() => !!readAccountPage(doc).signIn, o.replySeconds ?? 15);
      }
      if (!readAccountPage(doc).signIn) return say('You have a saved login for this site. Open its sign-in page, then continue.', [again]);
    }
    return signIn(s.host, false);
  }

  async function run(resumed = false): Promise<void> {
    try {
      await decide(resumed);
    } catch (e) {
      say((e as Error).message, [again]);
    }
  }

  /** No more waiting: the page or the panel is gone. */
  const stop = () => void round++;

  return { run, isAccountPage, stop };
}
