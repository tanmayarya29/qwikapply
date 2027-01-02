/**
 * DOM tests: each adapter drives a LOCAL fixture page that mimics the real ATS form structure
 * (see the recon notes at the top of each adapter), using headless playwright chromium.
 */
import { createServer, Server } from 'http';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { chromium, Browser, Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AshbyAdapter } from './ashby.adapter';
import { ApplyPlan } from './ats.types';
import { GreenhouseAdapter } from './greenhouse.adapter';
import { LeverAdapter, parseLeverForm } from './lever.adapter';
import { SmartRecruitersAdapter } from './smartrecruiters.adapter';
import { WorkableAdapter } from './workable.adapter';

const FX = path.join(__dirname, '__fixtures__');
const read = (n: string) => readFileSync(path.join(FX, n), 'utf8');

let server: Server;
let base = '';
let browser: Browser;
let page: Page;
let resumePath = '';

const opts = { pause: false as const, stepTimeoutMs: 4000, confirmTimeoutMs: 1500 };
const ref = (ats: 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters' | 'workable') => ({ ats, boardToken: 'examplecorp', jobId: '1' });

beforeAll(async () => {
  server = createServer((req, res) => {
    const route: Record<string, string> = {
      '/gh': 'greenhouse-form.html',
      '/gh-embed': 'greenhouse-form.html',
      '/gh-code-single': 'greenhouse-security-single.html',
      '/gh-code-multi': 'greenhouse-security-multi.html',
      '/lever/apply': 'lever-apply.html',
      '/thanks': 'lever-thanks.html',
      '/ashby': 'ashby-application.html',
      '/wk/apply': 'workable-apply.html',
      '/sr/apply': 'smartrecruiters-apply.html',
    };
    const url = (req.url ?? '').split('?')[0];
    if (url === '/gh-parent') {
      res.setHeader('content-type', 'text/html');
      res.end('<html><body><h1>Careers</h1><iframe id="grnhse_iframe" src="/gh-embed" width="900" height="1400"></iframe></body></html>');
      return;
    }
    if (url === '/gh-edu') {
      const box = (id: string, label: string, options: string[]) =>
        `<div class="select" data-options='${JSON.stringify(options).replace(/'/g, '&#39;')}'><label for="${id}">${label}*</label><div class="select__value-container"><input id="${id}" type="text" role="combobox" aria-required="true" autocomplete="off"></div></div>`;
      const more = [
        box('school--0', 'School', [...(req.url!.endsWith('?unlisted') ? ['Christian Brothers University', '[00] Other - Not Listed'] : ['Other']), 'Sample Institute of Technology and Design', 'Sample Institute of Technology']),
        box('degree--0', 'Degree', ["Bachelor's Degree", "Master's Degree"]),
        '<label for="end-year--0">End date year</label><input id="end-year--0" type="number">',
        '<label for="desk_size">Desk size*</label><input id="desk_size" type="text" aria-required="true">',
      ].join('');
      res.setHeader('content-type', 'text/html');
      res.end(read('greenhouse-form.html').replace('  <button type="submit"', `${more}<button type="submit"`));
      return;
    }
    if (url === '/gh-list') {
      // Since January 2027 some forms draw a question with several answers as a list instead of check boxes.
      const list = `<div class="select" data-multi="1" data-options='["India","Germany","Prefer not to say"]'><label id="question_105[]-label" for="question_105[]">Citizenship*</label><div class="select__value-container"><input id="question_105[]" class="select__input" type="text" role="combobox" aria-required="true" autocomplete="off"></div></div>`;
      res.setHeader('content-type', 'text/html');
      res.end(read('greenhouse-form.html').replace('  <button type="submit"', `${list}<button type="submit"`));
      return;
    }
    const file = route[url];
    if (!file) {
      res.statusCode = 404;
      res.end('nf');
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(read(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ats-test-'));
  resumePath = path.join(dir, 'resume.pdf');
  writeFileSync(resumePath, '%PDF-1.4 test');
  browser = await chromium.launch({ headless: true });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
});

beforeEach(async () => {
  await page?.context().close();
  page = await (await browser.newContext()).newPage();
});

// ---------------------------------------------------------------- Greenhouse
const ghPlan = (): ApplyPlan => ({
  ref: ref('greenhouse'),
  applyUrl: `${base}/gh`,
  fields: [
    { key: 'first_name', label: 'First Name', fieldType: 'text', required: true },
    { key: 'last_name', label: 'Last Name', fieldType: 'text', required: true },
    { key: 'email', label: 'Email', fieldType: 'email', required: true },
    { key: 'country', label: 'Country', fieldType: 'select', required: false, meta: { domOnly: true, combobox: true } },
    { key: 'phone', label: 'Phone', fieldType: 'tel', required: true },
    { key: 'location', label: 'Location', fieldType: 'text', required: true, selector: '#candidate-location', meta: { combobox: true } },
    { key: 'resume', label: 'Resume', fieldType: 'file', required: true },
    { key: 'cover_letter', label: 'Cover', fieldType: 'file', required: false },
    { key: 'question_100', label: 'LinkedIn', fieldType: 'text', required: false },
    { key: 'question_101', label: 'Why', fieldType: 'textarea', required: true },
    {
      key: 'question_102',
      label: 'Years',
      fieldType: 'select',
      required: true,
      options: [
        { label: '6 years or more', value: '761620133' },
        { label: 'Less than 6 years', value: '761620134' },
      ],
      meta: { combobox: true },
    },
    { key: 'question_103', label: 'Authorized', fieldType: 'select', required: true, options: [{ label: 'Yes', value: '1' }, { label: 'No', value: '0' }], meta: { combobox: true } },
    {
      key: 'question_104[]',
      label: 'Acks',
      fieldType: 'multiselect',
      required: true,
      options: [
        { label: 'I acknowledge the Privacy Notice', value: '900' },
        { label: 'Send me job alerts', value: '901' },
      ],
    },
  ],
});

const ghValues = () => [
  { key: 'first_name', value: 'Ada' },
  { key: 'last_name', value: 'Lovelace' },
  { key: 'email', value: 'ada@example.com' },
  { key: 'country', value: 'United States' },
  { key: 'phone', value: '4155550100' },
  { key: 'location', value: 'San Francisco' },
  { key: 'resume', value: { filePath: resumePath } },
  { key: 'question_100', value: 'https://linkedin.com/in/ada' },
  { key: 'question_101', value: 'Because I like the mission.' },
  { key: 'question_102', value: '761620134' }, // by option value id
  { key: 'question_103', value: 'yes' }, // by label (case-insensitive)
  { key: 'question_104[]', value: ['I acknowledge the Privacy Notice'] },
];

describe('Lever location', () => {
  it('waits for a slow lookup, past the results of an older one', async () => {
    await page.goto(`${base}/lever/apply`);
    await page.setContent('<form id="application-form"><input name="location"><input type="hidden" name="selectedLocation"><div class="dropdown-container"><div class="dropdown-results"><div class="dropdown-location">Berlin, DEU</div></div></div></form>');
    await page.evaluate(() => {
      const [box, picked] = [...document.querySelectorAll('input')];
      const results = document.querySelector('.dropdown-results')!;
      box.addEventListener('input', () => setTimeout(() => { results.innerHTML = '<div class="dropdown-location">Pune, Maharashtra, IND</div>'; }, 2500));
      results.addEventListener('click', (e) => { picked.value = (e.target as HTMLElement).textContent ?? ''; });
    });
    const lever = new LeverAdapter(opts);
    await (lever as any).pickLocationSuggestion(page, page.locator('input[name=location]'), 'Pune, India', true).catch(() => undefined);
    expect(await page.locator('input[name=selectedLocation]').inputValue()).toBe('');
    await page.locator('input[name=location]').fill('Pune, India');
    await (lever as any).pickLocationSuggestion(page, page.locator('input[name=location]'), 'Pune, India', true);
    expect(await page.locator('input[name=selectedLocation]').inputValue()).toBe('Pune, Maharashtra, IND');
  }, 30_000);
});

describe('Greenhouse education section', () => {
  const gh = new GreenhouseAdapter(opts);
  const education = async (query = '') => {
    (gh as any).educationOptions = async (_b: string, list: string) =>
      list === 'degrees' ? [{ label: "Bachelor's Degree", value: '1' }, { label: "Master's Degree", value: '2' }] : undefined;
    await page.goto(`${base}/gh-edu${query}`);
    return gh.discoverFields(page, ghPlan());
  };
  const chosen = (id: string) => page.locator(`[id="${id}"]`).getAttribute('data-chosen');

  it('adds the education fields and other required fields that the API leaves out', async () => {
    const added = (await education()).fields.slice(ghPlan().fields.length);
    expect(added.map((f) => [f.key, f.label, f.fieldType, f.required])).toEqual([
      ['school--0', 'School', 'text', true],
      ['degree--0', 'Degree', 'select', true],
      ['end-year--0', 'End date year', 'number', false],
      ['desk_size', 'Desk size', 'text', true],
    ]);
  });

  it('reads and ticks a consent box the form insists on, and leaves optional boxes alone', async () => {
    await page.goto(`${base}/gh`);
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.innerHTML = '<input type="checkbox" id="survey_consent_1" required aria-required="true"><label for="survey_consent_1">By checking this box, I consent*</label><input type="checkbox" id="news_1"><label for="news_1">Send me news</label>';
      document.querySelector('form')!.prepend(d);
    });
    const plan = await gh.discoverFields(page, ghPlan());
    expect(plan.fields.find((f) => f.key === 'survey_consent_1')).toMatchObject({ fieldType: 'checkbox', required: true, label: 'By checking this box, I consent' });
    expect(plan.fields.some((f) => f.key === 'news_1')).toBe(false);
    expect((await gh.fill(page, plan, [{ key: 'survey_consent_1', value: 'true' }])).failed).toEqual([]);
    expect(await page.isChecked('#survey_consent_1')).toBe(true);
  });

  it('picks the school by its whole name, and the degree', async () => {
    const r = await gh.fill(page, await education(), [
      { key: 'school--0', value: 'Sample Institute of Technology' },
      { key: 'degree--0', value: "Bachelor's Degree" },
      { key: 'end-year--0', value: '2021' },
    ]);
    expect(r.failed).toEqual([]);
    expect(await chosen('school--0')).toBe('Sample Institute of Technology');
    expect(await chosen('degree--0')).toBe("Bachelor's Degree");
    expect(await page.locator('[id="end-year--0"]').inputValue()).toBe('2021');
  });

  it('reads the boxes about the latest job, and offers months', async () => {
    await page.goto(`${base}/gh`);
    await page.evaluate(() => {
      const d = document.createElement('div');
      const text = (id: string, label: string) => `<label for="${id}">${label}*</label><input id="${id}" type="text" aria-required="true">`;
      const list = (id: string, label: string) => `<div class="select"><label for="${id}">${label}*</label><input id="${id}" type="text" role="combobox" aria-required="true"></div>`;
      d.innerHTML = text('company-name-0', 'Company name') + list('start-date-month-0', 'Start date month') + text('start-date-year-0', 'Start date year')
        + '<input type="checkbox" id="current-role-0_1"><label for="current-role-0_1">Current role</label>';
      document.querySelector('form')!.prepend(d);
    });
    const by = Object.fromEntries((await gh.discoverFields(page, ghPlan())).fields.map((f) => [f.key, f]));
    expect(by['company-name-0']).toMatchObject({ label: 'Your latest job: company name', fieldType: 'text', required: true });
    expect(by['start-date-month-0']).toMatchObject({ label: 'Your latest job: start date month', fieldType: 'select' });
    expect(by['start-date-month-0'].options).toHaveLength(12);
    expect(by['current-role-0_1']).toMatchObject({ fieldType: 'checkbox', required: false });
  });

  it('uses the site’s own "Other" for a school that is not on its list', async () => {
    await gh.fill(page, await education(), [{ key: 'school--0', value: 'Tiny Village College' }]);
    expect(await chosen('school--0')).toBe('Other');
    // Some companies name that entry differently, next to real schools with "other" in their name.
    const plan = await education('?unlisted');
    expect((await gh.fill(page, plan, [{ key: 'school--0', value: 'Tiny Village College' }])).failed).toEqual([]);
    expect(await chosen('school--0')).toBe('[00] Other - Not Listed');
  }, 30_000);
});

describe('GreenhouseAdapter DOM', () => {
  const gh = new GreenhouseAdapter(opts);

  it('fills text, file, react-select comboboxes, typeahead and checkboxes; submit + confirm succeed', async () => {
    await page.goto(`${base}/gh`);
    const report = await gh.fill(page, ghPlan(), ghValues());
    expect(report.failed).toEqual([]);
    expect(report.filled).toHaveLength(12);

    expect(await page.inputValue('#first_name')).toBe('Ada');
    expect(await page.inputValue('#question_101')).toBe('Because I like the mission.');
    expect(await page.locator('#question_102').evaluate((e) => (e as HTMLElement).closest('.select')!.querySelector('.select__single-value')!.textContent)).toBe('Less than 6 years');
    expect(await page.locator('#question_103').evaluate((e) => (e as HTMLElement).closest('.select')!.querySelector('.select__single-value')!.textContent)).toBe('Yes');
    expect(await page.locator('#candidate-location').evaluate((e) => e.closest('.select')!.querySelector('.select__single-value')!.textContent)).toContain('San Francisco');
    expect(await page.locator('#resume-name').textContent()).toBe('resume.pdf');
    expect(await page.isChecked('[id="question_104[]_900"]')).toBe(true);
    expect(await page.isChecked('[id="question_104[]_901"]')).toBe(false);

    await gh.submit(page);
    expect(await gh.confirm(page)).toEqual({ status: 'submitted' });
    expect(page.url()).toContain('/confirmation');
  }, 30_000);

  it('fill is idempotent (second run changes nothing, no duplicates)', async () => {
    await page.goto(`${base}/gh`);
    await gh.fill(page, ghPlan(), ghValues());
    const again = await gh.fill(page, ghPlan(), ghValues());
    expect(again.failed).toEqual([]);
    expect(await page.locator('.select__single-value').count()).toBe(4); // country, location, two questions
    expect(await page.locator('#question_102').evaluate((e) => (e as HTMLElement).closest('.select')!.querySelectorAll('.select__single-value').length)).toBe(1);
    expect(await page.locator('#resume').evaluate((e) => (e as HTMLInputElement).files!.length)).toBe(1);
    expect(await page.isChecked('[id="question_104[]_900"]')).toBe(true);
  }, 30_000);

  it('reports per-field failures without aborting the rest', async () => {
    await page.goto(`${base}/gh`);
    const report = await gh.fill(page, ghPlan(), [
      { key: 'first_name', value: 'Ada' },
      { key: 'question_102', value: 'Totally absent option' },
      { key: 'nope', value: 'x' },
      { key: 'last_name', value: 'Lovelace' },
    ]);
    expect(report.filled).toEqual(['first_name', 'last_name']);
    expect(report.failed.map((f) => f.key).sort()).toEqual(['nope', 'question_102']);
    expect(report.failed.find((f) => f.key === 'question_102')!.error).toMatch(/No option matching/);
  }, 30_000);

  it('location typeahead: never picks a suggestion that does not contain the city; fails the field instead of leaving typed text', async () => {
    await page.goto(`${base}/gh`);
    // Replace the fixture's filtering menu with one that always offers a single unrelated suggestion.
    await page.evaluate(() => {
      const input = document.getElementById('candidate-location')!;
      const clone = input.cloneNode(true) as HTMLInputElement;
      input.replaceWith(clone);
      clone.addEventListener('input', () => {
        document.querySelectorAll('.select__menu').forEach((n) => n.remove());
        const menu = document.createElement('div');
        menu.className = 'select__menu';
        const o = document.createElement('div');
        o.setAttribute('role', 'option');
        o.id = 'react-select-candidate-location-option-0';
        o.textContent = 'Paris, France';
        menu.appendChild(o);
        clone.closest('.select')!.appendChild(menu);
      });
    });
    const report = await gh.fill(page, ghPlan(), [{ key: 'location', value: 'Berlin, Germany' }]);
    // A typed-but-unselected city is cleared by react-select and rejected at submit: report it, never "fill" it.
    expect(report.failed.map((f) => f.key)).toEqual(['location']);
    expect(report.failed[0].error).toMatch(/No location suggestion/);
    expect(await page.locator('.select:has(#candidate-location) .select__single-value').count()).toBe(0);
  }, 45_000);

  it('location typeahead: ignores other role=option lists on the page (phone country picker)', async () => {
    await page.goto(`${base}/gh`);
    await page.evaluate(() => {
      const list = document.createElement('ul');
      for (const c of ['Afghanistan+93', 'Albania+355', 'India+91']) {
        const li = document.createElement('li');
        li.setAttribute('role', 'option');
        li.className = 'country-option';
        li.textContent = c;
        list.appendChild(li);
      }
      document.body.prepend(list);
    });
    const report = await gh.fill(page, ghPlan(), [{ key: 'location', value: 'San Jose, CA' }]);
    expect(report.failed).toEqual([]);
    expect(await page.locator('.select:has(#candidate-location) .select__single-value').textContent()).toContain('San Jose');
  }, 30_000);

  it('location typeahead: picks the suggestion that contains the city (not necessarily the first)', async () => {
    await page.goto(`${base}/gh`);
    const report = await gh.fill(page, ghPlan(), [{ key: 'location', value: 'San Jose, CA' }]);
    expect(report.failed).toEqual([]);
    const text = await page.locator('.select:has(#candidate-location) .select__single-value').textContent();
    expect(text).toContain('San Jose');
  }, 30_000);

  it('confirm extracts validation errors when required fields are empty', async () => {
    await page.goto(`${base}/gh`);
    await gh.fill(page, ghPlan(), [{ key: 'first_name', value: 'Ada' }]);
    await gh.submit(page);
    const res = await gh.confirm(page);
    expect(res.status).toBe('error');
    expect(res.messages).toEqual(expect.arrayContaining(['This field is required', 'Resume/CV is required']));
  }, 30_000);

  it('confirm never reports "error" for a generic page alert alone; it stays unknown', async () => {
    await page.goto(`${base}/gh`);
    await page.evaluate(() => {
      const a = document.createElement('div');
      a.setAttribute('role', 'alert');
      a.textContent = 'Something went wrong';
      document.body.appendChild(a);
    });
    const res = await gh.confirm(page);
    expect(res.status).toBe('unknown');
    expect(res.messages?.length).toBeGreaterThan(0);
  }, 30_000);

  it('confirm polls: a success signal that appears late wins over an early alert', async () => {
    await page.goto(`${base}/gh`);
    await page.evaluate(() => {
      const a = document.createElement('div');
      a.setAttribute('role', 'alert');
      a.textContent = 'Submitting...';
      document.body.appendChild(a);
      setTimeout(() => { document.body.innerHTML = '<h1>Thank you for applying.</h1>'; }, 600);
    });
    expect((await gh.confirm(page)).status).toBe('submitted');
  }, 30_000);

  for (const shape of ['single', 'multi'] as const) {
    it(`security code (${shape} input shape): confirm detects the challenge; enterSecurityCode fills, resubmits and confirms`, async () => {
      await page.goto(`${base}/gh-code-${shape}`);
      const first = await gh.confirm(page);
      expect(first.status).toBe('security_code');
      expect(first.messages?.[0]).toMatch(/security code/i);
      expect(await gh.enterSecurityCode(page, 'AbCd1234')).toEqual({ status: 'submitted' });
      expect(page.url()).toContain('/confirmation');
    }, 30_000);

    it(`security code (${shape}): a wrong code leaves the challenge (security_code again), case-sensitively`, async () => {
      await page.goto(`${base}/gh-code-${shape}`);
      const res = await gh.enterSecurityCode(page, 'abcd1234');
      expect(res.status).toBe('security_code');
      expect(await page.locator('#security-error').isVisible()).toBe(true);
    }, 30_000);
  }

  it('enterSecurityCode throws when there is no challenge on the page', async () => {
    await page.goto(`${base}/gh`);
    await expect(new GreenhouseAdapter({ ...opts, stepTimeoutMs: 300 }).enterSecurityCode(page, 'AbCd1234')).rejects.toThrow(/not found/);
  }, 30_000);

  it('finds the form inside an embedded iframe (custom-domain embeds)', async () => {
    await page.goto(`${base}/gh-parent`);
    const report = await gh.fill(page, ghPlan(), ghValues());
    expect(report.failed).toEqual([]);
    const frame = page.frames().find((f) => f.url().endsWith('/gh-embed'))!;
    expect(await frame.inputValue('#email')).toBe('ada@example.com');
    await gh.submit(page);
    expect(await gh.confirm(page)).toEqual({ status: 'submitted' });
  }, 30_000);

  it('fails cleanly when there is no form', async () => {
    await page.goto(`${base}/nowhere`);
    const report = await new GreenhouseAdapter({ ...opts, stepTimeoutMs: 300 }).fill(page, ghPlan(), [{ key: 'first_name', value: 'x' }]);
    expect(report.filled).toEqual([]);
    expect(report.failed[0].error).toMatch(/form not found/);
  }, 30_000);
});

// --------------------------------------------------------------------- Lever
const LK = (n: number) => `cards[11111111-1111-4111-8111-111111111111][field${n}]`;

describe('LeverAdapter DOM', () => {
  const lever = new LeverAdapter(opts);
  const plan = (): ApplyPlan => ({ ref: ref('lever'), applyUrl: `${base}/lever/apply`, fields: parseLeverForm(read('lever-apply.html')) });
  const values = () => [
    { key: 'name', value: 'Ada Lovelace' },
    { key: 'email', value: 'ada@example.com' },
    { key: 'phone', value: '+14155550100' },
    { key: 'location', value: 'London' },
    { key: 'org', value: 'Analytical Engines' },
    { key: 'urls[LinkedIn]', value: 'https://linkedin.com/in/ada' },
    { key: 'resume', value: { filePath: resumePath } },
    { key: LK(0), value: 'Yes' },
    { key: LK(1), value: ['English (ENG)', 'French (FRA)'] },
    { key: LK(2), value: 'referral' },
    { key: LK(3), value: 'Nothing more.' },
    { key: 'comments', value: 'Cover letter text' },
  ];

  it('fills text, resume (before text so parse cannot clobber), radios, checkboxes, select; submit lands on /thanks', async () => {
    await page.goto(`${base}/lever/apply`);
    const report = await lever.fill(page, plan(), values());
    expect(report.failed).toEqual([]);
    // resume auto-parse sets name to "Parsed Name" only when empty; our value must win because files go first.
    expect(await page.inputValue('input[name="name"]')).toBe('Ada Lovelace');
    expect(await page.inputValue('#location-input')).toBe('London');
    expect(await page.inputValue('#selected-location')).not.toBe(''); // suggestion clicked
    expect(await page.isChecked(`input[name="${LK(0)}"][value="Yes"]`)).toBe(true);
    expect(await page.isChecked(`input[name="${LK(1)}"][value="English (ENG)"]`)).toBe(true);
    expect(await page.isChecked(`input[name="${LK(1)}"][value="Spanish (SPA)"]`)).toBe(false);
    expect(await page.inputValue(`select[name="${LK(2)}"]`)).toBe('Referral');

    await lever.submit(page);
    await page.waitForURL(/\/thanks/);
    expect(await lever.confirm(page)).toEqual({ status: 'submitted' });
  }, 30_000);

  it('is idempotent on re-run', async () => {
    await page.goto(`${base}/lever/apply`);
    await lever.fill(page, plan(), values());
    const again = await lever.fill(page, plan(), values());
    expect(again.failed).toEqual([]);
    expect(await page.locator('input[type="checkbox"]:checked').count()).toBe(2);
    expect(await page.locator('#resume-upload-input').evaluate((e) => (e as HTMLInputElement).files!.length)).toBe(1);
  }, 30_000);

  it('confirm extracts the validation error when required answers are missing', async () => {
    await page.goto(`${base}/lever/apply`);
    await lever.fill(page, plan(), [{ key: 'name', value: 'Ada' }]);
    await lever.submit(page);
    const res = await lever.confirm(page);
    expect(res.status).toBe('error');
    expect(res.messages?.join(' ')).toMatch(/invalid or missing field/i);
  }, 30_000);

  it('types the place, because Lever looks it up on key presses only', async () => {
    await page.goto(`${base}/lever/apply`);
    await page.evaluate(() => {
      const old = document.getElementById('location-input')!;
      const box = old.cloneNode(true) as HTMLInputElement; // without the page's own listeners
      old.replaceWith(box);
      const results = document.getElementById('loc-results')!;
      let timer = 0;
      box.addEventListener('keydown', () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => { results.innerHTML = box.value ? `<div class="dropdown-location">${box.value.split(',')[0]}, IND</div>` : ''; }, 300);
      });
      results.addEventListener('click', (e) => {
        (document.getElementById('selected-location') as HTMLInputElement).value = (e.target as HTMLElement).textContent ?? '';
      });
    });
    const report = await lever.fill(page, plan(), [{ key: 'location', value: 'Pune, India' }]);
    expect(report.failed).toEqual([]);
    expect(await page.inputValue('#selected-location')).toBe('Pune, IND');
  }, 30_000);

  it('location typeahead: required field fails (no guess) when no suggestion contains the city', async () => {
    await page.goto(`${base}/lever/apply`);
    await page.evaluate(() => {
      const loc = document.getElementById('location-input')!;
      const clone = loc.cloneNode(true) as HTMLInputElement;
      loc.replaceWith(clone);
      clone.addEventListener('input', () => {
        document.getElementById('loc-results')!.innerHTML = '<div class="dropdown-location">Paris, France</div>';
      });
    });
    const p = plan();
    const r = await lever.fill(page, p, [{ key: 'location', value: 'London' }]);
    expect(r.filled).toEqual([]);
    expect(r.failed[0]).toMatchObject({ key: 'location' });
    expect(r.failed[0].error).toMatch(/No location suggestion/);
    expect(await page.inputValue('#selected-location')).toBe('');
  }, 30_000);

  it('reports bad options as per-field failures', async () => {
    await page.goto(`${base}/lever/apply`);
    const report = await lever.fill(page, plan(), [
      { key: LK(2), value: 'Billboard' },
      { key: LK(0), value: 'Maybe' },
      { key: 'name', value: 'Ada' },
    ]);
    expect(report.filled).toEqual(['name']);
    expect(report.failed).toHaveLength(2);
  }, 30_000);

  it('discoverFields re-reads the form from the live page', async () => {
    await page.goto(`${base}/lever/apply`);
    const refined = await lever.discoverFields!(page, { ref: ref('lever'), applyUrl: '', fields: [] });
    expect(refined.fields.find((f) => f.key === LK(1))?.fieldType).toBe('multiselect');
  }, 30_000);
});

describe('Greenhouse lists that take several answers', () => {
  it('picks each answer once, also when it fills the form again, and says which one is not there', async () => {
    await page.goto(`${base}/gh-list`);
    const gh = new GreenhouseAdapter(opts);
    const options = ['India', 'Germany', 'Prefer not to say'].map((label, i) => ({ label, value: String(i) }));
    const plan: ApplyPlan = { ref: ref('greenhouse'), applyUrl: `${base}/gh-list`, fields: [{ key: 'question_105[]', label: 'Citizenship', fieldType: 'multiselect', required: true, options }] };
    const picked = () => page.locator('.select__multi-value__label').allTextContents();
    for (let i = 0; i < 2; i++) {
      expect((await gh.fill(page, plan, [{ key: 'question_105[]', value: ['India', 'Germany'] }])).failed).toEqual([]);
      expect((await picked()).sort()).toEqual(['Germany', 'India']);
    }
    plan.fields[0].options!.push({ label: 'France', value: '9' });
    expect((await gh.fill(page, plan, [{ key: 'question_105[]', value: ['France'] }])).failed).toHaveLength(1);
  }, 40_000);
});

// --------------------------------------------------------------------- Ashby
describe('AshbyAdapter DOM', () => {
  const ashby = new AshbyAdapter(opts);
  const base0 = (): ApplyPlan => ({
    ref: ref('ashby'),
    applyUrl: `${base}/ashby`,
    fields: [
      { key: '_systemfield_name', label: 'Name', fieldType: 'text', required: true },
      { key: '_systemfield_email', label: 'Email', fieldType: 'email', required: true },
      { key: '_systemfield_resume', label: 'Resume', fieldType: 'file', required: true },
    ],
  });

  it('finds no fields when the form never appears, instead of only name, email and resume', async () => {
    await page.setContent('<h1>Loading</h1>');
    expect((await ashby.discoverFields!(page, base0())).fields).toEqual([]);
  }, 30_000);

  it.each([
    ['success', '<h2>Success</h2><p>Cheers! Talk soon.</p>', { status: 'submitted' }],
    ['failure', '<h2>We couldn\'t submit your application</h2><p>There was a problem verifying this submission with CAPTCHA.</p>', { status: 'error', messages: [expect.stringMatching(/automatic check/)] }],
    ['blocked-application', '<h2>We couldn\'t submit your application</h2><div>You applied to this team already.</div>', { status: 'error', messages: [expect.stringMatching(/applied to this team already/)] }],
    ['failure', '<h2>We couldn\'t submit your application</h2><p>There was a problem with the network connection.</p>', { status: 'unknown' }],
  ])('reads what Ashby says after the click: %s', async (box, html, want) => {
    await page.setContent(`<div class="ashby-application-form-${box}-container">${html}</div>`);
    expect(await ashby.confirm(page)).toEqual(want);
  });

  it('clicks again when Ashby was still saving an answer, and only once it has finished', async () => {
    await page.goto(`${base}/ashby`);
    // Ashby's page: a click during a save only shows a toast, which goes away with the save.
    await page.evaluate(() => {
      const form = document.createElement('div');
      form.innerHTML = '<div data-field-path="q"><input id="q"></div><button>Submit Application</button><div class="_toasts_1"></div><p id="log"></p>';
      document.body.replaceChildren(form);
      const toast = form.querySelector('._toasts_1') as HTMLElement;
      const log = form.querySelector('#log') as HTMLElement;
      let saving = false;
      form.querySelector('input')!.addEventListener('blur', () => {
        saving = true;
        setTimeout(() => { saving = false; toast.textContent = ''; }, 600);
      });
      form.querySelector('button')!.addEventListener('click', () => {
        log.textContent += saving ? 'held ' : 'sent ';
        if (saving) toast.textContent = "We're updating your application (e.g. uploading files), please try again when they're finished.";
        else void fetch('/api/non-user-graphql?op=ApiSubmitSingleApplicationFormAction', { method: 'POST' }).catch(() => undefined);
      });
      form.querySelector('input')!.focus();
    });
    await ashby.submit(page);
    expect(await page.textContent('#log')).toBe('held sent ');
    expect(await ashby.confirm(page)).toEqual({ status: 'unknown', messages: [expect.stringMatching(/was sent/)] });
  }, 30_000);

  it('discoverFields reads every custom question type from the rendered DOM', async () => {
    await page.goto(`${base}/ashby`);
    const plan = await ashby.discoverFields!(page, base0());
    const by = Object.fromEntries(plan.fields.map((f) => [f.key, f]));
    expect(plan.fields).toHaveLength(9);
    expect(by._systemfield_name).toMatchObject({ fieldType: 'text', required: true, label: 'Name' });
    expect(by._systemfield_email.fieldType).toBe('email');
    expect(by._systemfield_resume.fieldType).toBe('file');
    expect(by._systemfield_location).toMatchObject({ fieldType: 'select', meta: { combobox: true, typeahead: true } });
    expect(by['9dbddae8-2594-40be-b4b9-92420e945f18']).toMatchObject({ fieldType: 'checkbox', meta: { yesNo: true } });
    expect(by['f890254e-5bf6-483d-87cb-a8cb9ec59a83']).toMatchObject({ fieldType: 'textarea', required: true });
    expect(by['cf0f1bc7-7ce6-4eb3-aebc-b6562141cb68']).toMatchObject({ fieldType: 'radio' });
    expect(by['cf0f1bc7-7ce6-4eb3-aebc-b6562141cb68'].options?.map((o) => o.label)).toEqual(['Man', 'Woman', 'I prefer not to answer']);
    expect(by['a76e67f9-eeb8-4d06-a9a5-b1596a9726e7']).toMatchObject({ fieldType: 'multiselect' });
  }, 30_000);

  it('keeps the explanation under a question', async () => {
    await page.goto(`${base}/ashby`);
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.setAttribute('data-field-path', 'consent');
      d.innerHTML = '<label for="consent">Data Consent</label><div class="ashby-application-form-question-description"><p>May we contact you for 2 years?</p></div><input type="radio" id="c1" name="consent"><label for="c1">I agree</label><input type="radio" id="c2" name="consent"><label for="c2">No, I do not agree</label>';
      document.querySelector('[data-field-path]')!.parentElement!.appendChild(d);
    });
    const plan = await ashby.discoverFields!(page, base0());
    expect(plan.fields.find((f) => f.key === 'consent')?.meta?.descriptionHtml).toContain('May we contact you for 2 years?');
    expect(plan.fields.find((f) => f.key === '_systemfield_name')?.meta?.descriptionHtml).toBeUndefined();
  }, 30_000);

  /** Ashby's education block as read on a live form (2026-12-26), with a search that always lists something. */
  const education = () => page.evaluate(() => {
    const id = '_systemfield_education_history';
    const dates = (k: string) => `<div id="${id}-${k}"><select><option value="">Month...</option><option value="5">May</option><option value="8">August</option></select>`
      + '<select><option value="">Year...</option><option value="2019">2019</option><option value="2015">2015</option></select></div>';
    const d = document.createElement('div');
    d.setAttribute('data-field-path', id);
    d.innerHTML = `<label class="_heading _required_x" for="${id}">Education History</label><label class="_required_x" for="${id}-school">School</label>`
      + `<input role="combobox"><div id="list"></div><input id="${id}-degree"><input id="${id}-major">${dates('startDate')}${dates('endDate')}`
      + `<label for="${id}-isCurrent"><input type="checkbox" id="${id}-isCurrent">Still Student?</label>`;
    document.querySelector('[data-field-path]')!.parentElement!.appendChild(d);
    const input = d.querySelector<HTMLInputElement>('[role=combobox]')!;
    input.addEventListener('input', () => {
      d.querySelector('#list')!.innerHTML = ['Example Institute of Art', 'Example Institute of Technology']
        .map((n) => `<div role="option"><div><span>${n}</span><span>India</span></div><span>example.edu</span></div>`).join('');
      d.querySelectorAll('[role=option]').forEach((o) => o.addEventListener('click', () => { input.value = o.querySelector('span')!.textContent!; d.querySelector('#list')!.innerHTML = ''; }));
    });
  });

  it('reads the education block box by box and fills it', async () => {
    await page.goto(`${base}/ashby`);
    await education();
    const plan = await ashby.discoverFields!(page, base0());
    const boxes = plan.fields.filter((f) => f.key.startsWith('_systemfield_education_history'));
    expect(boxes.map((f) => [f.label, f.required])).toEqual([
      ['School', true], ['Degree', false], ['Field of study', false],
      ['Education start month', false], ['Education start year', false], ['Education end month', false], ['Education end year', false],
    ]);
    const answers = ['Example Institute of Technology, Pune', 'B.Tech', 'Computer Science', 'August', '2015', 'May', '2019'];
    const report = await ashby.fill(page, plan, boxes.map((f, i) => ({ key: f.key, value: answers[i] })));
    expect(report.failed).toEqual([]);
    const seen = await page.evaluate(() => {
      const d = document.querySelector('[data-field-path="_systemfield_education_history"]')!;
      return [...Array.from(d.querySelectorAll<HTMLInputElement>('input:not([type=checkbox])')).map((i) => i.value), ...Array.from(d.querySelectorAll('select')).map((s) => s.selectedOptions[0].text)];
    });
    expect(seen).toEqual(['Example Institute of Technology', 'B.Tech', 'Computer Science', 'August', '2015', 'May', '2019']);
  }, 30_000);

  it('never picks another school because the search offers it', async () => {
    await page.goto(`${base}/ashby`);
    await education();
    const plan = await ashby.discoverFields!(page, base0());
    const report = await ashby.fill(page, plan, [{ key: '_systemfield_education_history-school', value: 'Example Institute' }]);
    expect(report.failed).toEqual([{ key: '_systemfield_education_history-school', error: expect.stringContaining('not in the list of schools') }]);
  }, 30_000);

  it('keeps the text at the top of a short section with what there is to write in it', async () => {
    await page.goto(`${base}/ashby`);
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.className = 'ashby-application-form-section-container';
      d.innerHTML = '<div class="ashby-application-form-section-header"><h2>Exercise</h2><div class="ashby-application-form-section-header-description"><p>Make a thread and paste its share link.</p></div></div>'
        + '<div data-field-path="link"><label for="link">Submission (Shared URL)</label><input id="link" type="url" required></div>'
        + '<div data-field-path="pick"><label for="pick">Which one?</label><input type="radio" id="p1" name="pick"><label for="p1">One</label></div>';
      document.querySelector('[data-field-path]')!.parentElement!.appendChild(d);
    });
    const by = Object.fromEntries((await ashby.discoverFields!(page, base0())).fields.map((f) => [f.key, f]));
    expect(by.link).toMatchObject({ fieldType: 'url', meta: { descriptionHtml: '<p>Make a thread and paste its share link.</p>' } });
    expect(by.pick.meta?.descriptionHtml).toBeUndefined();
  }, 30_000);

  it('sees that a Yes/No question is required from the star its label draws', async () => {
    await page.goto(`${base}/ashby`);
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.textContent = '.star::after { content: "*"; }';
      document.head.appendChild(style);
      const box = document.querySelector('[data-field-path]')!.parentElement!;
      for (const [key, cls] of [['yn-class', '_heading_f7_52 _required_f7_91'], ['yn-star', 'star'], ['yn-optional', '_heading_f7_52 _notRequired_1']]) {
        const d = document.createElement('div');
        d.setAttribute('data-field-path', key);
        d.innerHTML = `<label for="${key}" class="${cls}">Do you have relatives here?</label><button data-option="yes" type="button">Yes</button><button data-option="no" type="button">No</button>`;
        box.appendChild(d);
      }
    });
    const plan = await ashby.discoverFields!(page, base0());
    const required = Object.fromEntries(plan.fields.map((f) => [f.key, f.required]));
    expect(required).toMatchObject({ 'yn-class': true, 'yn-star': true, 'yn-optional': false });
  }, 30_000);

  it('reads the choices of a required list that shows them only once opened', async () => {
    await page.goto(`${base}/ashby`);
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.setAttribute('data-field-path', 'pay');
      d.innerHTML = '<label for="pay" class="_required_1">Expected salary</label><input id="pay" role="combobox" required>';
      document.querySelector('[data-field-path]')!.parentElement!.appendChild(d);
      const input = d.querySelector('input')!;
      const close = () => d.querySelector('[role=listbox]')?.remove();
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') close();
        if (e.key !== 'ArrowDown' || d.querySelector('[role=listbox]')) return;
        d.insertAdjacentHTML('beforeend', '<div role="listbox"><div role="option">Up to 1,000,000 INR</div><div role="option">Over 1,000,000 INR</div></div>');
      });
    });
    const plan = await ashby.discoverFields!(page, base0());
    expect(plan.fields.find((f) => f.key === 'pay')?.options?.map((o) => o.label)).toEqual(['Up to 1,000,000 INR', 'Over 1,000,000 INR']);
    expect(await page.locator('[role=option]').count()).toBe(0);
  }, 30_000);

  it('types a phone number into the number box, not the country list in front of it', async () => {
    await page.goto(`${base}/ashby`);
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.setAttribute('data-field-path', 'phone1');
      d.innerHTML = '<label for="phone1">Phone</label><select><option>India</option><option>Germany</option></select><input type="tel" id="phone1" required>';
      document.querySelector('[data-field-path]')!.parentElement!.appendChild(d);
    });
    const plan = await ashby.discoverFields!(page, base0());
    expect(plan.fields.find((f) => f.key === 'phone1')).toMatchObject({ fieldType: 'tel', required: true });
    const report = await ashby.fill(page, plan, [{ key: 'phone1', value: '+15550100' }]);
    expect(report.failed).toEqual([]);
    expect(await page.inputValue('#phone1')).toBe('+15550100');
  }, 30_000);

  it('reads a phone box with "may we text you" choices as a phone number, and says no to the texts', async () => {
    await page.goto(`${base}/ashby`);
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.setAttribute('data-field-path', 'phone2');
      const choice = (name: string, value: string, text: string) => `<label><input type="radio" name="${name}" value="${value}">${text}</label>`;
      d.innerHTML = `<label for="phone2">Phone</label><input type="tel" id="phone2" required>${['sms', 'chat']
        .map((n) => choice(n, 'given', 'Yes, I consent') + choice(n, 'notGiven', 'No, I do not consent'))
        .join('')}`;
      document.querySelector('[data-field-path]')!.parentElement!.appendChild(d);
    });
    const plan = await ashby.discoverFields!(page, base0());
    const phone = plan.fields.find((f) => f.key === 'phone2');
    expect(phone).toMatchObject({ fieldType: 'tel', required: true, label: 'Phone' });
    const report = await ashby.fill(page, plan, [{ key: 'phone2', value: '+15550100' }]);
    expect(report.failed).toEqual([]);
    expect(await page.inputValue('#phone2')).toBe('+15550100');
    expect(await page.locator('[data-field-path="phone2"] input:checked').evaluateAll((e) => e.map((i) => (i as HTMLInputElement).value))).toEqual(['notGiven', 'notGiven']);
  }, 30_000);

  const values = () => [
    { key: '_systemfield_name', value: 'Ada Lovelace' },
    { key: '_systemfield_email', value: 'ada@example.com' },
    { key: '_systemfield_resume', value: { filePath: resumePath } },
    { key: '2f73c135-4c72-40cf-84bc-ba7700192f2f', value: 'https://linkedin.com/in/ada' },
    { key: '_systemfield_location', value: 'Germany' },
    { key: '9dbddae8-2594-40be-b4b9-92420e945f18', value: 'no' },
    { key: 'f890254e-5bf6-483d-87cb-a8cb9ec59a83', value: 'A compiler.' },
    { key: 'cf0f1bc7-7ce6-4eb3-aebc-b6562141cb68', value: 'I prefer not to answer' },
    { key: 'a76e67f9-eeb8-4d06-a9a5-b1596a9726e7', value: ['Parent'] },
  ];

  it('fills every field type, submits and confirms', async () => {
    await page.goto(`${base}/ashby`);
    const plan = await ashby.discoverFields!(page, base0());
    const report = await ashby.fill(page, plan, values());
    expect(report.failed).toEqual([]);
    expect(report.filled).toHaveLength(9);
    expect(await page.inputValue('#_systemfield_name')).toBe('Ada Lovelace');
    expect(await page.inputValue('input[role="combobox"]')).toBe('Germany');
    expect(await page.getAttribute('button[data-option="no"]', 'aria-pressed')).toBe('true');
    expect(await page.getAttribute('button[data-option="yes"]', 'aria-pressed')).toBe('false');
    expect(await page.isChecked('[id="e2_cf0f1bc7-labeled-radio-2"]')).toBe(true);
    expect(await page.isChecked('[id="e2_a76e67f9-labeled-checkbox-1"]')).toBe(true);
    expect(await page.locator('#resume-chosen').textContent()).toBe('resume.pdf');

    await ashby.submit(page);
    expect(await ashby.confirm(page)).toEqual({ status: 'submitted' });
  }, 30_000);

  it('is idempotent on re-run (toggle buttons / radios / checkboxes stay put)', async () => {
    await page.goto(`${base}/ashby`);
    const plan = await ashby.discoverFields!(page, base0());
    await ashby.fill(page, plan, values());
    const again = await ashby.fill(page, plan, values());
    expect(again.failed).toEqual([]);
    expect(await page.getAttribute('button[data-option="no"]', 'aria-pressed')).toBe('true');
    expect(await page.locator('input[type="checkbox"]:checked').count()).toBe(1);
    expect(await page.locator('input[type="radio"]:checked').count()).toBe(1);
  }, 30_000);

  it('confirm extracts validation errors', async () => {
    await page.goto(`${base}/ashby`);
    await ashby.fill(page, base0(), [{ key: '_systemfield_name', value: 'Ada' }]);
    await ashby.submit(page);
    const res = await ashby.confirm(page);
    expect(res.status).toBe('error');
    expect(res.messages).toEqual(expect.arrayContaining(['Missing entry for required field']));
  }, 30_000);

  it('reports unmatched options per field', async () => {
    await page.goto(`${base}/ashby`);
    const plan = await ashby.discoverFields!(page, base0());
    const report = await ashby.fill(page, plan, [
      { key: 'cf0f1bc7-7ce6-4eb3-aebc-b6562141cb68', value: 'Martian' },
      { key: '_systemfield_name', value: 'Ada' },
    ]);
    expect(report.filled).toEqual(['_systemfield_name']);
    expect(report.failed[0].error).toMatch(/No option matching/);
  }, 30_000);
});

