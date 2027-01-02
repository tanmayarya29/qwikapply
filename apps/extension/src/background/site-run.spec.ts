import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSiteRunner, jobAddress } from './site-run';

const area = () => {
  const data: Record<string, unknown> = {};
  return { data, get: async (k: string) => ({ [k]: data[k] }), set: async (o: object) => void Object.assign(data, o), remove: async (k: string) => void delete data[k] };
};
let session: ReturnType<typeof area>;
let tabs: { create: any; update: any; remove: any };
let permitted: boolean;
const page = { url: 'https://www.instahyre.com/candidate/opportunities/', frameId: 0, tab: { id: 7 } } as never;

beforeEach(() => {
  session = area();
  permitted = true;
  tabs = { create: vi.fn(async () => ({ id: 7 })), update: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) };
  vi.stubGlobal('chrome', { storage: { session, local: area() }, tabs, permissions: { contains: async () => permitted }, scripting: { executeScript: vi.fn(async () => [{ result: '/job-12-dev-at-acme/' }]) } });
});
afterEach(() => vi.unstubAllGlobals());
const runner = (allowed = true, due: string[] = []) => {
  const api = vi.fn(async (_path: string, _init?: unknown) => ({ due, sites: [{ site: 'instahyre', allowed }] }) as any);
  return { api, r: createSiteRunner(api, async () => true) };
};

it('opens one background tab when the server allows it, and none otherwise', async () => {
  await runner(false).r.tick();
  expect(tabs.create).not.toHaveBeenCalled();
  const { r } = runner();
  await r.tick();
  await r.tick();
  expect(tabs.create).toHaveBeenCalledTimes(1);
  expect(tabs.create.mock.calls[0][0].active).toBe(false);
});

it('asks nothing until the user let the extension on the site', async () => {
  permitted = false;
  const { r, api } = runner();
  await r.tick();
  expect(api).not.toHaveBeenCalled();
});

it('rests when the user closes the tab, and leaves the tab open where the site stepped in', async () => {
  const { r } = runner();
  await r.tick();
  await r.closed(7);
  await r.tick();
  expect(tabs.create).toHaveBeenCalledTimes(1);
  delete session.data['siteRest:instahyre'];
  await r.tick();
  await r.handle({ type: 'siteEnd', end: 'stopped' }, page);
  expect(tabs.remove).not.toHaveBeenCalled();
});

it('lets only its own tab start and submit', async () => {
  const { r, api } = runner();
  await expect(r.handle({ type: 'siteSubmit', applicationId: 'a' }, page)).rejects.toThrow('no such task');
  expect(await r.handle({ type: 'siteTask' }, page)).toBe(null);
  await r.tick();
  await r.handle({ type: 'siteSubmit', applicationId: 'a' }, page);
  expect(api).toHaveBeenLastCalledWith('/extension/site-apply/instahyre/a/submit', { method: 'POST' });
  expect(await r.handle({ type: 'siteJobUrl' }, page)).toEqual({ url: 'https://www.instahyre.com/job-12-dev-at-acme/' });
  await expect(r.handle({ type: 'siteSubmit', applicationId: 'a' }, { url: 'https://evil.example/', frameId: 0, tab: { id: 7 } } as never)).rejects.toThrow();
});

it('takes only a job’s address from the page', () => {
  for (const bad of ['https://evil.example/job-1-x/', '//evil.example/job-1-x', '/job-1-../evil/', '/login/', null, 5]) expect(jobAddress('instahyre', bad)).toBe(null);
  expect(jobAddress('instahyre', '/job-12-sr.-backend-engineer/')).toBe('https://www.instahyre.com/job-12-sr.-backend-engineer/');
  expect(jobAddress('instahyre', 'https://www.instahyre.com/job-12-backend-at-superlaw/?utm=1')).toBe('https://www.instahyre.com/job-12-backend-at-superlaw/');
  expect(jobAddress('naukri', 'https://www.naukri.com/job-listings-backend-123')).toBe('https://www.naukri.com/job-listings-backend-123');
  expect(jobAddress('naukri', 'https://evil.example/job-listings-123')).toBe(null);
  expect(jobAddress('foundit', 'https://www.foundit.in/job/backend-engineer-12345')).toBe('https://www.foundit.in/job/backend-engineer-12345');
  expect(jobAddress('foundit', 'https://evil.example/job/backend-12345')).toBe(null);
});

