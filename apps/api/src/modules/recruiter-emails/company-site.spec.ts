import { describe, expect, it, vi } from 'vitest';
import { hiringAddresses } from './addresses';
import { CompanyAddressFinder } from './company-address-finder';
import { findHiringAddress, pagesLinked, robotsAllow, sitesToTry, type CompanyToFind } from './company-site';

const acme = (o: Partial<CompanyToFind> = {}): CompanyToFind => ({ name: 'Acme Robotics Inc.', domain: null, boardToken: null, jobs: [{ title: 'Backend Engineer', description: 'Build robots.' }], ...o });
const TITLE = '<title>Acme Robotics | Robots</title>';
/** Serves the given pages; anything else does not exist. */
const site = (pages: Record<string, string>) => {
  const asked: string[] = [];
  const read = vi.fn(async (url: string) => {
    asked.push(url);
    return url in pages ? { url, html: pages[url] } : null;
  });
  return { read, asked, find: (c = acme()) => findHiringAddress(c, read, async () => {}) };
};
const HOME = 'https://acmerobotics.com/';
const CAREERS = 'https://acmerobotics.com/careers';
const mail = '<p>Send your CV to <a href="mailto:jobs@acmerobotics.com">us</a></p>';

describe('addresses on a company’s own site', () => {
  it('keeps the ones offered for jobs', () => {
    expect(hiringAddresses('Please direct all job inquiries to work@acme.example.').map((a) => a.email)).toEqual(['work@acme.example']);
    expect(hiringAddresses('Reach us. careers@acme.example. Thanks.').map((a) => a.email)).toEqual(['careers@acme.example']);
  });
  it.each([
    'Report recruitment scams to careers@acme.example.',
    'Our Grievance Officer for a job listing is asha@acme.example.',
    'For sales, write to hello@acme.example.',
    'Need an adjustment to apply? Write to hr@acme.example.',
  ])('leaves out: %s', (text) => expect(hiringAddresses(text)).toEqual([]));
});