describe('WorkableAdapter DOM', () => {
  const wk = new WorkableAdapter(opts);
  const plan = (): ApplyPlan => ({
    ref: ref('workable'),
    applyUrl: `${base}/wk/apply`,
    fields: [
      { key: 'firstname', label: 'First name', fieldType: 'text', required: true },
      { key: 'lastname', label: 'Last name', fieldType: 'text', required: true },
      { key: 'email', label: 'Email', fieldType: 'email', required: true },
      { key: 'phone', label: 'Phone', fieldType: 'tel', required: false },
      { key: 'summary', label: 'Summary', fieldType: 'textarea', required: false },
      { key: 'resume', label: 'Resume', fieldType: 'file', required: true },
      { key: 'gdpr', label: 'Privacy notice consent', fieldType: 'checkbox', required: true, meta: { consent: true } },
      { key: 'CA_1001', label: 'Portfolio link', fieldType: 'textarea', required: true },
      { key: 'CA_1002', label: 'Expected salary', fieldType: 'text', required: false },
      {
        key: 'CA_1003',
        label: 'Notice',
        fieldType: 'select',
        required: false,
        options: [
          { label: 'Available immediately', value: '9001' },
          { label: '1 week', value: '9002' },
          { label: '1 month', value: '9003' },
        ],
      },
      { key: 'CA_1004', label: 'Eligible', fieldType: 'radio', required: false, options: [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }], meta: { boolean: true } },
      { key: 'QA_2001', label: 'Confirm', fieldType: 'radio', required: true, options: [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }], meta: { boolean: true } },
      {
        key: 'QA_2002',
        label: 'Areas',
        fieldType: 'multiselect',
        required: false,
        options: [{ label: 'Backend', value: '7001' }, { label: 'Frontend', value: '7002' }, { label: 'Data', value: '7003' }],
      },
      { key: 'QA_2003', label: 'Why', fieldType: 'textarea', required: true },
    ],
  });
  const values = () => [
    { key: 'firstname', value: 'Ada' },
    { key: 'lastname', value: 'Lovelace' },
    { key: 'email', value: 'ada@example.com' },
    { key: 'phone', value: '9876543210' },
    { key: 'gdpr', value: 'true' },
    { key: 'resume', value: { filePath: resumePath } },
    { key: 'CA_1001', value: 'https://example.com/ada' },
    { key: 'CA_1003', value: '1 month' },
    { key: 'CA_1004', value: 'true' },
    { key: 'QA_2001', value: 'yes' },
    { key: 'QA_2002', value: ['Backend', 'Data'] },
    { key: 'QA_2003', value: 'Because the mission fits.' },
  ];

  it('declines the cookie modal, fills text/file/dropdown/boolean/multiple, submits and confirms', async () => {
    await page.goto(`${base}/wk/apply`);
    const report = await wk.fill(page, plan(), values());
    expect(report.failed).toEqual([]);
    expect(report.filled).toHaveLength(12);
    expect(await page.inputValue('input[type="tel"]')).toBe('9876543210');
    expect(await page.getAttribute('#gdpr-box', 'aria-checked')).toBe('true');
    expect(await page.isChecked('input[name="gdpr"]')).toBe(true);
    expect(await page.locator('[data-ui="cookie-consent"]').count()).toBe(0);
    expect(await page.inputValue('#firstname')).toBe('Ada');
    expect(await page.inputValue('#QA_2003')).toBe('Because the mission fits.');
    expect(await page.locator('#resume-chosen').textContent()).toBe('resume.pdf');
    expect(await page.inputValue('input[role="combobox"]')).toBe('1 month');
    expect(await page.inputValue('input[name="CA_1003"]')).toBe('9003');
    expect(await page.isChecked('input[name="CA_1004"][value="true"]')).toBe(true);
    expect(await page.getAttribute('[data-ui="CA_1004"] [data-ui="option"]', 'aria-checked')).toBe('true');
    expect(await page.isChecked('input[name="QA_2001"][value="true"]')).toBe(true);
    expect(await page.locator('input[name="QA_2002"]:checked').count()).toBe(2);

    await wk.submit(page);
    expect(await wk.confirm(page)).toEqual({ status: 'submitted' });
  }, 30_000);

  it('is idempotent on re-run (no toggling, no duplicates)', async () => {
    await page.goto(`${base}/wk/apply`);
    await wk.fill(page, plan(), values());
    const again = await wk.fill(page, plan(), values());
    expect(again.failed).toEqual([]);
    expect(await page.locator('input[name="QA_2002"]:checked').count()).toBe(2);
    expect(await page.locator('input[type="radio"]:checked').count()).toBe(2);
    expect(await page.inputValue('input[name="CA_1003"]')).toBe('9003');
    expect(await page.getAttribute('#gdpr-box', 'aria-checked')).toBe('true'); // consent not toggled off
  }, 30_000);

  it('boolean fields accept "no"/false and a selected value can be switched', async () => {
    await page.goto(`${base}/wk/apply`);
    await wk.fill(page, plan(), [{ key: 'CA_1004', value: 'yes' }]);
    const r = await wk.fill(page, plan(), [{ key: 'CA_1004', value: 'no' }]);
    expect(r.failed).toEqual([]);
    expect(await page.isChecked('input[name="CA_1004"][value="false"]')).toBe(true);
  }, 30_000);

  it('confirm extracts field-level validation errors when required answers are missing', async () => {
    await page.goto(`${base}/wk/apply`);
    await wk.fill(page, plan(), [{ key: 'firstname', value: 'Ada' }]);
    await wk.submit(page);
    const res = await wk.confirm(page);
    expect(res.status).toBe('error');
    expect(res.messages).toEqual(expect.arrayContaining(['This field is required']));
  }, 30_000);

  it('reports unmatched options and unsupported field types per field, without aborting the rest', async () => {
    await page.goto(`${base}/wk/apply`);
    const p = plan();
    p.fields.push({ key: 'QA_2004', label: 'Education', fieldType: 'text', required: false, meta: { unsupported: true, workableType: 'group' } });
    const report = await wk.fill(page, p, [
      { key: 'CA_1003', value: 'Next decade' },
      { key: 'QA_2004', value: 'MSc' },
      { key: 'firstname', value: 'Ada' },
    ]);
    expect(report.filled).toEqual(['firstname']);
    expect(report.failed.map((f) => f.key).sort()).toEqual(['CA_1003', 'QA_2004']);
    expect(report.failed.find((f) => f.key === 'CA_1003')!.error).toMatch(/No option matching/);
    expect(report.failed.find((f) => f.key === 'QA_2004')!.error).toMatch(/Unsupported Workable field type "group"/);
  }, 30_000);

  it('fails cleanly when there is no form', async () => {
    await page.goto(`${base}/nope`);
    const report = await wk.fill(page, plan(), [{ key: 'firstname', value: 'Ada' }]);
    expect(report.filled).toEqual([]);
    expect(report.failed[0].error).toMatch(/form not found/);
  }, 30_000);

  it('confirm stays unknown (never submitted) while neither a success signal nor field errors exist', async () => {
    await page.goto(`${base}/wk/apply`);
    expect((await wk.confirm(page)).status).toBe('unknown');
  }, 30_000);
});

