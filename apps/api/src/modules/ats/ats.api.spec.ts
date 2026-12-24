import { readFileSync } from 'fs';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../common/security/url-guard', () => ({
  assertPublicHttpUrl: vi.fn(async (u: string) => new URL(u)),
}));

import { assertPublicHttpUrl } from '../../common/security/url-guard';
import { AshbyAdapter } from './ashby.adapter';
import { AtsHttpError, atsFetchJson, ATS_USER_AGENT } from './ats-http';
import { GreenhouseAdapter } from './greenhouse.adapter';
import { LeverAdapter, parseLeverForm } from './lever.adapter';
import { SmartRecruitersAdapter } from './smartrecruiters.adapter';
import { WorkableAdapter, mapField } from './workable.adapter';

const fx = (n: string) => readFileSync(path.join(__dirname, '__fixtures__', n), 'utf8');
const json = (n: string) => JSON.parse(fx(n));

function mockFetch(routes: Record<string, { status?: number; body: unknown }[] | { status?: number; body: unknown }>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const counters: Record<string, number> = {};
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.startsWith(k));
    if (!key) return new Response('not found', { status: 404 });
    const r = routes[key];
    const list = Array.isArray(r) ? r : [r];
    const i = Math.min(counters[key] ?? 0, list.length - 1);
    counters[key] = (counters[key] ?? 0) + 1;
    const { status = 200, body } = list[i];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