it('reads the profile first when that is due, even with applying off', async () => {
  const { r, api } = runner(false, ['instahyre']);
  await r.tick();
  expect(tabs.update.mock.calls[0][1].url).toContain('/candidate/profile/');
  expect(await r.handle({ type: 'siteTask' }, page)).toEqual({ profile: true });
  await r.handle({ type: 'siteProfile', text: 'x', skills: [] }, page);
  expect(api).toHaveBeenLastCalledWith('/extension/site-profile', { method: 'PUT', body: { site: 'instahyre', text: 'x', skills: [] } });
});

it('starts immediately on siteRunNow, clearing any rest timer, and returns reason when refused', async () => {
  session.data['siteRest:instahyre'] = Date.now() + 60 * 60_000;
  const blocked = runner(false);
  expect(await blocked.r.handle({ type: 'siteRunNow', site: 'instahyre' }, page)).toMatchObject({ started: false });
  expect(tabs.create).not.toHaveBeenCalled();

  const { r } = runner(true);
  expect(await r.handle({ type: 'siteRunNow', site: 'instahyre' }, page)).toEqual({ started: true });
  expect(tabs.create).toHaveBeenCalledTimes(1);
  expect(session.data['siteRest:instahyre']).toBeUndefined();
});

it('clears a dead tab immediately and keeps empty rest short (10m)', async () => {
  const get = vi.fn(async (id: number) => {
    if (id === 999) throw new Error('No tab with id');
    return { id };
  });
  vi.stubGlobal('chrome', { storage: { session, local: area() }, tabs: { ...tabs, get }, permissions: { contains: async () => true }, scripting: { executeScript: vi.fn(async () => []) } });
  session.data['siteRun'] = { site: 'instahyre', tabId: 999, at: Date.now() };
  const { r } = runner(true);
  expect(await r.handle({ type: 'siteRunNow', site: 'instahyre' }, page)).toEqual({ started: true });
  expect(tabs.create).toHaveBeenCalledTimes(1);

  const before = Date.now();
  await r.handle({ type: 'siteEnd', end: 'empty' }, { url: 'https://www.instahyre.com/candidate/opportunities/', frameId: 0, tab: { id: 7 } } as never);
  const rest = session.data['siteRest:instahyre'] as number;
  expect(rest - before).toBeLessThan(15 * 60_000);
});

it('keeps what it pressed Apply for while the tab changes pages, and opens no page over and over', async () => {
  const unfinished = [
    { site: 'naukri', applicationId: 'old', url: 'https://www.naukri.com/job-listings-a-1', title: 'A', company: 'A', pressed: true },
    { site: 'naukri', applicationId: 'idle', url: 'https://www.naukri.com/job-listings-b-2', title: 'B', company: 'B', pressed: false },
    { site: 'foundit', applicationId: 'other', url: 'https://www.foundit.in/job/c-3', title: 'C', company: 'C', pressed: true },
  ];
  const api = vi.fn(async (_path: string, _init?: unknown) => ({ due: [], applicationId: 'new', sites: [{ site: 'naukri', allowed: true }], unfinished }) as any);
  const r = createSiteRunner(api, async () => true);
  const on = { url: 'https://www.naukri.com/mnjuser/recommendedjobs', frameId: 0, tab: { id: 7 } } as never;
  await r.tick();
  const task = async () => (await r.handle({ type: 'siteTask' }, on)) as { check: { applicationId: string } | null; retry: { applicationId: string }[] };
  expect(await task()).toMatchObject({ check: { applicationId: 'old' }, retry: [{ applicationId: 'idle' }] });
  for (let i = 0; i < 2; i++) await r.handle({ type: 'siteGoing', url: unfinished[0].url }, on);
  await r.handle({ type: 'siteGiveUp', url: unfinished[1].url }, on);
  expect(await task()).toMatchObject({ check: null, retry: [] });

  await r.handle({ type: 'siteStart', url: 'https://www.naukri.com/job-listings-n-9', title: 'N', company: 'N' }, on);
  expect((await task()).check).toBe(null);
  await r.handle({ type: 'siteSubmit', applicationId: 'new' }, on);
  expect((await task()).check).toMatchObject({ applicationId: 'new', latest: true });
  await r.handle({ type: 'siteResult', applicationId: 'new', result: { outcome: 'submitted' } }, on);
  expect((await task()).check).toBe(null);
  await expect(r.handle({ type: 'siteGoing', url: 'https://evil.example/' }, on)).rejects.toThrow();
});