describe('SmartRecruitersAdapter DOM (fixture models the form; real form is behind DataDome and unverified)', () => {
  const sr = new SmartRecruitersAdapter(opts);
  const base0 = (): ApplyPlan => ({
    ref: ref('smartrecruiters'),
    applyUrl: `${base}/sr/apply`,
    fields: [{ key: 'firstName', label: 'First name', fieldType: 'text', required: true }],
  });

  it('discoverFields reads label/aria-driven controls: text, email, tel, file, select, radio group, checkbox group, consent', async () => {
    await page.goto(`${base}/sr/apply`);
    const plan = await sr.discoverFields!(page, base0());
    const by = Object.fromEntries(plan.fields.map((f) => [f.key, f]));
    expect(plan.fields.map((f) => f.key)).toEqual(['firstName', 'lastName', 'email', 'phoneNumber', 'city', 'resume', 'source', 'authorised', 'tech', 'why', 'consent']);
    expect(by.firstName).toMatchObject({ fieldType: 'text', required: true, label: 'First name' });
    expect(by.email.fieldType).toBe('email');
    expect(by.phoneNumber).toMatchObject({ fieldType: 'tel', required: false });
    expect(by.resume).toMatchObject({ fieldType: 'file', required: true });
    expect(by.source).toMatchObject({ fieldType: 'select', options: [{ label: 'Job board' }, { label: 'Referral' }, { label: 'Other' }] });
    expect(by.authorised).toMatchObject({ fieldType: 'radio', required: true, label: 'Are you legally authorised to work in this country?' });
    expect(by.authorised.options?.map((o) => o.label)).toEqual(['Yes', 'No']);
    expect(by.tech).toMatchObject({ fieldType: 'multiselect', required: false });
    expect(by.tech.options?.map((o) => o.label)).toEqual(['TypeScript', 'Go', 'Python']);
    expect(by.why).toMatchObject({ fieldType: 'textarea', required: true });
    expect(by.consent).toMatchObject({ fieldType: 'checkbox', required: true });
  }, 30_000);

  const values = () => [
    { key: 'firstName', value: 'Ada' },
    { key: 'lastName', value: 'Lovelace' },
    { key: 'email', value: 'ada@example.com' },
    { key: 'phoneNumber', value: '4155550100' },
    { key: 'resume', value: { filePath: resumePath } },
    { key: 'source', value: 'Referral' },
    { key: 'authorised', value: 'Yes' },
    { key: 'tech', value: ['TypeScript', 'Python'] },
    { key: 'why', value: 'Because the mission fits.' },
    { key: 'consent', value: 'true' },
  ];

  it('fills every field type, submits (not the "Apply" decoy) and confirms', async () => {
    await page.goto(`${base}/sr/apply`);
    const plan = await sr.discoverFields!(page, base0());
    const report = await sr.fill(page, plan, values());
    expect(report.failed).toEqual([]);
    expect(report.filled).toHaveLength(10);
    expect(await page.inputValue('#first-name')).toBe('Ada');
    expect(await page.inputValue('#source')).toBe('Referral');
    expect(await page.isChecked('#auth-yes')).toBe(true);
    expect(await page.locator('input[name="tech"]:checked').count()).toBe(2);
    expect(await page.isChecked('#consent')).toBe(true);
    expect(await page.locator('#resume-chosen').textContent()).toBe('resume.pdf');
    await sr.submit(page);
    expect(await sr.confirm(page)).toEqual({ status: 'submitted' });
  }, 30_000);

  it('is idempotent on re-run', async () => {
    await page.goto(`${base}/sr/apply`);
    const plan = await sr.discoverFields!(page, base0());
    await sr.fill(page, plan, values());
    const again = await sr.fill(page, plan, values());
    expect(again.failed).toEqual([]);
    expect(await page.locator('input[name="tech"]:checked').count()).toBe(2);
    expect(await page.isChecked('#consent')).toBe(true);
  }, 30_000);

  it('confirm extracts validation errors for missing required answers', async () => {
    await page.goto(`${base}/sr/apply`);
    const plan = await sr.discoverFields!(page, base0());
    await sr.fill(page, plan, [{ key: 'firstName', value: 'Ada' }]);
    await sr.submit(page);
    const res = await sr.confirm(page);
    expect(res.status).toBe('error');
    expect(res.messages).toEqual(expect.arrayContaining(['This field is required']));
  }, 30_000);

  it('reports unmatched options per field', async () => {
    await page.goto(`${base}/sr/apply`);
    const plan = await sr.discoverFields!(page, base0());
    const report = await sr.fill(page, plan, [
      { key: 'source', value: 'Smoke signal' },
      { key: 'firstName', value: 'Ada' },
    ]);
    expect(report.filled).toEqual(['firstName']);
    expect(report.failed[0].error).toMatch(/No option matching/);
  }, 30_000);

  it('discoverFields returns the baseline plan when the page has no form (e.g. a bot-wall interstitial)', async () => {
    await page.goto(`${base}/nope`);
    const plan = await sr.discoverFields!(page, base0());
    expect(plan.fields.map((f) => f.key)).toEqual(['firstName']);
  }, 30_000);
});