beforeEach(() => {
  vi.mocked(assertPublicHttpUrl).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe('ats-http', () => {
  it('sends UA, runs SSRF guard, and retries once on 5xx', async () => {
    const { fn, calls } = mockFetch({ 'https://x.test/a': [{ status: 503, body: 'no' }, { body: { ok: true } }] });
    const res = await atsFetchJson<{ ok: boolean }>('https://x.test/a');
    expect(res.ok).toBe(true);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(assertPublicHttpUrl).toHaveBeenCalledWith('https://x.test/a');
    expect((calls[0].init!.headers as Record<string, string>)['User-Agent']).toBe(ATS_USER_AGENT);
    expect(ATS_USER_AGENT).toMatch(/^QwikApplyBot\/1\.0/);
  });

  it('gives up after one retry and does not retry 4xx', async () => {
    const m = mockFetch({ 'https://x.test/a': { status: 500, body: 'x' } });
    await expect(atsFetchJson('https://x.test/a')).rejects.toBeInstanceOf(AtsHttpError);
    expect(m.fn).toHaveBeenCalledTimes(2);
    const m2 = mockFetch({ 'https://x.test/b': { status: 404, body: 'x' } });
    await expect(atsFetchJson('https://x.test/b')).rejects.toMatchObject({ status: 404 });
    expect(m2.fn).toHaveBeenCalledTimes(1);
  });

  it('honours an aborted signal', async () => {
    mockFetch({ 'https://x.test/a': { body: {} } });
    const ac = new AbortController();
    ac.abort();
    await expect(atsFetchJson('https://x.test/a', { signal: ac.signal })).rejects.toBeDefined();
  });

  it('propagates SSRF guard rejection without fetching', async () => {
    vi.mocked(assertPublicHttpUrl).mockRejectedValueOnce(new Error('blocked'));
    const m = mockFetch({});
    await expect(atsFetchJson('http://10.0.0.1/x')).rejects.toThrow('blocked');
    expect(m.fn).not.toHaveBeenCalled();
  });

  it('rejects unsafe tokens before building URLs', async () => {
    mockFetch({});
    await expect(new GreenhouseAdapter().listJobs('../evil')).rejects.toThrow(/Invalid/);
    await expect(new LeverAdapter().listJobs('a/b')).rejects.toThrow(/Invalid/);
    await expect(new AshbyAdapter().listJobs('a?b')).rejects.toThrow(/Invalid/);
    await expect(new SmartRecruitersAdapter().listJobs('a/b')).rejects.toThrow(/Invalid/);
    await expect(new WorkableAdapter().listJobs('a?b')).rejects.toThrow(/Invalid/);
  });
});

describe('GreenhouseAdapter API mapping', () => {
  const gh = new GreenhouseAdapter({ humanDelay: false });

  it('listJobs maps jobs and decodes escaped HTML', async () => {
    const { calls } = mockFetch({ 'https://boards-api.greenhouse.io/v1/boards/examplecorp/jobs': { body: json('greenhouse-jobs.json') } });
    const jobs = await gh.listJobs('examplecorp');
    expect(calls[0].url).toBe('https://boards-api.greenhouse.io/v1/boards/examplecorp/jobs?content=true&pay_transparency=true');
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ ats: 'greenhouse', boardToken: 'examplecorp', externalId: String(json('greenhouse-jobs.json').jobs[0].id) });
    expect(jobs[0].url).toMatch(/^https:\/\/job-boards\.greenhouse\.io\/examplecorp\/jobs\/\d+$/);
    expect(jobs[0].descriptionHtml).toBe('<p>We are hiring &amp; growing.</p>');
    expect(jobs[0].descriptionText).toBe('We are hiring & growing.');
    expect(jobs[0].postedAt).toBeInstanceOf(Date);
    expect(jobs[0].department).toBeTruthy();
    expect(jobs[1].url).toContain('careers.example.com');
  });

  it('listJobs keeps the published pay, without claiming a period Greenhouse does not give', async () => {
    const data = json('greenhouse-jobs.json');
    data.jobs[0].pay_input_ranges = [
      { min_cents: 14860000, max_cents: 20425000, currency_type: 'USD', title: 'Zone 1 Pay Range' },
      { min_cents: 12620000, max_cents: 17360000, currency_type: 'USD', title: 'Zone 3 Pay Range' },
    ];
    delete data.jobs[1].pay_input_ranges;
    mockFetch({ 'https://boards-api.greenhouse.io/v1/boards/examplecorp/jobs': { body: data } });
    const jobs = await gh.listJobs('examplecorp');
    expect(jobs[0].salary).toBe('USD 126,200 to 204,250 (varies by location or level)');
    expect(jobs[1].salary).toBeUndefined();
  });

  it('plan maps the question schema', async () => {
    const q = json('greenhouse-job-questions.json');
    const { calls } = mockFetch({ 'https://boards-api.greenhouse.io/v1/boards/examplecorp/jobs/': { body: q } });
    const plan = await gh.plan({ ats: 'greenhouse', boardToken: 'examplecorp', jobId: String(q.id) });
    expect(calls[0].url).toBe(`https://boards-api.greenhouse.io/v1/boards/examplecorp/jobs/${q.id}?questions=true`);
    expect(plan.applyUrl).toBe(`https://job-boards.greenhouse.io/embed/job_app?for=examplecorp&token=${q.id}`);
    const by = Object.fromEntries(plan.fields.map((f) => [f.key, f]));
    expect(by.first_name).toMatchObject({ fieldType: 'text', required: true, selector: '[id="first_name"]' });
    expect(by.email.fieldType).toBe('email');
    expect(by.phone.fieldType).toBe('tel');
    expect(by.resume).toMatchObject({ fieldType: 'file', required: true });
    expect(by.resume_text).toMatchObject({ fieldType: 'textarea', required: false, meta: { alternateOf: 'resume' } });
    expect(by.cover_letter.required).toBe(false);
    const sel = plan.fields.find((f) => f.fieldType === 'select' && f.options?.length === 2 && f.options[0].label.includes('years'))!;
    expect(sel.options![0]).toEqual({ label: '6 years or more', value: '761620133' });
    const multi = plan.fields.find((f) => f.fieldType === 'multiselect')!;
    expect(multi.key).toMatch(/^question_\d+\[\]$/);
    expect(by.location).toMatchObject({ selector: '#candidate-location', fieldType: 'text' });
    expect(by.longitude).toBeUndefined(); // hidden inputs skipped
    expect(by.country?.meta).toMatchObject({ domOnly: true });
  });
});

