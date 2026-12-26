import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountState } from '../vault/messages';
import { createAccountFlow } from './account-flow';
import type { PanelView } from './panel';

const IN = '<h1>Sign in</h1><form id="in"><input type="email" name="email" id="u"><input type="password" id="p"><div role="alert" id="err"></div><button type="button" id="go">Sign in</button></form>';
const UP = '<form id="up"><input type="email" name="email" id="u"><input type="password" id="p"><input type="password" id="p2"><label><input type="checkbox" id="terms"> I accept the terms</label><div role="alert" id="err"></div><button type="button" id="go">Create account</button></form>';
const yes = { allowed: true, reason: '' };
const login = (state: any) => ({ origin: 'http://localhost', username: 'asha@example.com', state, createdAt: 0 });

let s: AccountState, api: any, views: PanelView[], done: any, stop: (() => void) | undefined;
const last = () => views[views.length - 1];
const labels = () => last().actions.map((a) => a.label);
const press = (label: string) => last().actions.find((a) => a.label === label)!.run();
const $ = <T extends HTMLElement = HTMLInputElement>(q: string) => document.querySelector(q) as T;
const settle = () => new Promise((r) => setTimeout(r, 30));

function start(html: string, state: Partial<AccountState> = {}) {
  stop?.(); // the test before may still be waiting for its user
  document.body.innerHTML = html;
  s = { host: 'jobs.test', vault: 'open', login: null, signIn: yes, create: yes, email: 'asha@example.com', stage: null, ...state };
  views = [];
  done = vi.fn();
  api = {
    state: vi.fn(async () => s),
    signIn: vi.fn(async (step: string) => ({ username: 'asha@example.com', password: step === 'password' ? 'saved-pw' : '' })),
    wantCreate: vi.fn(async () => { s.stage = 'create_wanted'; }),
    create: vi.fn(async () => ({ username: 'asha@example.com', password: 'random-pw' })),
    pressed: vi.fn(async () => undefined),
    outcome: vi.fn(async (o: string) => { s.stage = null; if (o === 'no_account') s.login = login('absent'); if (o === 'created') s.login = login('new'); }),
    code: vi.fn(async () => { const r = { mailbox: true, code: s.codeAsked ? '482913' : null }; s.codeAsked = true; return r; }),
    openVault: vi.fn(),
  };
  const flow = createAccountFlow({ doc: document, api, render: (v) => views.push(v), fillRest: async () => undefined, done, sleep: () => new Promise((r) => setTimeout(r, 1)), replySeconds: 3, codeSeconds: 15 });
  stop = flow.stop;
  return flow;
}
beforeEach(() => { document.body.innerHTML = ''; });

