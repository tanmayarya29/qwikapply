// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createVault, newPassword, openVault } from './crypto';
import { createAccountService, type Sender } from './service';
import { loginOrigin } from './sites';
import { LOCK_AFTER_MS, Vault } from './vault';

const area = () => {
  const m = new Map<string, any>();
  return {
    m,
    get: async (k: string) => (m.has(k) ? { [k]: structuredClone(m.get(k)) } : {}),
    set: async (o: Record<string, unknown>) => void Object.entries(o).forEach(([k, v]) => m.set(k, structuredClone(v))),
    remove: async (k: string | string[]) => void [k].flat().forEach((x) => m.delete(x)),
  };
};
const PASS = 'made up passphrase';
const SITE = 'http://localhost:8099';

let disk: ReturnType<typeof area>, memory: ReturnType<typeof area>, now: number, vault: Vault;
beforeEach(async () => {
  [disk, memory, now] = [area(), area(), 1_000_000];
  vault = new Vault(disk, memory, () => now, 1000);
  await vault.create(PASS);
});

describe('the vault', () => {
  it('writes nothing readable to disk: no password, username or site', async () => {
    await vault.save(SITE, 'asha@example.com', 'made-up-pw-1');
    const written = JSON.stringify([...disk.m]);
    for (const s of ['made-up-pw-1', 'asha', 'localhost', PASS]) expect(written).not.toContain(s);
    expect((await vault.find(SITE))!.password).toBe('made-up-pw-1');
  });
  it('needs the right passphrase, and opens again with it', async () => {
    await vault.save(SITE, 'asha', 'pw');
    await vault.lock();
    expect(await vault.status()).toBe('locked');
    await expect(vault.find(SITE)).rejects.toThrow('Unlock');
    await expect(vault.unlock('another passphrase')).rejects.toThrow('not right');
    await vault.unlock(PASS);
    expect((await vault.find(SITE))!.password).toBe('pw');
  });
  it('locks itself after a while', async () => {
    now += LOCK_AFTER_MS;
    expect(await vault.status()).toBe('locked');
    expect(memory.m.size).toBe(0);
  });
  it('notices a changed file', async () => {
    const { file } = await createVault(PASS, 1000);
    await expect(openVault({ ...file, key: file.logins }, PASS)).rejects.toThrow();
  });
  it('finds a login on its exact origin only', async () => {
    await vault.save(`${SITE}/login?x=1`, 'asha', 'pw');
    for (const o of ['http://localhost:8098', 'https://localhost:8099', 'http://a.localhost:8099', 'http://localhost']) expect(await vault.find(o)).toBeNull();
  });
  it('keeps both of two saves made at once', async () => {
    await Promise.all([vault.save(SITE, 'a', 'p'), vault.save('http://localhost:1', 'b', 'p')]);
    expect(await vault.list()).toHaveLength(2);
  });
  it('never lists passwords', async () => {
    await vault.save(SITE, 'a', 'made-up-pw-1');
    expect(JSON.stringify(await vault.list())).not.toContain('made-up-pw-1');
  });
  it('refuses a short passphrase and a second vault', async () => {
    await expect(createVault('short')).rejects.toThrow('12');
    await expect(vault.create(PASS)).rejects.toThrow('already');
  });
});

it('real sites are closed unless the build opens them, and http never is', () => {
  expect(loginOrigin('https://jobs.example.com/x', false)).toBeNull();
  expect(loginOrigin('https://jobs.example.com/x', true)).toBe('https://jobs.example.com');
  expect(loginOrigin('http://jobs.example.com/x', true)).toBeNull();
  expect(loginOrigin('https://localhost.example.com', false)).toBeNull();
  expect(loginOrigin('https://jobs.example.com@localhost/', false)).toBeNull();
});

it('random passwords are long, mixed and never the same', () => {
  const all = Array.from({ length: 200 }, () => newPassword());
  expect(new Set(all).size).toBe(200);
  for (const p of all) {
    expect(p).toHaveLength(20);
    for (const re of [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/]) expect(p).toMatch(re);
  }
  expect(() => newPassword(8)).toThrow('short');
});

