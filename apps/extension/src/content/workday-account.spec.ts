import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountApi } from './account-flow';
import type { AccountState } from '../vault/messages';
import type { PanelView } from './panel';
import { classifyWorkdayReply, createWorkdayAccountFlow, isWorkdayHost, readWorkdayState } from './workday-account';

const SIGN_IN_HTML = `
  <h1>Sign In</h1>
  <div id="err" data-automation-id="errorMessage" style="display:none"></div>
  <label for="e">Email Address</label><input id="e" data-automation-id="email" type="email" />
  <label for="p">Password</label><input id="p" data-automation-id="password" type="password" />
  <div>
    <button id="btn" data-automation-id="signInSubmitButton">Sign In</button>
    <div id="filter" data-automation-id="click_filter" role="button"></div>
  </div>
  <a id="create" data-automation-id="createAccountLink" href="#">Create Account</a>
  <a id="forgot" data-automation-id="forgotPasswordLink" href="#">Forgot your password?</a>
`;

const SIGN_UP_HTML = `
  <h1>Create Account</h1>
  <div id="err" data-automation-id="errorMessage" style="display:none"></div>
  <input id="e" data-automation-id="email" type="email" />
  <input id="p" data-automation-id="password" type="password" />
  <input id="vp" data-automation-id="verifyPassword" type="password" />
  <input id="cb" data-automation-id="createAccountCheckbox" type="checkbox" />
  <button id="btn" data-automation-id="createAccountSubmitButton">Create Account</button>
  <a id="si" data-automation-id="signInLink" href="#">Sign In</a>
`;

const FORGOT_HTML = `
  <h1>Reset your password</h1>
  <input id="e" data-automation-id="email" type="email" />
  <button id="btn" data-automation-id="forgotPasswordSubmitButton">Submit</button>
`;

const APP_HTML = `
  <div data-automation-id="progressBar">Step 1 of 4</div>
  <input type="file" />
  <button data-automation-id="pageFooterNextButton">Save and Continue</button>
`;

const baseState = (over: Partial<AccountState> = {}): AccountState => ({
  host: 'acme.wd502.myworkdayjobs.com',
  vault: 'open',
  email: 'asha@example.com',
  signIn: { allowed: true, reason: '' },
  create: { allowed: true, reason: '' },
  login: { state: 'saved', username: 'asha@example.com' },
  stage: null,
  codeAsked: false,
  ...over,
});