describe('GreenhouseAdapter survey questions', () => {
  it('reads the required ones with their options, and leaves voluntary ones alone', async () => {
    const q = json('greenhouse-job-questions.json');
    q.demographic_questions = {
      questions: [
        { id: 11, label: 'Gender Identity (Select one)', required: true, answer_options: [{ id: 1, label: 'Woman' }, { id: 2, label: 'Man' }, { id: 3, label: "I don't wish to answer" }] },
        { id: 12, label: 'Veteran status', required: false, answer_options: [{ id: 4, label: 'Yes' }] },
      ],
    };
    mockFetch({ 'https://boards-api.greenhouse.io/v1/boards/examplecorp/jobs/': { body: q } });
    const plan = await new GreenhouseAdapter({ humanDelay: false }).plan({ ats: 'greenhouse', boardToken: 'examplecorp', jobId: String(q.id) });
    expect(plan.fields.find((f) => f.key === '11')).toMatchObject({ fieldType: 'select', required: true, options: [{ label: 'Woman' }, { label: 'Man' }, { label: "I don't wish to answer" }] });
    expect(plan.fields.some((f) => f.key === '12')).toBe(false);
  });
});

describe('LeverAdapter API mapping', () => {
  const lever = new LeverAdapter({ humanDelay: false });

  it('listJobs maps postings', async () => {
    const { calls } = mockFetch({ 'https://api.lever.co/v0/postings/examplecorp': { body: json('lever-postings.json') } });
    const jobs = await lever.listJobs('examplecorp');
    expect(calls[0].url).toBe('https://api.lever.co/v0/postings/examplecorp?mode=json');
    expect(jobs).toHaveLength(2);
    const raw = json('lever-postings.json')[0];
    expect(jobs[0]).toMatchObject({
      ats: 'lever',
      externalId: raw.id,
      title: raw.text,
      url: raw.hostedUrl,
      department: raw.categories.team,
      remote: false,
    });
    expect(jobs[0].postedAt?.getTime()).toBe(raw.createdAt);
    expect(jobs[0].descriptionText).toBe('Plain desc');
  });

  it('listJobs keeps the published pay', async () => {
    const data = json('lever-postings.json');
    data[0].salaryRange = { min: 170000, max: 230000, currency: 'USD', interval: 'per-year-salary' };
    mockFetch({ 'https://api.lever.co/v0/postings/examplecorp': { body: data } });
    const jobs = await lever.listJobs('examplecorp');
    expect(jobs.map((j) => j.salary)).toEqual(['USD 170,000 to 230,000 a year', undefined]);
  });

  it('plan parses the apply page (standard fields + card schema)', async () => {
    const id = '6ed76ce8-4156-4b60-b120-403538bd66cd';
    const { calls } = mockFetch({ 'https://jobs.lever.co/examplecorp/': { body: fx('lever-apply.html') } });
    const plan = await lever.plan({ ats: 'lever', boardToken: 'examplecorp', jobId: id });
    expect(calls[0].url).toBe(`https://jobs.lever.co/examplecorp/${id}/apply`);
    expect(plan.applyUrl).toBe(`https://jobs.lever.co/examplecorp/${id}/apply`);
    const by = Object.fromEntries(plan.fields.map((f) => [f.key, f]));
    expect(by.resume).toMatchObject({ fieldType: 'file', required: true });
    expect(by.name).toMatchObject({ fieldType: 'text', required: true });
    expect(by.email).toMatchObject({ fieldType: 'email', required: true });
    expect(by.phone).toMatchObject({ fieldType: 'tel', required: false });
    expect(by['urls[LinkedIn]'].label).toBe('LinkedIn');
    expect(by.comments.fieldType).toBe('textarea');
    expect(by.selectedLocation).toBeUndefined();
    expect(by.accountId).toBeUndefined();
    const c = (n: number) => by[`cards[11111111-1111-4111-8111-111111111111][field${n}]`];
    expect(c(0)).toMatchObject({ fieldType: 'radio', required: true, options: [{ label: 'Yes', value: 'Yes' }, { label: 'No', value: 'No' }] });
    expect(c(1)).toMatchObject({ fieldType: 'multiselect', required: true });
    expect(c(1).options).toHaveLength(3);
    expect(c(2)).toMatchObject({ fieldType: 'select', options: [{ label: 'LinkedIn' }, { label: 'Referral' }, { label: 'Other' }] });
    expect(c(3)).toMatchObject({ fieldType: 'textarea', required: false });
    expect(c(4)).toMatchObject({ fieldType: 'text', required: false });
  });

  it('parseLeverForm returns [] when there is no form', () => {
    expect(parseLeverForm('<html><body>nothing</body></html>')).toEqual([]);
  });
});