describe('GreenhouseAdapter async resume upload', () => {
  // Mimics the live board: picking a file uploads it in the background, then the <input> is replaced by
  // a ".file-upload__filename" row. Submitting before that row appears is rejected by Greenhouse.
  const html = (registers: boolean) => `<!doctype html><html><body><form id="application-form">
    <div role="group" aria-labelledby="upload-label-resume" class="file-upload">
      <div id="upload-label-resume">Resume/CV*</div>
      <div class="file-upload__wrapper"><input id="resume" type="file"></div>
    </div>
    <button type="submit">Submit application</button></form>
    <script>
      document.getElementById('resume').addEventListener('change', (e) => {
        const name = e.target.files[0].name;
        ${registers ? `setTimeout(() => { document.querySelector('.file-upload__wrapper').innerHTML =
          '<div class="file-upload__filename"><p>' + name + '</p></div>'; }, 400);` : ''}
      });
    </script></body></html>`;
  const plan = (): ApplyPlan => ({ ref: ref('greenhouse'), applyUrl: 'about:blank', fields: [{ key: 'resume', label: 'Resume/CV', fieldType: 'file', required: true }] });

  it('waits for the form to register the upload, and is idempotent afterwards', async () => {
    await page.setContent(html(true));
    const gh = new GreenhouseAdapter({ ...opts, uploadTimeoutMs: 3000 });
    const r1 = await gh.fill(page, plan(), [{ key: 'resume', value: { filePath: resumePath } }]);
    expect(r1.failed).toEqual([]);
    expect(await page.locator('.file-upload__filename').innerText()).toContain(path.basename(resumePath));
    const r2 = await gh.fill(page, plan(), [{ key: 'resume', value: { filePath: resumePath } }]);
    expect(r2.failed).toEqual([]);
  });

  it('re-picks the file when the uploader was not ready the first time', async () => {
    // First change event is lost (uploader not initialised yet); a later pick registers.
    await page.setContent(`<!doctype html><html><body><form id="application-form">
      <div role="group" aria-labelledby="upload-label-resume" class="file-upload">
        <div id="upload-label-resume">Resume/CV*</div>
        <div class="file-upload__wrapper"><input id="resume" type="file"></div>
      </div></form>
      <script>
        let ready = false; setTimeout(() => { ready = true; }, 300);
        document.getElementById('resume').addEventListener('change', (e) => {
          if (!ready) return;
          const name = e.target.files[0].name;
          document.querySelector('.file-upload__wrapper').innerHTML = '<div class="file-upload__filename"><p>' + name + '</p></div>';
        });
      </script></body></html>`);
    const gh = new GreenhouseAdapter({ ...opts, uploadTimeoutMs: 1500 });
    const r = await gh.fill(page, plan(), [{ key: 'resume', value: { filePath: resumePath } }]);
    expect(r.failed).toEqual([]);
  });

  it('reports the field as failed when the upload never registers (so nothing is submitted)', async () => {
    await page.setContent(html(false));
    const gh = new GreenhouseAdapter({ ...opts, uploadTimeoutMs: 800 });
    const r = await gh.fill(page, plan(), [{ key: 'resume', value: { filePath: resumePath } }]);
    expect(r.failed.map((f) => f.key)).toEqual(['resume']);
    expect(r.failed[0].error).toMatch(/did not complete/);
  });
});
