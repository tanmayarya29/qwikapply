import { describe, expect, it, vi } from 'vitest';
import { SiteAccountsService } from './site-accounts.service';
import { siteRule } from './site-rules';

const ON = new Date();
function setup(o: { settings?: object | null; off?: string[]; profileEmail?: string | null } = {}) {
  const prisma: any = {
    siteAccountSettings: {
      findUnique: vi.fn(async () => (o.settings === undefined ? { signInAt: ON, createAt: ON, realLoginsAt: ON } : o.settings)),
      upsert: vi.fn(async () => ({})),
    },
    featureSwitch: { count: vi.fn(async ({ where }: any) => (o.off ?? []).filter((k) => where.key.in.includes(k)).length), upsert: vi.fn(), findMany: vi.fn(async () => (o.off ?? []).map((key) => ({ key }))) },
    user: { findUniqueOrThrow: vi.fn(async () => ({ email: 'login@example.com' })) },
    applicationProfile: { findUnique: vi.fn(async () => ({ email: o.profileEmail ?? null })) },
  };
  const audit: any = { record: vi.fn(async () => undefined) };
  const gmail: any = { findSiteCode: vi.fn(async () => ({ mailbox: true, code: '482913' })) };
  return { svc: new SiteAccountsService(prisma, audit, gmail), prisma, audit, gmail };
}

describe('site rules', () => {
  it.each(['https://www.linkedin.com/login', 'https://linkedin.com', 'https://www.instahyre.com/', 'https://my.greenhouse.io/', 'https://in.indeed.com/', 'https://www.naukri.com/nlogin/login'])('no sign-in or account on %s', (url) => {
    expect(siteRule(url)).toMatchObject({ signIn: false, create: false });
  });
  it('an unknown site may be signed in to with a saved login, but gets no new account', () => {
    expect(siteRule('https://acme.wd5.myworkdayjobs.com')).toMatchObject({ signIn: true, create: false });
    expect(siteRule('https://notlinkedin.com')).toMatchObject({ signIn: true, create: false });
    expect(siteRule('https://constructor')).toMatchObject({ create: false });
  });
  it('refuses plain http and look-alikes of the test hosts', () => {
    expect(siteRule('http://jobs.example.com')).toBeNull();
    expect(siteRule('https://localhost.example.com')).toMatchObject({ test: false, create: false });
  });
});

describe('what the extension may do', () => {
  it('nothing without consent, and each consent stands alone', async () => {
    const none = await setup({ settings: null }).svc.check('u1', 'http://localhost:9');
    expect([none.signIn.allowed, none.create.allowed]).toEqual([false, false]);
    const some = await setup({ settings: { signInAt: ON, createAt: null } }).svc.check('u1', 'http://localhost:9');
    expect([some.signIn.allowed, some.create.allowed]).toEqual([true, false]);
  });
  it('keeps real sites closed for everyone who was not let in from the terminal', async () => {
    const r = await setup({ settings: { signInAt: ON, createAt: ON, realLoginsAt: null } }).svc.check('u1', 'https://jobs.example.com');
    expect(r).toMatchObject({ mayStore: false, signIn: { allowed: false }, create: { allowed: false } });
    expect((await setup().svc.check('u1', 'https://jobs.example.com')).signIn.allowed).toBe(true);
  });
  it('signs in anywhere for a user who chose that, but makes no account where tools are ruled out', async () => {
    const chose = (o: object = {}) => setup({ settings: { signInAt: ON, createAt: ON, realLoginsAt: ON, anySiteAt: ON, ...o } }).svc;
    expect(await chose().check('u1', 'https://www.instahyre.com/login/')).toMatchObject({ signIn: { allowed: true }, create: { allowed: false } });
    expect(await chose().check('u1', 'https://careers.example.com')).toMatchObject({ signIn: { allowed: true }, create: { allowed: true } });
    expect(await chose({ signInAt: null, createAt: null }).check('u1', 'https://careers.example.com')).toMatchObject({ signIn: { allowed: false }, create: { allowed: false } });
    expect(await chose({ realLoginsAt: null }).check('u1', 'https://careers.example.com')).toMatchObject({ mayStore: false, signIn: { allowed: false } });
    expect((await chose().check('u1', 'http://careers.example.com')).signIn.allowed).toBe(false);
  });
  it.each([['site_accounts'], ['site_accounts:jobs.example.com']])('stops at the switch %s', async (key) => {
    expect((await setup({ off: [key] }).svc.check('u1', 'https://jobs.example.com')).signIn.allowed).toBe(false);
  });
  it('a stop for another site changes nothing', async () => {
    expect((await setup({ off: ['site_accounts:other.com'] }).svc.check('u1', 'https://jobs.example.com')).signIn.allowed).toBe(true);
  });
  it('uses the profile email for new accounts, else the sign-in email', async () => {
    expect((await setup({ profileEmail: 'me@example.com' }).svc.check('u1', 'http://localhost')).email).toBe('me@example.com');
    expect((await setup().svc.check('u1', 'http://localhost')).email).toBe('login@example.com');
  });
});

it('changing one consent leaves the other as it was, and is logged', async () => {
  const { svc, prisma, audit } = setup();
  await svc.set('u1', { create: false });
  expect(prisma.siteAccountSettings.upsert.mock.calls[0][0].update).toEqual({ signInAt: undefined, createAt: null });
  expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'site_accounts.consent' }));
});

it('logs the site and the event only', async () => {
  const { svc, audit } = setup();
  await svc.log('u1', { url: 'https://jobs.example.com/login?email=me@example.com', event: 'signed_in' });
  expect(audit.record).toHaveBeenCalledWith({ userId: 'u1', actor: 'u1', action: 'site_accounts.used', target: 'jobs.example.com', meta: { event: 'signed_in' } });
});

it('looks for a code only with consent, for that site, and never far back', async () => {
  const on = setup();
  expect(await on.svc.code('u1', 'https://careers.example.com/x', 0)).toEqual({ mailbox: true, code: '482913' });
  const [user, host, since] = on.gmail.findSiteCode.mock.calls[0];
  expect([user, host]).toEqual(['u1', 'careers.example.com']);
  expect(Date.now() - since.getTime()).toBeLessThan(16 * 60_000);
  const off = setup({ settings: { signInAt: null, createAt: null, realLoginsAt: ON } });
  expect(await off.svc.code('u1', 'https://careers.example.com', Date.now())).toEqual({ mailbox: false, code: null });
  expect(off.gmail.findSiteCode).not.toHaveBeenCalled();
});

it('lists the sites that are stopped one by one', async () => {
  expect(await setup({ off: ['site_accounts:a.com'] }).svc.getSwitch()).toEqual({ enabled: true, stoppedHosts: ['a.com'] });
});