function makeApi(state: AccountState): AccountApi & { outcome: ReturnType<typeof vi.fn>; signIn: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> } {
  return {
    state: vi.fn(async () => state),
    signIn: vi.fn(async () => ({ username: 'asha@example.com', password: 'Saved!Password1' })),
    wantCreate: vi.fn(async () => ({})),
    create: vi.fn(async () => ({ username: 'asha@example.com', password: 'Generated!Password1' })),
    pressed: vi.fn(async () => ({})),
    outcome: vi.fn(async () => ({})),
    code: vi.fn(async () => ({ mailbox: false, code: null })),
    openVault: vi.fn(async () => ({})),
  };
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

beforeEach(() => {
  // jsdom reports offsetParent as null; fake layout so isShown() sees our fixture elements.
  Object.defineProperty(HTMLElement.prototype, 'getClientRects', {
    configurable: true,
    value(this: HTMLElement) {
      return this.style.display === 'none' ? [] : [{}];
    },
  });
  document.body.innerHTML = SIGN_IN_HTML;
});

describe('isWorkdayHost', () => {
  it.each([
    ['https://amadeus.wd502.myworkdayjobs.com/jobs/job/123', true],
    ['https://nike.wd1.myworkdaysite.com/en-US/jobs', true],
    ['http://amadeus.wd502.myworkdayjobs.com/jobs', false],
    ['https://myworkdayjobs.com.evil.example/login', false],
    ['https://jobs.lever.co/acme/1', false],
  ])('%s → %s', (url, ok) => expect(isWorkdayHost(url)).toBe(ok));
});

describe('classifyWorkdayReply', () => {
  it.each([
    ['An account with this email address already exists.', 'exists'],
    ['Your account has been temporarily locked after too many failed attempts.', 'locked'],
    ['Password must contain at least 8 characters and a special character.', 'password_policy'],
    ['Please verify your email address before signing in.', 'unverified'],
    ['Invalid username or password. Please try again.', 'invalid_credentials'],
    ['We could not find an account for that email.', 'no_account'],
  ])('%s → %s', (msg, expected) => expect(classifyWorkdayReply([msg])).toBe(expected));
});

const testSleep = () => {
  let calls = 0;
  return async () => {
    calls++;
    if (calls <= 3) return;
    await new Promise(() => undefined); // avoid spinning background pollers during unit assertions
  };
};

describe('createWorkdayAccountFlow', () => {
  it('clicks Apply Manually on the pre-auth chooser and continues into sign-in', async () => {
    document.body.innerHTML = `<button id="m" data-automation-id="applyManually">Apply Manually</button>`;
    const views: PanelView[] = [];
    const api = makeApi(baseState({ login: undefined }));
    $('m').addEventListener('click', () => { document.body.innerHTML = SIGN_IN_HTML; });
    const flow = createWorkdayAccountFlow({ doc: document, api, render: (v) => views.push(v), done: vi.fn(), sleep: testSleep(), replySeconds: 1 });
    await flow.run();
    flow.stop();
    expect(views.at(-1)?.status).toContain('Do you already have an account');
    expect(views.at(-1)?.actions.map((a) => a.label)).toEqual(['Create account', 'I have an account — enter password', 'Forgot password', 'Open my logins']);
  });

  it('signs in once via click_filter using the saved vault login and calls done()', async () => {
    const views: PanelView[] = [];
    const done = vi.fn();
    const api = makeApi(baseState());
    let clicks = 0;
    $('filter').addEventListener('click', () => { clicks++; document.body.innerHTML = APP_HTML; });
    const flow = createWorkdayAccountFlow({ doc: document, api, render: (v) => views.push(v), done, sleep: testSleep(), replySeconds: 1 });
    await flow.run();
    flow.stop();
    expect(clicks).toBe(1);
    expect(api.signIn).toHaveBeenCalledWith('password', false);
    expect(api.outcome).toHaveBeenCalledWith('signed_in');
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('stops on wrong password without retrying and offers manual password or Forgot password', async () => {
    const views: PanelView[] = [];
    const api = makeApi(baseState());
    $('filter').addEventListener('click', () => {
      const err = $('err');
      err.textContent = 'Invalid username or password. Please try again.';
      err.style.display = 'block';
    });
    const flow = createWorkdayAccountFlow({ doc: document, api, render: (v) => views.push(v), done: vi.fn(), sleep: testSleep(), replySeconds: 1 });
    await flow.run();
    flow.stop();
    expect(api.signIn).toHaveBeenCalledTimes(1);
    expect(api.outcome).toHaveBeenCalledWith('failed');
    const last = views.at(-1)!;
    expect(last.status).toContain('did not accept the saved password');
    expect(last.actions.map((a) => a.label)).toContain('Type password myself');
    expect(last.actions.map((a) => a.label)).toContain('Forgot password');
  });

  it('stops on locked account without retrying', async () => {
    const views: PanelView[] = [];
    const api = makeApi(baseState());
    $('filter').addEventListener('click', () => {
      const err = $('err');
      err.textContent = 'Account is temporarily locked due to too many failed attempts.';
      err.style.display = 'block';
    });
    const flow = createWorkdayAccountFlow({ doc: document, api, render: (v) => views.push(v), done: vi.fn(), sleep: testSleep(), replySeconds: 1 });
    await flow.run();
    flow.stop();
    expect(api.signIn).toHaveBeenCalledTimes(1);
    expect(views.at(-1)?.status).toContain('temporarily locked');
  });

  it('creates an account filling email, password, and verifyPassword without ticking consent or clicking submit', async () => {
    document.body.innerHTML = SIGN_UP_HTML;
    const views: PanelView[] = [];
    const submitted = vi.fn();
    $('btn').addEventListener('click', submitted);
    const api = makeApi(baseState({ login: undefined }));
    const flow = createWorkdayAccountFlow({ doc: document, api, render: (v) => views.push(v), done: vi.fn(), sleep: testSleep(), replySeconds: 1 });
    await flow.run();
    views.at(-1)!.actions.find((a) => a.label === 'Create account')!.run();
    await new Promise((r) => setTimeout(r, 20));
    flow.stop();
    expect($<HTMLInputElement>('e').value).toBe('asha@example.com');
    expect($<HTMLInputElement>('p').value).toBe('Generated!Password1');
    expect($<HTMLInputElement>('vp').value).toBe('Generated!Password1');
    expect($<HTMLInputElement>('cb').checked).toBe(false);
    expect(submitted).not.toHaveBeenCalled();
  });

  it('switches to forgot password form and pre-fills email without auto-submitting', async () => {
    const views: PanelView[] = [];
    const api = makeApi(baseState({ login: undefined }));
    $('forgot').addEventListener('click', () => { document.body.innerHTML = FORGOT_HTML; });
    const flow = createWorkdayAccountFlow({ doc: document, api, render: (v) => views.push(v), done: vi.fn(), sleep: testSleep(), replySeconds: 1 });
    await flow.run();
    views.at(-1)!.actions.find((a) => a.label === 'Forgot password')!.run();
    await new Promise((r) => setTimeout(r, 20));
    flow.stop();
    expect(readWorkdayState(document).kind).toBe('forgot_password');
    expect($<HTMLInputElement>('e').value).toBe('asha@example.com');
    expect(views.at(-1)?.status).toContain('Password reset opened');
    expect(views.at(-1)?.actions.map((a) => a.label)).toContain('I reset it — sign in');
  });

  const VERIFY_HTML = '<h1>Verify your account</h1><p>We sent a verification link to your email.</p>';
  const POSTING_HTML = '<h1>Software Engineer</h1><a href="#">Apply</a>';
  const quick = () => new Promise<void>((r) => setTimeout(r, 1));
  const setup = (over: Partial<AccountState>, html: string) => {
    document.body.innerHTML = html;
    const s = baseState(over);
    const api = makeApi(s);
    const views: PanelView[] = [];
    const done = vi.fn();
    const flow = createWorkdayAccountFlow({ doc: document, api, render: (v) => views.push(v), done, sleep: quick, replySeconds: 5 });
    return { s, api, done, flow, last: () => views[views.length - 1]!, labels: () => views[views.length - 1]!.actions.map((a) => a.label) };
  };
  const made = (state: string) => ({ state, username: 'asha@example.com' }) as AccountState['login'];

  it('keeps the new account when Workday goes to the job page', async () => {
    const t = setup({ login: made('draft'), stage: 'create_sent' }, POSTING_HTML);
    await t.flow.run(true);
    expect(t.api.outcome).toHaveBeenCalledWith('created');
    expect(t.done).toHaveBeenCalledTimes(1);
    t.flow.stop();
  });
  it('waits for a page that is still being drawn', async () => {
    const t = setup({ login: made('draft'), stage: 'create_sent' }, '');
    setTimeout(() => { document.body.innerHTML = VERIFY_HTML; }, 2);
    await t.flow.run(true);
    expect(t.api.outcome).toHaveBeenCalledWith('created');
    expect(t.labels()).toContain('I confirmed it, sign in');
    expect(t.done).not.toHaveBeenCalled();
    t.flow.stop();
  });
  it('back at the sign-in page after a sign-up: says an account may exist, and tries nothing', async () => {
    const t = setup({ login: made('draft'), stage: 'create_sent' }, SIGN_IN_HTML);
    await t.flow.run(true);
    expect(t.last().status).toContain('already has an account');
    expect(t.labels()).toContain('Sign in with the password QwikApply made');
    expect(t.api.signIn).not.toHaveBeenCalled();
    expect(t.api.outcome).not.toHaveBeenCalled();
    t.flow.stop();
  });
  it('a job page that still offers to sign in does not count as signed in', async () => {
    const t = setup({ login: made('trying'), stage: 'password_sent' }, `${POSTING_HTML}<button data-automation-id="utilityButtonSignIn">Sign In</button>`);
    await t.flow.run(true);
    expect(t.api.outcome).not.toHaveBeenCalled();
    t.flow.stop();
  });
  it('opens the email form behind “Sign in with email”', async () => {
    const t = setup({ login: made('works') }, '<h1>Sign In</h1><p>Sign in with Google</p><button id="mail" data-automation-id="SignInWithEmailButton">Sign in with email</button>');
    $('mail').onclick = () => {
      document.body.innerHTML = SIGN_IN_HTML;
      $('filter').onclick = () => { document.body.innerHTML = APP_HTML; };
    };
    await t.flow.run();
    expect(t.api.outcome).toHaveBeenCalledWith('signed_in');
    expect(t.done).toHaveBeenCalled();
    t.flow.stop();
  });
  it('presses again only when Workday sent nothing', async () => {
    const clicks = vi.fn();
    const t = setup({ login: made('works') }, SIGN_IN_HTML);
    $('filter').onclick = () => { clicks(); if (clicks.mock.calls.length === 2) document.body.innerHTML = APP_HTML; };
    await t.flow.run();
    expect(clicks).toHaveBeenCalledTimes(2);
    expect(t.done).toHaveBeenCalled();
    const sent = vi.spyOn(window.performance, 'getEntriesByType').mockImplementation(() => [{ name: 'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/x/login', startTime: Infinity }] as any);
    const again = vi.fn();
    const u = setup({ login: made('works') }, SIGN_IN_HTML);
    $('filter').onclick = again;
    await u.flow.run();
    expect(again).toHaveBeenCalledTimes(1);
    sent.mockRestore();
    t.flow.stop();
    u.flow.stop();
  });
  it('an unconfirmed email does not count against the password, and a corrected password carries on', async () => {
    const t = setup({ login: made('new') }, SIGN_IN_HTML);
    $('filter').onclick = () => { $('err').style.display = ''; $('err').textContent = 'Verify your account before you sign in.'; };
    await t.flow.run();
    expect(t.api.outcome).toHaveBeenCalledWith('unknown');
    t.flow.stop();

    const u = setup({ login: made('failed') }, SIGN_IN_HTML);
    await u.flow.run();
    expect(u.api.signIn).not.toHaveBeenCalled();
    $('filter').onclick = () => { document.body.innerHTML = APP_HTML; };
    u.s.login = made('new');
    await vi.waitFor(() => expect(u.done).toHaveBeenCalled());
    u.flow.stop();
  });
});