describe('AshbyAdapter API mapping', () => {
  const ashby = new AshbyAdapter({ humanDelay: false });

  it('listJobs maps jobs and skips unlisted', async () => {
    const data = json('ashby-board.json');
    data.jobs[1].isListed = false;
    const { calls } = mockFetch({ 'https://api.ashbyhq.com/posting-api/job-board/examplecorp': { body: data } });
    const jobs = await ashby.listJobs('examplecorp');
    expect(calls[0].url).toBe('https://api.ashbyhq.com/posting-api/job-board/examplecorp?includeCompensation=true');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      ats: 'ashby',
      externalId: data.jobs[0].id,
      title: data.jobs[0].title,
      url: data.jobs[0].jobUrl,
      department: data.jobs[0].department,
      remote: true,
    });
    expect(jobs[0].postedAt).toBeInstanceOf(Date);
  });

  it('listJobs keeps the published salary and leaves equity out', async () => {
    const data = json('ashby-board.json');
    data.jobs[0].compensation = {
      summaryComponents: [
        { compensationType: 'EquityCashValue', interval: '1 YEAR', currencyCode: 'GBP', minValue: null, maxValue: null },
        { compensationType: 'Salary', interval: '1 YEAR', currencyCode: 'GBP', minValue: 92000, maxValue: 126000 },
      ],
    };
    mockFetch({ 'https://api.ashbyhq.com/posting-api/job-board/examplecorp': { body: data } });
    expect((await ashby.listJobs('examplecorp'))[0].salary).toBe('GBP 92,000 to 126,000 a year');
  });

  it('plan returns the baseline system fields and the application URL', async () => {
    const plan = await ashby.plan({ ats: 'ashby', boardToken: 'examplecorp', jobId: '7458d4e9-da2e-47bd-98cb-adfda43d42b2' });
    expect(plan.applyUrl).toBe('https://jobs.ashbyhq.com/examplecorp/7458d4e9-da2e-47bd-98cb-adfda43d42b2/application');
    expect(plan.fields.map((f) => f.key)).toEqual(['_systemfield_name', '_systemfield_email', '_systemfield_resume']);
  });
});