describe('signing in', () => {
  it('uses the saved login once and carries on when the form is gone', async () => {
    const f = start(IN, { login: login('works') });
    let typed = '';
    $('#go').onclick = () => { typed = $('#p').value; document.body.innerHTML = '<h1>Apply</h1>'; };
    await f.run();
    expect(typed).toBe('saved-pw');
    expect(api.outcome).toHaveBeenCalledWith('signed_in');
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('a refusal stops it: no second press, no new account', async () => {
    const f = start(IN, { login: login('works') });
    const clicks = vi.fn(() => { $('#err').textContent = 'Incorrect email or password.'; });
    $('#go').onclick = clicks;
    await f.run();
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(api.outcome).toHaveBeenCalledWith('failed');
    expect(labels()).toEqual(['Open my logins', 'Try once more']);
    expect(api.create).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });
  it('does not try a login that failed before', async () => {
    const f = start(IN, { login: login('failed') });
    await f.run();
    expect(api.signIn).not.toHaveBeenCalled();
  });
  it('handles the email first, then the password', async () => {
    const f = start('<h1>Sign in</h1><form><input type="email" name="email" id="u"><button type="button" id="go">Continue</button></form>', { login: login('works') });
    $('#go').onclick = () => {
      document.body.innerHTML = '<form><input type="password" id="p"><button type="button" id="go">Sign in</button></form>';
      $('#go').onclick = () => { document.body.innerHTML = '<h1>Apply</h1>'; };
    };
    await f.run();
    expect(api.signIn.mock.calls.map((c: any[]) => c[0])).toEqual(['email', 'password']);
    expect(done).toHaveBeenCalled();
  });
  it('offers an account when the site says there is none, and still waits for the user', async () => {
    const f = start(IN, { login: login('works') });
    $('#go').onclick = () => { $('#err').textContent = 'No account found for this email.'; };
    await f.run();
    expect(api.outcome).toHaveBeenCalledWith('no_account');
    expect(last().status).toContain('says there is no account');
    expect(labels()).toContain('I have no account, create one');
    expect(api.create).not.toHaveBeenCalled();
  });
  it('after a page load, a sign-in form again means it was refused', async () => {
    await start(IN, { login: login('trying'), stage: 'password_sent' }).run(true);
    expect(api.outcome).toHaveBeenCalledWith('failed');
    expect(api.signIn).not.toHaveBeenCalled();
  });
  const CODE = '<h1>Enter the code</h1><p>We sent you a code.</p><form><input id="c" name="code" aria-label="Code from your email"><div role="alert" id="err"></div><button type="button" id="go">Verify</button></form>';
  const code = (html: string) => start(html, { login: login('trying'), stage: 'password_sent' });

  it('waits for the emailed code, enters it once and carries on', async () => {
    const f = code(CODE);
    let typed = '';
    const clicks = vi.fn(() => { typed = $('#c').value; document.body.innerHTML = '<h1>Apply</h1>'; });
    $('#go').onclick = clicks;
    await f.run(true);
    expect([typed, clicks.mock.calls.length]).toEqual(['482913', 1]);
    expect(api.outcome).toHaveBeenCalledWith('signed_in');
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('fills a box for each character', async () => {
    const f = code(`<h1>Enter code</h1><p>We sent you a code.</p><form>${'<input maxlength="1">'.repeat(6)}<button type="button" id="go">Verify</button></form>`);
    let typed = '';
    $('#go').onclick = () => { typed = Array.from(document.querySelectorAll('input')).map((i) => i.value).join(''); document.body.innerHTML = ''; };
    await f.run(true);
    expect(typed).toBe('482913');
  });
  it('a refused code is not tried again, and does not count against the login', async () => {
    const f = code(CODE);
    const clicks = vi.fn(() => { $('#err').textContent = 'Invalid code.'; });
    $('#go').onclick = clicks;
    await f.run(true);
    expect(clicks).toHaveBeenCalledTimes(1);
    expect(last().status).toContain('did not take the emailed code');
    await start(CODE, { login: login('trying'), stage: 'password_sent', codeAsked: true }).run(true);
    expect($('#c').value).toBe('');
    expect(api.outcome).not.toHaveBeenCalled();
  });
  it.each([
    ['no mailbox is connected', CODE, { mailbox: false, code: null }],
    ['the code went to a phone', CODE.replace('sent you a code', 'sent a text message with your verification code'), { mailbox: true, code: '482913' }],
    ['no email came', CODE, { mailbox: true, code: null }],
  ])('asks the user when %s, then carries on once they did it', async (_, html, reply) => {
    const f = code(html);
    api.code.mockImplementation(async () => reply);
    await f.run(true);
    expect($('#c').value).toBe('');
    expect(last().status).toContain('Do that on this page yourself');
    expect(done).not.toHaveBeenCalled();
    document.body.innerHTML = '<h1>Apply</h1>';
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('carries on when the logins are unlocked, or the password is corrected', async () => {
    await start(IN, { vault: 'locked', login: login('works') }).run();
    $('#go').onclick = () => { document.body.innerHTML = ''; };
    s.vault = 'open';
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
    await start(IN, { login: login('failed') }).run();
    $('#go').onclick = () => { document.body.innerHTML = ''; };
    await settle();
    expect(api.signIn).not.toHaveBeenCalled();
    s.login = login('new');
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
  });
  it('a code page without a box is left to the user', async () => {
    await start('<h1>Verify your email</h1><p>We sent you a link.</p>', { login: login('trying'), stage: 'password_sent' }).run(true);
    expect(last().status).toContain('confirm your email');
    expect(done).not.toHaveBeenCalled();
  });
  it.each([['locked', 'Unlock'], ['none', 'Set up']])('asks for the vault when it is %s', async (vault: any, text) => {
    await start(IN, { vault }).run();
    expect(last().status).toContain(text);
    expect(api.signIn).not.toHaveBeenCalled();
  });
});

describe('creating an account', () => {
  it('asks first when there is no login', async () => {
    await start(UP).run();
    expect(last().note).toContain('asha@example.com');
    expect(api.create).not.toHaveBeenCalled();
  });
  it('is not offered where it is not allowed, and says why', async () => {
    await start(UP, { create: { allowed: false, reason: 'Terms not cleared.' } }).run();
    expect(labels()).toEqual(['I have an account']);
    expect(last().note).toContain('Terms not cleared.');
  });
  it('fills the form, and leaves the terms and the button to the user', async () => {
    const f = start(UP);
    const clicked = vi.fn();
    $('#go').onclick = clicked;
    await f.run();
    press('I have no account, create one');
    await settle();
    expect([$('#u').value, $('#p').value, $('#p2').value]).toEqual(['asha@example.com', 'random-pw', 'random-pw']);
    expect($('#terms').checked).toBe(false);
    expect(clicked).not.toHaveBeenCalled();
    expect(last().status).toContain('tick what you agree to');
    $('#err').textContent = 'An account with this email already exists.';
    await settle();
    expect(api.outcome).toHaveBeenCalledWith('exists');
  });
  it('a form that is gone without a press does not count as an account', async () => {
    const f = start(UP);
    await f.run();
    press('I have no account, create one');
    await settle();
    document.body.innerHTML = '<h1>Our terms</h1>';
    await settle();
    expect(last().status).toContain('Did you create the account');
    expect(api.outcome).not.toHaveBeenCalled();
  });
  it('after the press and a page load it signs in with the new login', async () => {
    const f = start(IN, { login: login('draft'), stage: 'create_sent' });
    $('#go').onclick = () => { document.body.innerHTML = '<h1>Apply</h1>'; };
    await f.run(true);
    await settle();
    expect(api.outcome.mock.calls.map((c: any[]) => c[0])).toEqual(['created', 'signed_in']);
    expect(done).toHaveBeenCalled();
  });
});