describe('finding the address', () => {
  it('takes it from a site that names the company and carries its job', async () => {
    expect(await site({ [HOME]: TITLE, [CAREERS]: `<h2>Backend Engineer</h2>${mail}` }).find()).toEqual({ email: 'jobs@acmerobotics.com', url: CAREERS });
  });
  it('does not trust a namesake', async () => {
    expect(await site({ [HOME]: TITLE, [CAREERS]: `<h2>Florist</h2>${mail}` }).find()).toBeNull();
    expect(await site({ [HOME]: '<title>Something else</title>', [CAREERS]: `<h2>Backend Engineer</h2>${mail}` }).find()).toBeNull();
  });
  it('trusts the site the posting links to', async () => {
    const linked = acme({ jobs: [{ title: 'Backend Engineer', description: 'See https://www.acmerobotics.com/about and https://other.example' }] });
    expect(sitesToTry(linked)[0]).toEqual({ host: 'acmerobotics.com', sure: true });
    expect(await site({ [HOME]: TITLE, [CAREERS]: mail }).find(linked)).toMatchObject({ email: 'jobs@acmerobotics.com' });
  });
  it('knows the site by the city of the job, whichever name the city goes by', async () => {
    const pages = { [HOME]: TITLE, [CAREERS]: `Our office is in Bangalore. ${mail}` };
    expect(await site(pages).find(acme({ jobs: [{ title: 'Backend Engineer', description: '', location: 'Bengaluru, India' }] }))).toMatchObject({ email: 'jobs@acmerobotics.com' });
    expect(await site(pages).find(acme({ jobs: [{ title: 'Backend Engineer', description: '', location: 'Remote' }] }))).toBeNull();
  });
  it('follows the site’s own links, and takes the same name under another ending', async () => {
    const team = 'https://acmerobotics.com/company/join-the-team';
    const s = site({ [HOME]: `${TITLE}<a href="/company/join-the-team?x=1">Join</a><a href="https://other.example/careers">x</a><a href="/blog">b</a>`, [team]: '<h2>Backend Engineer</h2>Send your CV to careers@acmerobotics.io' });
    expect(await s.find()).toEqual({ email: 'careers@acmerobotics.io', url: team });
    expect(pagesLinked({ url: HOME, html: '<a href="/blog">b</a><a href="http://acmerobotics.com/jobs">j</a>' })).toEqual([]);
  });
  it('ignores another company’s address on the page', async () => {
    expect(await site({ [HOME]: TITLE, [CAREERS]: '<h2>Backend Engineer</h2>Send your CV to jobs@agency.example' }).find()).toBeNull();
  });
  it('keeps to robots.txt', async () => {
    const s = site({ 'https://acmerobotics.com/robots.txt': 'User-agent: *\nDisallow: /careers', [HOME]: TITLE, [CAREERS]: mail });
    expect(await s.find()).toBeNull();
    expect(s.asked).not.toContain(CAREERS);
    const shut = site({ 'https://acmerobotics.com/robots.txt': 'User-agent: *\nDisallow: /', [HOME]: TITLE });
    await shut.find();
    expect(shut.asked).not.toContain(HOME);
  });
  it.each([
    ['User-agent: Other\nDisallow: /', '/careers', true],
    ['User-agent: a\nUser-agent: *\nDisallow: /x/*.pdf # no\nDisallow:', '/x/a.pdf', false],
    ['User-agent: a\nUser-agent: *\nDisallow: /x/*.pdf', '/x/careers', true],
    ['User-agent: *\nDisallow: /*?', '/careers', true],
    ['User-agent: *\nDisallow: /*careers', '/en/careers', false],
    ['User-agent: *\nDisallow: /\nAllow: /careers', '/careers', true],
    ['User-agent: *\nDisallow: /\nAllow: /careers', '/contact', false],
    ['User-agent: *\nDisallow: /jobs$', '/jobs/1', true],
    ['User-agent: *\nDisallow: /jobs$', '/jobs', false],
    ['User-agent: QwikApply\nDisallow: /', '/', false],
  ])('reads robots.txt: %j leaves %s open: %s', (robots, path, yes) => {
    expect(robotsAllow(robots, path)).toBe(yes);
  });
});

describe('the regular run', () => {
  const world = (users: unknown[]) => {
    const update = vi.fn();
    const findMany = vi.fn(async (args: any) => [{ id: 'c1', name: 'Acme', domain: null, atsBoardToken: null, jobListings: [] }, { id: 'c2', name: 'Other', domain: null, atsBoardToken: null, jobListings: [] }].filter((c) => !args.where.id?.notIn.includes(c.id)));
    const prisma: any = { recruiterEmailSettings: { findMany: vi.fn(async () => users) }, company: { findMany, update } };
    return { update, findMany, finder: new CompanyAddressFinder(prisma, {} as any) };
  };
  const now = new Date('2026-12-26T06:00:00Z');
  it('reads nothing when nobody turned automatic emails on', async () => {
    const w = world([]);
    expect(await w.finder.runOnce(now)).toBe(0);
    expect(w.findMany).not.toHaveBeenCalled();
  });
  it('stores what it finds, and the check itself when a site fails', async () => {
    const w = world([{ userId: 'u1' }]);
    const find = vi.fn(async (c: CompanyToFind) => { if (c.name === 'Other') throw new Error('down'); return { email: 'jobs@acme.example', url: 'https://acme.example/careers' }; });
    expect(await w.finder.runOnce(now, find)).toBe(1);
    expect(w.findMany.mock.calls[0][0].where.jobListings.some.applications.some).toMatchObject({ appliedAt: { not: null } });
    expect(w.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { hiringEmail: 'jobs@acme.example', hiringEmailUrl: 'https://acme.example/careers', hiringEmailCheckedAt: now } });
    expect(w.update).toHaveBeenCalledWith({ where: { id: 'c2' }, data: { hiringEmail: null, hiringEmailUrl: null, hiringEmailCheckedAt: now } });
  });
});