describe('SmartRecruitersAdapter API mapping', () => {
  const sr = new SmartRecruitersAdapter({ humanDelay: false });

  it('listJobs pages the Posting API, maps postings and enriches descriptions from the detail endpoint', async () => {
    const { calls } = mockFetch({
      'https://api.smartrecruiters.com/v1/companies/ExampleCorp/postings?': { body: json('smartrecruiters-postings.json') },
      'https://api.smartrecruiters.com/v1/companies/ExampleCorp/postings/744000100000001': { body: json('smartrecruiters-posting.json') },
      'https://api.smartrecruiters.com/v1/companies/ExampleCorp/postings/744000100000002': { status: 500, body: 'boom' },
    });
    const jobs = await sr.listJobs('ExampleCorp');
    expect(calls[0].url).toBe('https://api.smartrecruiters.com/v1/companies/ExampleCorp/postings?limit=100&offset=0');
    expect(calls.filter((c) => c.url.includes('offset='))).toHaveLength(1); // 2 < limit -> no second page
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      ats: 'smartrecruiters',
      boardToken: 'ExampleCorp',
      externalId: '744000100000001',
      title: 'Senior Backend Engineer',
      url: 'https://jobs.smartrecruiters.com/ExampleCorp/744000100000001',
      location: 'Berlin, BE, Germany',
      department: 'Engineering',
      remote: false,
    });
    expect(jobs[0].postedAt).toBeInstanceOf(Date);
    expect(jobs[0].descriptionHtml).toContain('You will build &amp; run services.');
    expect(jobs[0].descriptionHtml).toContain('<h3>Qualifications</h3>');
    // a failed detail fetch only costs that job its description
    expect(jobs[1]).toMatchObject({ externalId: '744000100000002', location: 'Remote, pl', department: 'Customer Service', remote: true });
    expect(jobs[1].descriptionHtml).toBeUndefined();
  });

  it('listJobs follows offset pagination until the board is exhausted (capped)', async () => {
    const row = (i: number) => ({ id: String(744000200000000 + i), name: `Job ${i}`, location: {} });
    const page = (offset: number, n: number) => ({ totalFound: 250, content: Array.from({ length: n }, (_, i) => row(offset + i)) });
    const { calls } = mockFetch({
      'https://api.smartrecruiters.com/v1/companies/Big/postings?limit=100&offset=0': { body: page(0, 100) },
      'https://api.smartrecruiters.com/v1/companies/Big/postings?limit=100&offset=100': { body: page(100, 100) },
      'https://api.smartrecruiters.com/v1/companies/Big/postings?limit=100&offset=200': { body: page(200, 50) },
      'https://api.smartrecruiters.com/v1/companies/Big/postings/': { status: 404, body: 'x' },
    });
    const jobs = await sr.listJobs('Big');
    expect(jobs).toHaveLength(250);
    expect(calls.filter((c) => c.url.includes('offset=')).map((c) => c.url.split('offset=')[1])).toEqual(['0', '100', '200']);
  });

  it('plan returns the baseline fields and the posting applyUrl', async () => {
    const { calls } = mockFetch({ 'https://api.smartrecruiters.com/v1/companies/ExampleCorp/postings/744000100000001': { body: json('smartrecruiters-posting.json') } });
    const plan = await sr.plan({ ats: 'smartrecruiters', boardToken: 'ExampleCorp', jobId: '744000100000001' });
    expect(calls[0].url).toBe('https://api.smartrecruiters.com/v1/companies/ExampleCorp/postings/744000100000001');
    expect(plan.applyUrl).toContain('744000100000001-senior-backend-engineer');
    expect(plan.fields.map((f) => f.key)).toEqual(['firstName', 'lastName', 'email', 'resume']);
  });

  it('plan falls back to the posting URL when the detail call fails', async () => {
    mockFetch({});
    const plan = await sr.plan({ ats: 'smartrecruiters', boardToken: 'ExampleCorp', jobId: '744000100000001' });
    expect(plan.applyUrl).toBe('https://jobs.smartrecruiters.com/ExampleCorp/744000100000001');
  });
});

