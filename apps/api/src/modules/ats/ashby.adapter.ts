/**
 * Ashby adapter. Recon findings (2026-11-16, live public endpoints, read-only):
 *  - List: GET api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true -> { apiVersion, jobs:[{ id (uuid), title,
 *          department, team, employmentType, location, secondaryLocations[], publishedAt (ISO), isListed, isRemote,
 *          workplaceType (Remote|Hybrid|OnSite), address.postalAddress, jobUrl, applyUrl, descriptionHtml, descriptionPlain,
 *          compensation }] }. The public API has NO application-form schema, and the SSR HTML (window.__appData) only carries
 *          posting metadata -> plan() can only return the 3 system fields; call discoverFields(page, plan) on the loaded
 *          apply page to read the real form from the DOM. (The non-user GraphQL endpoint rejected GET; POST was not tried.)
 *  - Apply page: https://jobs.ashbyhq.com/{name}/{id}/application (React SPA; form is NOT in an iframe, reCAPTCHA Enterprise
 *          invisible). Every field is a wrapper div[data-field-path="{fieldId}"] containing label[for={fieldId}]:
 *            system: _systemfield_name (text), _systemfield_email (email), _systemfield_resume (file, hidden input),
 *                    _systemfield_location (role=combobox typeahead, input has NO id/name)
 *            custom: input/textarea with id === name === field uuid; file input id=uuid
 *            Yes/No booleans: <button data-option="yes|no" aria-pressed> + a hidden checkbox name=uuid
 *            single choice: fieldset of input[type=radio] (id "{entry}_{uuid}-labeled-radio-N") each with label[for=id]
 *            multi choice: input[type=checkbox] list with label[for=id]
 *          Submit: button[type=submit] "Submit Application". After success Ashby shows a "successfully submitted" message.
 *          Every answer is saved on Ashby's side as it is typed. While one is still saving, a click on Submit sends nothing:
 *          a toast says to try again when it is finished, and goes away by itself (STILL_SAVING). Submitting is the request
 *          SUBMIT_REQUEST.
 *          After the click (read from Ashby's own page code, 2026-12-25) the form is replaced by one of the boxes in OUTCOME;
 *          the success text can be the company's own. Server-side corrections show in an alert above the form.
 */
import type { Locator, Page } from 'playwright';
import type {
  AdapterOptions,
  ApplyField,
  ApplyPlan,
  AtsAdapter,
  AtsJobRef,
  ConfirmResult,
  DiscoveredJob,
  FilledValue,
  FillReport,
} from './ats.types';
import { ashbyPlaces, placeOf } from './board-places';
import { assertSafeToken, atsFetchJson } from './ats-http';
import { formatPay, payPeriod } from './pay-range';
import { MONTHS } from '../profile/resume-facts';
import {
  allScopes,
  asFilePath,
  asList,
  asString,
  attr,
  bestMatch,
  bodyText,
  findScope,
  fillText,
  norm,
  optionLabel,
  Pacer,
  pollConfirm,
  formWithEnabledSubmit,
  pickFromCombobox,
  runFill,
  Scope,
  setFile,
  truthy,
  visibleTexts,
} from './dom-utils';

const API = 'https://api.ashbyhq.com/posting-api/job-board';
const ENTRY = (key: string) => attr('data-field-path', key, 'div');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One wrapper around a whole block (school, degree, field of study, dates), of which only the school must be filled in. */
export const EDUCATION = '_systemfield_education_history';
const EDUCATION_BOXES: { part: string; label: string; date?: 'startDate' | 'endDate'; unit?: 0 | 1 }[] = [
  { part: 'school', label: 'School' },
  { part: 'degree', label: 'Degree' },
  { part: 'major', label: 'Field of study' },
  // Named like Greenhouse's date boxes, which the resume's own dates already answer.
  { part: 'start-month--0', label: 'Education start month', date: 'startDate', unit: 0 },
  { part: 'start-year--0', label: 'Education start year', date: 'startDate', unit: 1 },
  { part: 'end-month--0', label: 'Education end month', date: 'endDate', unit: 0 },
  { part: 'end-year--0', label: 'Education end year', date: 'endDate', unit: 1 },
];