describe('what a page may ask for', () => {
  const page: Sender = { id: 'x', tab: { id: 7 }, frameId: 0, origin: SITE, url: `${SITE}/login` };
  const yes = { allowed: true, reason: '' };
  let rules: any, log: any, codes: any, svc: ReturnType<typeof createAccountService>;
  const state = async () => (await vault.find(SITE))?.state;
  beforeEach(() => {
    rules = { signIn: yes, create: yes, email: 'asha@example.com', mayStore: true };
    log = vi.fn(async () => undefined);
    codes = vi.fn(async () => ({ mailbox: true, code: '482913' }));
    svc = createAccountService({ vault, memory, check: async () => rules, code: async (...a) => codes(...a), log, openVaultPage: async () => undefined, extensionUrl: 'chrome-extension://x/', now: () => now });
  });
  const signIn = (again = false, from = page) => svc.account({ type: 'accountSignIn', step: 'password', again }, from) as Promise<any>;

  it('gives the login to the top frame of its own site only', async () => {
    await vault.save(SITE, 'asha', 'pw');
    await expect(signIn(false, { ...page, frameId: 3 })).rejects.toThrow('Not allowed');
    await expect(signIn(false, { ...page, tab: undefined })).rejects.toThrow('Not allowed');
    await expect(signIn(false, { ...page, origin: 'http://localhost:1' })).rejects.toThrow('no saved login');
    expect(await signIn()).toEqual({ username: 'asha', password: 'pw' });
  });
  it('tries once: after a refusal, or an unclear end, only the user can ask again', async () => {
    await vault.save(SITE, 'asha', 'pw');
    await signIn();
    await expect(signIn()).rejects.toThrow('last time');
    await svc.account({ type: 'accountOutcome', outcome: 'failed' }, page);
    expect(await state()).toBe('failed');
    await expect(signIn()).rejects.toThrow('last time');
    await signIn(true);
    await svc.account({ type: 'accountOutcome', outcome: 'signed_in' }, page);
    expect(await state()).toBe('works');
  });
  it('keeps the password back on the email step', async () => {
    await vault.save(SITE, 'asha', 'pw');
    expect(await svc.account({ type: 'accountSignIn', step: 'email' }, page)).toEqual({ username: 'asha', password: '' });
    expect(await signIn()).toEqual({ username: 'asha', password: 'pw' }); // the second half of the same try
    await expect(signIn()).rejects.toThrow('last time');
  });
  it('stops at once when the switch goes off', async () => {
    await vault.save(SITE, 'asha', 'pw');
    rules.signIn = { allowed: false, reason: 'Off.' };
    await expect(signIn()).rejects.toThrow('Off.');
    expect(await state()).toBe('new');
  });
  it('makes an account only after the user asked, and saves the password before the page has it', async () => {
    await expect(svc.account({ type: 'accountCreate' }, page)).rejects.toThrow('Choose');
    await svc.account({ type: 'accountWantCreate' }, page);
    const made: any = await svc.account({ type: 'accountCreate', maxLength: 16 }, page);
    expect(made.username).toBe('asha@example.com');
    expect(made.password).toHaveLength(16);
    expect(await vault.find(SITE)).toMatchObject({ password: made.password, state: 'draft' });
    // Asked again before the site confirmed: the same password, so the form and the vault agree.
    expect(((await svc.account({ type: 'accountCreate', maxLength: 16 }, page)) as any).password).toBe(made.password);
    await svc.account({ type: 'accountPressed' }, page);
    await svc.account({ type: 'accountOutcome', outcome: 'created' }, page);
    expect(await state()).toBe('new');
  });
  it('never replaces a login that may still be good', async () => {
    await vault.save(SITE, 'asha', 'mine');
    await signIn();
    await svc.account({ type: 'accountOutcome', outcome: 'failed' }, page);
    await svc.account({ type: 'accountWantCreate' }, page);
    await expect(svc.account({ type: 'accountCreate' }, page)).rejects.toThrow('already a saved login');
  });
  it('does not reuse the user’s own password when the site says there is no such account', async () => {
    await vault.save(SITE, 'asha@example.com', 'mine-mine-mine');
    await signIn();
    await svc.account({ type: 'accountOutcome', outcome: 'no_account' }, page);
    await svc.account({ type: 'accountWantCreate' }, page);
    expect(((await svc.account({ type: 'accountCreate' }, page)) as any).password).not.toBe('mine-mine-mine');
  });
  it('drops our password when the site already has an account for that email', async () => {
    await svc.account({ type: 'accountWantCreate' }, page);
    await svc.account({ type: 'accountCreate' }, page);
    await svc.account({ type: 'accountOutcome', outcome: 'exists' }, page);
    expect(await vault.find(SITE)).toBeNull();
  });
  it('tells the page and the server no password, and lets no page manage the vault', async () => {
    await vault.save(SITE, 'asha', 'made-up-pw-1');
    expect(JSON.stringify(await svc.account({ type: 'accountState' }, page))).not.toContain('made-up-pw-1');
    await signIn();
    expect(JSON.stringify(log.mock.calls)).toBe(JSON.stringify([[SITE, 'sign_in_tried']]));
    await expect(svc.manage({ type: 'vaultExport' }, page)).rejects.toThrow('Not allowed');
    await expect(svc.manage({ type: 'vaultReveal', origin: SITE }, { ...page, url: 'https://chrome-extension.example/' })).rejects.toThrow('Not allowed');
    expect(await svc.manage({ type: 'vaultReveal', origin: SITE }, { url: 'chrome-extension://x/vault.html' })).toBe('made-up-pw-1');
  });
  it('imports the picked logins together, or none of them', async () => {
    await vault.save(SITE, 'old', 'p0');
    await vault.saveAll([{ url: SITE, username: 'asha', password: 'p1' }, { url: 'http://localhost:1', username: 'asha', password: 'p2' }]);
    expect((await vault.all()).map((l) => [l.username, l.password, l.state])).toEqual([['asha', 'p1', 'new'], ['asha', 'p2', 'new']]);
    const bad = [{ url: 'http://localhost:2', username: 'x', password: 'x' }, { url: 'http://shop.example.com', username: 'x', password: 'x' }];
    await expect(vault.saveAll(bad)).rejects.toThrow('can’t be saved');
    await expect(vault.saveAll([bad[0]!, { ...bad[0]!, username: 'y' }])).rejects.toThrow('one login for each site');
    expect(await vault.list()).toHaveLength(2);
  });
  it('saves a login only where the server lets this user', async () => {
    rules.mayStore = false;
    await expect(svc.manage({ type: 'vaultSave', url: SITE, username: 'a', password: 'b' }, { url: 'chrome-extension://x/vault.html' })).rejects.toThrow('security test');
  });
  it('looks for a code only after a sign-in or sign-up sent in this tab, and keeps the new account', async () => {
    const code = () => svc.account({ type: 'accountCode' }, page) as Promise<any>;
    expect(await code()).toEqual({ mailbox: false, code: null });
    await svc.account({ type: 'accountWantCreate' }, page);
    await svc.account({ type: 'accountCreate' }, page);
    expect((await code()).code).toBeNull();
    expect(codes).not.toHaveBeenCalled();
    await svc.account({ type: 'accountPressed' }, page);
    expect((await code()).code).toBe('482913');
    expect(codes).toHaveBeenCalledWith(SITE, now);
    expect(await state()).toBe('new');
    expect(await svc.account({ type: 'accountState' }, page)).toMatchObject({ stage: 'create_sent', codeAsked: true });
  });
  it('imports only from the logins page, and only where the server lets this user', async () => {
    const own = { url: 'chrome-extension://x/vault.html' };
    const send = (from: Sender) => svc.manage({ type: 'vaultImport', logins: [{ url: SITE, username: 'a', password: 'b' }] }, from);
    await expect(send(page)).rejects.toThrow('Not allowed');
    rules.mayStore = false;
    await expect(send(own)).rejects.toThrow('security test');
    expect(await vault.list()).toHaveLength(0);
    rules.mayStore = true;
    await send(own);
    expect(await state()).toBe('new');
  });
});