describe('WorkableAdapter API mapping', () => {
  const wk = new WorkableAdapter({ humanDelay: false });

  it('listJobs maps the widget API (account-less urls rebuilt on the canonical account URL)', async () => {
    const { calls } = mockFetch({ 'https://apply.workable.com/api/v1/widget/accounts/examplecorp': { body: json('workable-widget.json') } });
    const jobs = await wk.listJobs('examplecorp');
    expect(calls[0].url).toBe('https://apply.workable.com/api/v1/widget/accounts/examplecorp?details=true');
    expect(calls[0].init?.method).toBe('GET');
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      ats: 'workable',
      boardToken: 'examplecorp',
      externalId: 'AB12CD34EF',
      title: 'Senior Platform Engineer',
      url: 'https://apply.workable.com/examplecorp/j/AB12CD34EF/',
      location: 'Paris, Ile-de-France, France',
      department: 'Engineering',
      remote: true,
    });
    expect(jobs[0].postedAt?.toISOString().slice(0, 10)).toBe('2026-05-29');
    expect(jobs[0].descriptionHtml).toBe('<p>We are hiring &amp; growing.</p>');
    expect(jobs[1]).toMatchObject({ location: 'Madrid, Spain', department: undefined, remote: false });
  });

  it('listJobs falls back to the POST v3 listing when the widget is unavailable, following nextPage', async () => {
    const v3 = json('workable-v3-jobs.json');
    const { calls } = mockFetch({
      'https://apply.workable.com/api/v1/widget/': { status: 404, body: 'nf' },
      'https://apply.workable.com/api/v3/accounts/examplecorp/jobs': [
        { body: { ...v3, nextPage: 'tok2' } },
        { body: { results: [{ ...v3.results[0], shortcode: 'ZZ99ZZ99ZZ', title: 'Second page' }], total: 2 } },
      ],
    });
    const jobs = await wk.listJobs('examplecorp');
    expect(jobs.map((j) => j.externalId)).toEqual(['AB12CD34EF', 'ZZ99ZZ99ZZ']);
    const posts = calls.filter((c) => c.url.includes('/api/v3/'));
    expect(posts).toHaveLength(2);
    expect(posts[0].init?.method).toBe('POST');
    expect(JSON.parse(String(posts[0].init?.body))).toMatchObject({ query: '', location: [], department: [], worktype: [], remote: [] });
    expect(JSON.parse(String(posts[1].init?.body)).token).toBe('tok2');
    expect(jobs[0]).toMatchObject({ location: 'Paris, Ile-de-France, France', department: 'Engineering', remote: true, url: 'https://apply.workable.com/examplecorp/j/AB12CD34EF/' });
  });

  it('listJobs does not mask real failures (5xx) with the fallback', async () => {
    mockFetch({ 'https://apply.workable.com/api/v1/widget/': { status: 500, body: 'x' } });
    await expect(wk.listJobs('examplecorp')).rejects.toBeInstanceOf(AtsHttpError);
  });

  it('plan maps the public form schema', async () => {
    const { calls } = mockFetch({ 'https://apply.workable.com/api/v1/jobs/AB12CD34EF/form': { body: json('workable-form.json') } });
    const plan = await wk.plan({ ats: 'workable', boardToken: 'examplecorp', jobId: 'AB12CD34EF' });
    expect(calls[0].url).toBe('https://apply.workable.com/api/v1/jobs/AB12CD34EF/form');
    expect(plan.applyUrl).toBe('https://apply.workable.com/examplecorp/j/AB12CD34EF/apply/');
    const by = Object.fromEntries(plan.fields.map((f) => [f.key, f]));
    expect(by.firstname).toMatchObject({ fieldType: 'text', required: true, selector: '[data-ui="firstname"]' });
    expect(by.email.fieldType).toBe('email');
    expect(by.summary).toMatchObject({ fieldType: 'textarea', required: false });
    expect(by.resume).toMatchObject({ fieldType: 'file', required: true });
    expect(by.CA_1003).toMatchObject({ fieldType: 'select', options: [{ label: 'Available immediately', value: '9001' }, { label: '1 week', value: '9002' }, { label: '1 month', value: '9003' }] });
    expect(by.CA_1004).toMatchObject({ fieldType: 'radio', meta: { boolean: true } });
    expect(by.QA_2001.required).toBe(true);
    expect(by.QA_2002).toMatchObject({ fieldType: 'multiselect' });
    expect(by.QA_2004.meta).toMatchObject({ unsupported: true, workableType: 'group' });
    expect(by.phone.fieldType).toBe('tel');
    expect(by.gdpr).toMatchObject({ fieldType: 'checkbox', required: true, meta: { consent: true }, label: 'Privacy notice consent' });
    expect(plan.fields).toHaveLength(16);
  });

  it('mapField treats a multi-valued dropdown as multiselect', () => {
    expect(mapField({ id: 'x', label: 'X', type: 'dropdown', singleOption: false, options: [{ name: '1', value: 'A' }] }).fieldType).toBe('multiselect');
  });
});