interface AshbyJob {
  id: string;
  title: string;
  department?: string;
  team?: string;
  location?: string;
  address?: { postalAddress?: { addressCountry?: string } | null } | null;
  secondaryLocations?: { location?: string; address?: { postalAddress?: { addressCountry?: string } | null } | null }[] | null;
  isListed?: boolean;
  isRemote?: boolean;
  workplaceType?: string;
  publishedAt?: string;
  jobUrl: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
  compensation?: {
    summaryComponents?: { compensationType?: string; interval?: string; currencyCode?: string | null; minValue?: number | null; maxValue?: number | null }[];
  };
}

/** Ashby leaves the type off its submit button, and a button without one submits. */
const SUBMIT = 'button:not([type="button"]):not([type="reset"]):has-text("submit")';

const OUTCOME = {
  success: '.ashby-application-form-success-container',
  failure: '.ashby-application-form-failure-container',
  blocked: '.ashby-application-form-blocked-application-container',
};
const TOAST = '[class*="toast" i]';
const STILL_SAVING = /try again when they(?:'|’)?re finished/i;
const SUBMIT_REQUEST = /\/api\/non-user-graphql\?op=\w*submit\w*form/i;
const SAVE_WAIT_MS = 60_000;
/** Ashby's own check did not trust the sender. Never retried or worked around: the user sends it themselves. */
const NOT_TRUSTED = /captcha|flagged|spam/i;
/** A dropped connection or a server error: the application may still have arrived. */
const MAYBE_SENT = /network connection|something went wrong/i;
/** The resume upload and Ashby's own checks run after the click. */
const CONFIRM_TIMEOUT_MS = 45_000;

export class AshbyAdapter implements AtsAdapter {
  readonly id = 'ashby' as const;
  private readonly pacer: Pacer;
  /** Pages whose Submit was clicked, and whether the application request left the page. */
  private readonly clicked = new WeakMap<Page, { sent: boolean }>();

  constructor(opts: AdapterOptions = {}) {
    this.pacer = new Pacer({ confirmTimeoutMs: CONFIRM_TIMEOUT_MS, ...opts });
  }

  parseUrl(raw: string): { boardToken: string; jobId?: string } | null {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return null;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    const segs = u.pathname.split('/').filter(Boolean);
    const nameOk = (s?: string) => (s && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s) ? s : null);
    if (host === 'jobs.ashbyhq.com') {
      const name = nameOk(segs[0]);
      if (!name) return null;
      return UUID.test(segs[1] ?? '') ? { boardToken: name, jobId: segs[1] } : { boardToken: name };
    }
    if (host === 'api.ashbyhq.com' && segs[0] === 'posting-api' && segs[1] === 'job-board') {
      const name = nameOk(segs[2]);
      return name ? { boardToken: name } : null;
    }
    return null;
  }

  async listJobs(boardToken: string, signal?: AbortSignal): Promise<DiscoveredJob[]> {
    const name = assertSafeToken(boardToken, 'Ashby board name');
    const data = await atsFetchJson<{ jobs?: AshbyJob[] }>(`${API}/${name}?includeCompensation=true`, { signal });
    return (data.jobs ?? [])
      .filter((j) => j.isListed !== false)
      .map((j) => {
        const { country, places, remoteFrom } = ashbyPlaces(j);
        const posted = j.publishedAt ? new Date(j.publishedAt) : undefined;
        return {
          ats: 'ashby',
          boardToken: name,
          externalId: j.id,
          title: j.title,
          url: j.jobUrl,
          location: placeOf(j.location, places, country),
          remoteFrom,
          department: j.department ?? j.team,
          descriptionHtml: j.descriptionHtml,
          descriptionText: j.descriptionPlain,
          postedAt: posted && !Number.isNaN(posted.getTime()) ? posted : undefined,
          remote: j.isRemote ?? (j.workplaceType ? /remote/i.test(j.workplaceType) : undefined),
          salary: formatPay(
            (j.compensation?.summaryComponents ?? [])
              .filter((c) => c.compensationType === 'Salary')
              .map((c) => ({ min: c.minValue, max: c.maxValue, currency: c.currencyCode, period: payPeriod(c.interval) })),
          ),
        } satisfies DiscoveredJob;
      });
  }

  /** Baseline plan (system fields only). Use discoverFields() on the loaded page for custom questions. */
  async plan(ref: AtsJobRef, _signal?: AbortSignal): Promise<ApplyPlan> {
    const name = assertSafeToken(ref.boardToken, 'Ashby board name');
    const id = assertSafeToken(ref.jobId, 'Ashby posting id');
    return {
      ref: { ats: 'ashby', boardToken: name, jobId: id },
      applyUrl: `https://jobs.ashbyhq.com/${name}/${id}/application`,
      fields: [
        { key: '_systemfield_name', label: 'Name', fieldType: 'text', required: true, selector: attr('id', '_systemfield_name') },
        { key: '_systemfield_email', label: 'Email', fieldType: 'email', required: true, selector: attr('id', '_systemfield_email') },
        { key: '_systemfield_resume', label: 'Resume', fieldType: 'file', required: true, selector: attr('id', '_systemfield_resume') },
      ],
    };
  }

  /** Read the rendered React form (page must be at plan.applyUrl). */
  async discoverFields(page: Page, plan: ApplyPlan): Promise<ApplyPlan> {
    const scope = await findScope(page, '[data-field-path]', this.pacer.stepTimeout * 2);
    // Never fall back to name, email and resume: the form would be sent without its other questions.
    if (!scope) return { ...plan, fields: [] };
    const raw = await scope.locator('[data-field-path]').evaluateAll((entries) =>
      entries.map((e) => {
        const key = e.getAttribute('data-field-path') ?? '';
        const labelFor = e.querySelector(`label[for="${key.replace(/"/g, '\\"')}"]`) ?? e.querySelector('label');
        const label = (labelFor?.textContent ?? '').replace(/\s+/g, ' ').replace(/\*$/, '').trim();
        // A phone box can come with "may we text you" choices. They belong to the phone number, not to a question.
        const isPhone = !!e.querySelector('input[type="tel"]');
        // "Exercise Submission (Shared URL)" is explained only at the top of its section.
        const section = e.closest('.ashby-application-form-section-container');
        const intro = section && section.querySelectorAll('[data-field-path]').length <= 3
          ? section.querySelector('.ashby-application-form-section-header-description')?.innerHTML ?? ''
          : '';
        const radios = Array.from(isPhone ? [] : e.querySelectorAll('input[type="radio"]')).map((r) => {
          const id = r.getAttribute('id') ?? '';
          return (document.querySelector(`label[for="${id}"]`)?.textContent ?? '').trim();
        });
        const checks = Array.from(isPhone ? [] : e.querySelectorAll('input[type="checkbox"]')).map((r) => {
          const id = r.getAttribute('id') ?? '';
          return id ? (document.querySelector(`label[for="${id}"]`)?.textContent ?? '').trim() : '';
        });
        // A phone field has a country list in front of the number: the number box is the one to fill.
        const input = (e.querySelector('input[type="tel"]') ?? e.querySelector('input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, select')) as
          | HTMLInputElement
          | null;
        return {
          key,
          label,
          help: e.querySelector('.ashby-application-form-question-description')?.innerHTML ?? '',
          intro,
          // Yes/No buttons carry no "required" of their own: the only sign is the label's class, which draws the star.
          required:
            !!e.querySelector('[required], [aria-required="true"]') ||
            /\*\s*$/.test(labelFor?.textContent ?? '') ||
            /(?:^|[\s_])required(?:$|[\s_])/i.test(labelFor?.getAttribute('class') ?? '') ||
            (!!labelFor && getComputedStyle(labelFor, '::after').content.includes('*')),
          hasFile: !!e.querySelector('input[type="file"]'),
          hasYesNo: !!e.querySelector('button[data-option]'),
          radios,
          checks: checks.filter(Boolean),
          isCombobox: input?.getAttribute('role') === 'combobox',
          isSelect: input?.tagName === 'SELECT',
          selectOptions: input?.tagName === 'SELECT' ? Array.from((input as unknown as HTMLSelectElement).options).map((o) => o.text) : [],
          tag: input?.tagName.toLowerCase() ?? '',
          type: input?.getAttribute('type') ?? '',
        };
      }),
    );
    const fields: ApplyField[] = [];
    for (const r of raw) {
      if (!r.key) continue;
      if (r.key === EDUCATION) {
        for (const { part, label, date } of EDUCATION_BOXES) {
          fields.push({
            key: `${EDUCATION}-${part}`, label, fieldType: date ? 'select' : 'text', required: part === 'school' && r.required, selector: ENTRY(EDUCATION),
            ...(part.includes('month') ? { options: MONTHS.map((m) => ({ label: m, value: m })) } : {}),
          });
        }
        continue;
      }
      const base = { key: r.key, label: r.label || r.key, required: r.required, selector: ENTRY(r.key) };
      let f: ApplyField;
      if (r.hasFile) f = { ...base, fieldType: 'file' };
      else if (r.hasYesNo)
        f = { ...base, fieldType: 'checkbox', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }], meta: { yesNo: true } };
      else if (r.radios.length) f = { ...base, fieldType: 'radio', options: r.radios.map((l) => ({ label: l, value: l })) };
      else if (r.checks.length) f = { ...base, fieldType: 'multiselect', options: r.checks.map((l) => ({ label: l, value: l })) };
      else if (r.isSelect)
        f = { ...base, fieldType: 'select', options: r.selectOptions.filter(Boolean).map((l) => ({ label: l, value: l })) };
      else if (r.isCombobox) f = { ...base, fieldType: 'select', meta: { combobox: true, typeahead: r.key === '_systemfield_location' } };
      else if (r.tag === 'textarea') f = { ...base, fieldType: 'textarea' };
      else {
        const ft = (
          { email: 'email', tel: 'tel', url: 'url', number: 'number', date: 'date' } as Record<string, ApplyField['fieldType']>
        )[r.type];
        f = { ...base, fieldType: ft ?? 'text' };
      }
      // "Data Consent" says what it is about only in the text under it.
      // A section's text goes only with something to write: a choice is judged by its own words.
      const help = r.help || (['text', 'textarea', 'url'].includes(f.fieldType) ? r.intro : '');
      fields.push(help ? { ...f, meta: { ...f.meta, descriptionHtml: help } } : f);
    }
    // Such a list shows its choices only once opened, and an answer has to be one of them.
    for (const f of fields) if (f.required && f.meta?.combobox && !f.meta.typeahead) f.options = await this.listOptions(scope, f.key);
    return { ...plan, fields };
  }

  async fill(page: Page, plan: ApplyPlan, values: FilledValue[]): Promise<FillReport> {
    const scope = await findScope(page, '[data-field-path]', this.pacer.stepTimeout * 2);
    if (!scope) {
      return { filled: [], failed: values.map((v) => ({ key: v.key, error: 'Ashby application form not found on page' })) };
    }
    return runFill(plan, values, async (field, value) => {
      if (field.key.startsWith(`${EDUCATION}-`)) return this.fillEducation(scope, field.key.slice(EDUCATION.length + 1), asString(value));
      const entry = scope.locator(ENTRY(field.key)).first();
      await entry.waitFor({ state: 'attached', timeout: this.pacer.stepTimeout });
      switch (field.fieldType) {
        case 'file':
          return setFile(entry.locator('input[type="file"]'), asFilePath(value), this.pacer);
        case 'checkbox':
          return this.fillBoolean(entry, asString(value));
        case 'radio':
          return this.fillChoice(scope, entry, asList(value).slice(0, 1), 'radio', field);
        case 'multiselect':
          return this.fillChoice(scope, entry, asList(value), 'checkbox', field);
        case 'select':
          return this.fillSelect(scope, entry, field, asString(value));
        case 'tel': {
          const tel = entry.locator('input[type="tel"]');
          await fillText((await tel.count()) ? tel : entry.locator('input'), asString(value), this.pacer);
          // "May we text you?": no, unless the user says so themselves.
          for (const no of await entry.locator('input[type="radio"][value="notGiven"]').all()) await no.check({ force: true, timeout: this.pacer.stepTimeout });
          return;
        }
        default:
          return fillText(entry.locator('input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea'), asString(value), this.pacer);
      }
    });
  }

  /** The choices of a closed list; undefined when it shows none before something is typed. */
  private async listOptions(scope: Scope, key: string): Promise<ApplyField['options']> {
    const input = scope.locator(ENTRY(key)).first().locator('input[role="combobox"]').first();
    const options = scope.locator('[role="option"]');
    try {
      await input.click({ timeout: this.pacer.stepTimeout });
      await input.press('ArrowDown');
      await options.first().waitFor({ state: 'visible', timeout: Math.min(this.pacer.stepTimeout, 2_000) });
      const labels = (await options.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
      return labels.length ? labels.map((l) => ({ label: l, value: l })) : undefined;
    } catch {
      return undefined;
    } finally {
      await input.press('Escape').catch(() => undefined);
      await options.first().waitFor({ state: 'hidden', timeout: 1_000 }).catch(() => undefined);
    }
  }

  private async fillEducation(scope: Scope, part: string, value: string): Promise<void> {
    const entry = scope.locator(ENTRY(EDUCATION)).first();
    const box = EDUCATION_BOXES.find((b) => b.part === part);
    if (box?.date) {
      const select = entry.locator(`${attr('id', `${EDUCATION}-${box.date}`)} select`).nth(box.unit!);
      await select.selectOption({ label: value }, { timeout: this.pacer.stepTimeout });
      return this.pacer.pause();
    }
    if (part !== 'school') return fillText(entry.locator(attr('id', `${EDUCATION}-${part}`)), value, this.pacer);
    // Ashby keeps only a school picked from its search, which always lists something: take the same name or none.
    const input = entry.locator('input[role="combobox"]').first();
    const options = scope.locator('[role="option"]');
    const plain = (s: string) => norm(s.replace(/\([^)]*\)/g, ' ')).replace(/^the /, '');
    const wanted = [value, value.split(',')[0]].map(plain).filter(Boolean);
    await input.click({ timeout: this.pacer.stepTimeout });
    await input.fill('');
    await input.pressSequentially(value.split(/[,(]/)[0].trim().slice(0, 80), { delay: this.pacer.typeDelay });
    for (const until = Date.now() + Math.max(this.pacer.stepTimeout, 5000); Date.now() < until; ) {
      // The name comes first, then the country and the website.
      const names = await options.evaluateAll((els) => els.map((e) => e.querySelector('span')?.textContent ?? e.textContent ?? '')).catch(() => [] as string[]);
      const index = names.findIndex((n) => wanted.includes(plain(n)));
      if (index >= 0) {
        await options.nth(index).click({ timeout: this.pacer.stepTimeout });
        return this.pacer.pause();
      }
      await input.page().waitForTimeout(250);
    }
    await input.fill('').catch(() => undefined);
    await input.press('Escape').catch(() => undefined);
    throw new Error(`"${value}" is not in the list of schools`);
  }

  /** Yes/No button pair backed by a hidden checkbox. */
  private async fillBoolean(entry: Locator, raw: string): Promise<void> {
    const want = truthy(raw) ? 'yes' : 'no';
    const btn = entry.locator(`button[data-option="${want}"]`).first();
    if ((await btn.count()) === 0) {
      const cb = entry.locator('input[type="checkbox"]').first();
      return truthy(raw) ? cb.check({ force: true }) : cb.uncheck({ force: true });
    }
    if ((await btn.getAttribute('aria-pressed')) === 'true') return; // idempotent
    await btn.click({ timeout: this.pacer.stepTimeout });
    await this.pacer.pause();
  }

  private async fillChoice(
    _scope: Scope,
    entry: Locator,
    wanted: string[],
    kind: 'radio' | 'checkbox',
    field: ApplyField,
  ): Promise<void> {
    const inputs = entry.locator(`input[type="${kind}"]`);
    const n = await inputs.count();
    if (n === 0) throw new Error('No inputs found');
    const labels: string[] = [];
    for (let i = 0; i < n; i++) {
      const id = await inputs.nth(i).getAttribute('id');
      const lab = id ? await entry.locator(attr('for', id, 'label')).first().textContent().catch(() => '') : '';
      labels.push((lab ?? '').trim());
    }
    for (const w of wanted) {
      const target = optionLabel(field, w);
      const i = bestMatch(labels, target);
      if (i < 0) throw new Error(`No option matching "${target}"`);
      if (await inputs.nth(i).isChecked()) continue; // idempotent
      // Inputs are visually hidden behind custom controls; click the label like a user would.
      const id = await inputs.nth(i).getAttribute('id');
      if (id) await entry.locator(attr('for', id, 'label')).first().click({ timeout: this.pacer.stepTimeout });
      else await inputs.nth(i).check({ force: true });
      await this.pacer.pause();
    }
  }

  private async fillSelect(scope: Scope, entry: Locator, field: ApplyField, raw: string): Promise<void> {
    const wanted = optionLabel(field, raw);
    const native = entry.locator('select').first();
    if ((await native.count()) > 0) {
      const labels = await native.locator('option').allTextContents();
      const i = bestMatch(labels, wanted);
      if (i < 0) throw new Error(`No option matching "${wanted}"`);
      await native.selectOption({ index: i });
      return;
    }
    const input = entry.locator('input[role="combobox"]').first();
    const current = await input.inputValue().catch(() => '');
    if (current && norm(current) === norm(wanted)) return; // idempotent
    const options = scope.locator('[role="option"]');
    await pickFromCombobox(input, options, wanted, this.pacer, { allowFirst: field.meta?.typeahead === true });
  }

  async submit(page: Page): Promise<void> {
    const scope = (await findScope(page, '[data-field-path]', this.pacer.stepTimeout)) ?? page;
    const btn = scope.locator(SUBMIT).first();
    await btn.waitFor({ state: 'visible', timeout: this.pacer.stepTimeout });
    await btn.scrollIntoViewIfNeeded().catch(() => undefined);
    await this.pacer.pause();
    const state = { sent: false };
    this.clicked.set(page, state);
    page.on('request', (r) => { if (SUBMIT_REQUEST.test(r.url())) state.sent = true; });
    // Leaving the last box saves it, which must not start with the click itself.
    await scope.locator(':focus').blur({ timeout: 500 }).catch(() => undefined);
    const deadline = Date.now() + SAVE_WAIT_MS;
    do {
      await btn.click({ timeout: this.pacer.stepTimeout });
      // Click again only after Ashby itself said that this click sent nothing and to try once more.
    } while (!state.sent && (await this.heldBySaving(page, state, deadline)) && !state.sent);
  }

  /** True once a "still saving, try again" toast has come and gone; false when the click was taken, or time is up. */
  private async heldBySaving(page: Page, state: { sent: boolean }, deadline: number): Promise<boolean> {
    const saving = async () => (await this.toasts(page)).some((t) => STILL_SAVING.test(t));
    const until = async (done: () => Promise<boolean>, end: number) => {
      while (!(await done())) {
        if (state.sent || Date.now() >= end) return false;
        await new Promise((r) => setTimeout(r, 50));
      }
      return true;
    };
    if (!(await until(saving, Math.min(deadline, Date.now() + 1_500)))) return false;
    return until(async () => !(await saving()), deadline);
  }

  private async toasts(page: Page): Promise<string[]> {
    return (await Promise.all(allScopes(page).map((s) => visibleTexts(s, TOAST)))).flat();
  }

  async confirm(page: Page): Promise<ConfirmResult> {
    const result = await pollConfirm(page, this.pacer, {
      success: async (p) => {
        for (const s of allScopes(p)) {
          if (await s.locator(OUTCOME.success).first().isVisible().catch(() => false)) return true;
          const text = await bodyText(s);
          if (/(application|form) (was |has been )?successfully submitted|thank you for (applying|your application|submitting)|your application (has been|was) (submitted|received)/i.test(text)) return true;
        }
        return false;
      },
      early: (p) => this.refusal(p),
      fieldErrors: (p) => this.collectErrors(p),
      formReady: (p) => formWithEnabledSubmit(p, '[data-field-path]', SUBMIT),
    });
    if (result.status !== 'unknown') return result;
    const state = this.clicked.get(page);
    return state ? { ...result, messages: [state.sent ? 'The form was sent, but the page never said it arrived.' : 'We saw nothing leave the form after the click.', ...(result.messages ?? [])] } : result;
  }

  /** "We couldn't submit your application": Ashby says itself that nothing was sent, and why. */
  private async refusal(page: Page): Promise<ConfirmResult | null> {
    const notTrusted: ConfirmResult = { status: 'error', messages: ['Ashby’s automatic check didn’t accept it. Open the form in your own browser and send it yourself.'] };
    if ((await this.toasts(page)).some((t) => NOT_TRUSTED.test(t))) return notTrusted;
    for (const s of allScopes(page)) {
      const [said] = await visibleTexts(s, `${OUTCOME.failure}, ${OUTCOME.blocked}`);
      if (!said) continue;
      if (NOT_TRUSTED.test(said)) return notTrusted;
      return MAYBE_SENT.test(said) ? null : { status: 'error', messages: [said.replace(/\s+/g, ' ').trim()] };
    }
    return null;
  }

  /** Field-level errors, and the corrections Ashby lists above the form after its own check. */
  private async collectErrors(page: Page): Promise<string[]> {
    const out: string[] = [];
    for (const s of allScopes(page)) {
      out.push(...(await visibleTexts(s, '[data-field-path] [data-error], [data-field-path] [class*="errorMessage" i], [data-field-path] [class*="_error_" i], [data-field-path] .err')));
      out.push(...(await visibleTexts(s, '.ashby-application-form-container [role="alert"] li')));
      const invalid = await s
        .locator('[data-field-path] [aria-invalid="true"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('id') || e.getAttribute('name') || ''))
        .catch(() => [] as string[]);
      out.push(...invalid.filter(Boolean).map((n) => `Invalid field: ${n}`));
    }
    return [...new Set(out.filter(Boolean))];
  }
}
