/**
 * Greenhouse adapter. Recon findings (2026-11-16, live public endpoints, read-only):
 *  - List:   GET boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true -> { jobs: [{ id, title, absolute_url,
 *            location.name, departments[], offices[], updated_at, first_published, content (HTML-entity-ESCAPED html) }] }.
 *            absolute_url may be a customer domain (careers.example.com/...?gh_jid=ID); the id is still the job id.
 *  - Schema: GET .../jobs/{id}?questions=true -> questions[{ label, required, fields[{ name, type, values[] }] }] plus
 *            location_questions[] (hidden lat/lng + "location" input_text). Field types seen: input_text, input_file,
 *            textarea (resume_text / cover_letter_text are "enter manually" alternates), multi_value_single_select,
 *            multi_value_multi_select (name ends with "[]"), input_hidden. values[] = [{ label, value:number }].
 *  - Apply page: https://job-boards.greenhouse.io/embed/job_app?for={token}&token={jobId} renders the bare React form
 *            (same page that custom-domain sites iframe). DOM ids === API field names (#first_name, #question_123).
 *            Selects are react-select: input#question_X[role=combobox][aria-labelledby=question_X-label]; options are
 *            [role=option] with id "react-select-question_X-option-N"; chosen text appears in .select__single-value.
 *            Extra DOM-only fields: #country (combobox), #candidate-location (combobox, API name "location"),
 *            phone is intl-tel-input. Files: <input type=file id=resume|cover_letter class=visually-hidden>.
 *            Multi-select = checkboxes id "question_X[]_{valueId}" name "question_X[]", or (seen 2027-01-02) a react-select
 *            list with input#question_X[] whose picks show in .select__multi-value__label. Errors render as #<id>-error.
 *            Submit: form#application-form button[type=submit] ("Submit application"), guarded by reCAPTCHA Enterprise
 *            (invisible); some boards then ask for an emailed 8-char security code (#security-input-N). Seen live
 *            2026-11-17: after the click the page shows the code inputs and the application is NOT complete until the
 *            code is entered (confirm() -> 'security_code'; enterSecurityCode() fills + resubmits). The exact DOM was not
 *            inspected without submitting, so BOTH shapes are supported: one input[id^=security-input] taking the whole
 *            code, or N single-character inputs (security-input-0..N-1, one char each).
 *  - EU region (job-boards.eu.greenhouse.io) is not supported (parseUrl returns null).
 * NOT verified against a live submit (never submit to real companies); fill/confirm verified against local fixtures.
 */
import { MONTHS } from '../profile/resume-facts';
import * as path from 'path';
import * as cheerio from 'cheerio';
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
import { assertSafeToken, atsFetchJson } from './ats-http';
import { greenhousePlaces, placeOf } from './board-places';
import { formatPay } from './pay-range';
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

const SECURITY_INPUT = 'input[id^="security-input"]';
const SECURITY_ANY = '[id^="security-input"]';
/** A company's own entry for a school it doesn't list: "Other", "[00] Other - Not Listed". */
const SCHOOL_NOT_LISTED = /^(?:\d+ )?other(?: (?:school|university|college|institution|not (?:listed|on the list)))*$/;
/** #school--0, #degree--0...: rendered by the form but not in the API's question list. */
const EDUCATION_FIELD = /^(school|degree|discipline|start-month|start-year|end-month|end-year)--0$/;
/** #company-name-0, #start-date-month-0...: the latest job, on boards that ask for it. */
const JOB_FIELD = /^(company-name|title|(?:start|end)-date-(?:month|year)|current-role)-0(?:_1)?$/;
const API = 'https://boards-api.greenhouse.io/v1/boards';
const FORM_SELECTOR = 'form#application-form, form.application--form, #application_form';

interface GhField {
  name: string;
  type: string;
  values?: { label: string; value: string | number }[];
}
interface GhQuestion {
  label: string;
  required: boolean;
  description?: string | null;
  fields: GhField[];
}
interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  location?: { name?: string };
  departments?: { name: string }[];
  offices?: { name?: string | null; location?: string | null }[];
  metadata?: { name?: string; value?: unknown }[] | null;
  updated_at?: string;
  first_published?: string;
  content?: string;
  pay_input_ranges?: { min_cents?: number; max_cents?: number; currency_type?: string }[];
  questions?: GhQuestion[];
  location_questions?: GhQuestion[];
  /** The voluntary survey (gender, race...). Some employers make it required, with a "rather not say" option. */
  demographic_questions?: { questions?: { id: number; label: string; required: boolean; answer_options?: { id: number; label: string }[] }[] } | null;
}

function decodeEntities(s: string): string {
  return cheerio.load(`<body>${s}</body>`)('body').text();
}
function htmlToText(html: string): string {
  return cheerio.load(`<body>${html}</body>`)('body').text().replace(/\s+/g, ' ').trim();
}
function toDate(s?: string): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export class GreenhouseAdapter implements AtsAdapter {
  readonly id = 'greenhouse' as const;
  private readonly pacer: Pacer;
  private readonly uploadTimeoutMs: number;

  constructor(opts: AdapterOptions = {}) {
    this.pacer = new Pacer(opts);
    this.uploadTimeoutMs = opts.uploadTimeoutMs ?? 30_000;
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
    const numeric = (s: string | null | undefined) => (s && /^\d+$/.test(s) ? s : undefined);
    const tokenOk = (s: string | null | undefined) => (s && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s) ? s : null);

    if (host === 'boards-api.greenhouse.io') {
      // /v1/boards/{token}[/jobs[/{id}]]
      if (segs[0] === 'v1' && segs[1] === 'boards' && tokenOk(segs[2])) {
        return { boardToken: segs[2], jobId: segs[3] === 'jobs' ? numeric(segs[4]) : undefined };
      }
      return null;
    }
    if (host !== 'boards.greenhouse.io' && host !== 'job-boards.greenhouse.io') return null;

    if (segs[0] === 'embed') {
      // /embed/job_app?for=x&token=y  |  /embed/job_board?for=x
      const token = tokenOk(u.searchParams.get('for'));
      if (!token) return null;
      return { boardToken: token, jobId: numeric(u.searchParams.get('token')) ?? numeric(u.searchParams.get('gh_jid')) };
    }
    const token = tokenOk(segs[0]);
    if (!token) return null;
    if (segs[1] === 'jobs') {
      const jobId = numeric(segs[2]);
      return jobId ? { boardToken: token, jobId } : { boardToken: token };
    }
    return { boardToken: token };
  }

  async listJobs(boardToken: string, signal?: AbortSignal): Promise<DiscoveredJob[]> {
    const t = assertSafeToken(boardToken, 'Greenhouse board token');
    const data = await atsFetchJson<{ jobs?: GhJob[] }>(`${API}/${t}/jobs?content=true&pay_transparency=true`, { signal });
    return (data.jobs ?? []).map((j) => {
      const html = j.content ? decodeEntities(j.content) : undefined;
      const { places, remoteFrom } = greenhousePlaces(j);
      const loc = placeOf(j.location?.name, places);
      return {
        ats: 'greenhouse',
        boardToken: t,
        externalId: String(j.id),
        title: j.title,
        url: j.absolute_url,
        location: loc,
        remoteFrom,
        department: j.departments?.[0]?.name,
        descriptionHtml: html,
        descriptionText: html ? htmlToText(html) : undefined,
        postedAt: toDate(j.first_published),
        updatedAt: toDate(j.updated_at),
        remote: loc ? /remote/i.test(loc) : undefined,
        // Greenhouse does not say whether a range is per year or per hour, so neither do we.
        salary: formatPay((j.pay_input_ranges ?? []).map((p) => ({ min: (p.min_cents ?? 0) / 100, max: (p.max_cents ?? 0) / 100, currency: p.currency_type }))),
      } satisfies DiscoveredJob;
    });
  }

  /**
   * Greenhouse uploads a picked file to S3 in the background (~2s) and only then registers it with the
   * form: the <input> is replaced by a ".file-upload__filename" row. Submitting before that completes is
   * rejected ("Resume/CV is required"), so wait for the filename row; no confirmation = failed field.
   * Seen live 2026-11-17 on job-boards.greenhouse.io (HackerRank).
   */
  private async fillFile(scope: Scope, key: string, filePath: string): Promise<void> {
    const base = path.basename(filePath);
    const group = scope.locator(`[role="group"][aria-labelledby="upload-label-${key}"]`);
    const done = group.locator('.file-upload__filename', { hasText: base });
    if ((await group.count()) === 0) {
      // Older/plain forms: a regular file input with no async upload.
      return setFile(scope.locator(attr('id', key, 'input')), filePath, this.pacer);
    }
    if ((await done.count()) > 0) return; // already uploaded (idempotent)
    // If the uploader script wasn't ready when the file was picked, the change event is lost
    // ("Cannot read properties of undefined (reading 'uploadFile')"): settle the page and pick it again.
    const firstWait = Math.min(8_000, this.uploadTimeoutMs);
    const waits = [firstWait, Math.max(this.uploadTimeoutMs - firstWait, 1_000)];
    for (let attempt = 0; attempt < waits.length; attempt++) {
      const waitMs = waits[attempt];
      const input = scope.locator(attr('id', key, 'input')).first();
      if ((await input.count()) > 0) {
        // Only on a retry: re-picking the same file fires no change event unless the input is cleared.
        // Never on the first pick: Greenhouse removes the input on an empty change event.
        if (attempt > 0) await input.setInputFiles([], { timeout: this.pacer.stepTimeout }).catch(() => undefined);
        if ((await input.count()) > 0) await input.setInputFiles(filePath, { timeout: this.pacer.stepTimeout });
      }
      const ok = await done.first().waitFor({ state: 'visible', timeout: waitMs }).then(() => true, () => false);
      if (ok) {
        await this.pacer.pause();
        return;
      }
      const page = 'page' in scope ? scope.page() : scope;
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    }
    throw new Error(`Upload of ${base} did not complete`);
  }

  async plan(ref: AtsJobRef, signal?: AbortSignal): Promise<ApplyPlan> {
    const t = assertSafeToken(ref.boardToken, 'Greenhouse board token');
    const id = assertSafeToken(ref.jobId, 'Greenhouse job id');
    const job = await atsFetchJson<GhJob>(`${API}/${t}/jobs/${id}?questions=true`, { signal });
    const fields: ApplyField[] = [];

    const addQuestion = (q: GhQuestion, isLocation: boolean) => {
      for (const f of q.fields) {
        const field = this.mapField(q, f, isLocation);
        if (field) fields.push(field);
      }
    };
    for (const q of job.questions ?? []) addQuestion(q, false);
    for (const q of job.location_questions ?? []) addQuestion(q, true);

    // Known here with their options, which the page only shows once a list is opened.
    for (const q of job.demographic_questions?.questions ?? []) {
      if (!q.required) continue;
      fields.push({
        key: String(q.id),
        label: q.label.replace(/\s+/g, ' ').trim(),
        fieldType: 'select',
        required: true,
        options: (q.answer_options ?? []).map((o) => ({ label: o.label.trim(), value: String(o.id) })),
        selector: attr('id', String(q.id)),
        meta: { combobox: true },
      });
    }

    // DOM-only extras present in the React board (tolerated if absent at fill time).
    if (!fields.some((f) => f.key === 'country')) {
      fields.push({
        key: 'country',
        label: 'Country',
        fieldType: 'select',
        required: false,
        selector: '#country',
        meta: { domOnly: true, combobox: true },
      });
    }

    return {
      ref: { ats: 'greenhouse', boardToken: t, jobId: id },
      applyUrl: `https://job-boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(t)}&token=${encodeURIComponent(id)}`,
      fields,
    };
  }

  private mapField(q: GhQuestion, f: GhField, isLocation: boolean): ApplyField | null {
    if (f.type === 'input_hidden') return null;
    const label = q.label.replace(/\s+/g, ' ').trim();
    const base = { label, required: !!q.required } as const;
    const options = (f.values ?? []).map((v) => ({ label: String(v.label), value: String(v.value) }));
    const meta: Record<string, unknown> = { ghType: f.type };
    if (q.description) meta.descriptionHtml = q.description;

    // The location input is rendered as a combobox with a different DOM id.
    if (isLocation && f.name === 'location') {
      return {
        ...base,
        key: 'location',
        fieldType: 'text',
        selector: '#candidate-location',
        meta: { ...meta, combobox: true, typeahead: true },
      };
    }
    const baseKey = f.name.replace(/\[\]$/, '');
    switch (f.type) {
      case 'input_text': {
        const ft = f.name === 'email' ? 'email' : f.name === 'phone' ? 'tel' : 'text';
        return { ...base, key: f.name, fieldType: ft, selector: attr('id', f.name), meta };
      }
      case 'textarea': {
        // resume_text / cover_letter_text are alternatives to the file upload.
        const alt = /_text$/.test(f.name);
        return {
          ...base,
          required: alt ? false : base.required,
          key: f.name,
          fieldType: 'textarea',
          selector: attr('id', f.name),
          meta: { ...meta, ...(alt ? { alternateOf: f.name.replace(/_text$/, '') } : {}) },
        };
      }
      case 'input_file':
        return { ...base, key: f.name, fieldType: 'file', selector: attr('id', f.name), meta };
      case 'multi_value_single_select':
        return {
          ...base,
          key: f.name,
          fieldType: 'select',
          options,
          selector: attr('id', f.name),
          meta: { ...meta, combobox: true },
        };
      case 'multi_value_multi_select':
        return {
          ...base,
          key: f.name,
          fieldType: 'multiselect',
          options,
          selector: attr('name', f.name, 'input'),
          meta: { ...meta, baseKey },
        };
      default:
        return { ...base, key: f.name, fieldType: 'text', selector: attr('id', f.name), meta };
    }
  }

  async fill(page: Page, plan: ApplyPlan, values: FilledValue[]): Promise<FillReport> {
    const scope = await findScope(page, FORM_SELECTOR, this.pacer.stepTimeout);
    if (!scope) {
      return {
        filled: [],
        failed: values.map((v) => ({ key: v.key, error: 'Greenhouse application form not found on page' })),
      };
    }
    return runFill(plan, values, async (field, value) => {
      switch (field.fieldType) {
        case 'file':
          return this.fillFile(scope, field.key, asFilePath(value));
        case 'select':
          return this.fillSelect(scope, field, asString(value));
        case 'multiselect':
          return this.fillMultiselect(scope, field, asList(value));
        case 'checkbox': {
          const loc = scope.locator(attr('id', field.key));
          return truthy(asString(value)) ? loc.check() : loc.uncheck();
        }
        case 'radio':
          return this.fillMultiselect(scope, field, asList(value));
        default: {
          if (field.meta?.school) return this.fillSchool(scope, field, asString(value));
          if (field.meta?.combobox) {
            return this.comboboxText(scope, scope.locator(field.selector ?? attr('id', field.key)), asString(value));
          }
          return fillText(scope.locator(attr('id', field.key)), asString(value), this.pacer);
        }
      }
    });
  }

  /**
   * Type-ahead combobox for the candidate location. Reads only THIS field's suggestions (the page also has a
   * phone-country list whose entries are role=option too), picks one containing the city, and verifies the
   * selection stuck. Never guesses and never leaves bare typed text: react-select clears it on blur and the
   * form then rejects the submission, so an unpickable value throws and the run parks instead of submitting.
   */
  private async comboboxText(scope: Scope, input: Locator, value: string): Promise<void> {
    const el = input.first();
    const selected = () =>
      el.evaluate((n) => n.closest('.select')?.querySelector('.select__single-value')?.textContent ?? '').catch(() => '');
    const city = norm(value.split(',')[0]);
    const current = await selected();
    if (current && city && norm(current).includes(city)) return; // idempotent
    const id = (await el.getAttribute('id').catch(() => null)) ?? '';
    const options = id
      ? scope.locator(`[id^="react-select-${id}-option"]`)
      : scope.locator('.select__menu [role="option"]');
    await el.waitFor({ state: 'attached', timeout: this.pacer.stepTimeout });
    for (const query of [value.slice(0, 40), value.split(',')[0].trim()].filter((q, i, a) => q && a.indexOf(q) === i)) {
      await el.click({ timeout: this.pacer.stepTimeout });
      await el.fill('');
      await el.pressSequentially(query, { delay: this.pacer.typeDelay });
      try {
        // Suggestions come from a geocoding call; give them time.
        await options.first().waitFor({ state: 'visible', timeout: Math.max(this.pacer.stepTimeout, 8000) });
      } catch {
        continue;
      }
      const texts = (await options.allTextContents()).map((t) => t.trim());
      const idx = city ? texts.findIndex((t) => norm(t).includes(city)) : -1;
      if (idx < 0) continue;
      await options.nth(idx).click({ timeout: this.pacer.stepTimeout });
      await this.pacer.pause();
      if (norm(await selected()).includes(city)) return;
    }
    await el.press('Escape').catch(() => undefined);
    throw new Error(`No location suggestion matching "${value}" could be selected`);
  }

  private async fillSelect(scope: Scope, field: ApplyField, raw: string): Promise<void> {
    const wanted = optionLabel(field, raw);
    const sel = attr('id', field.key);
    const el = scope.locator(sel).first();
    await el.waitFor({ state: 'attached', timeout: this.pacer.stepTimeout });
    const tag = await el.evaluate((n) => n.tagName.toLowerCase());
    if (tag === 'select') {
      const labels = await el.locator('option').allTextContents();
      const i = bestMatch(labels, wanted);
      if (i < 0) throw new Error(`No option matching "${wanted}"`);
      await el.selectOption({ label: labels[i] });
      return;
    }
    // react-select: current value lives in .select__single-value inside the same .select wrapper.
    const wrapper = scope.locator(`.select:has(${sel})`).first();
    const currentText = (await wrapper.locator('.select__single-value').first().textContent({ timeout: 500 }).catch(() => '')) ?? '';
    if (currentText && norm(currentText) === norm(wanted)) return; // idempotent
    const options = scope.locator(`[id^="react-select-${field.key}-option"]`);
    await pickFromCombobox(el, options, wanted, this.pacer, { allowFirst: field.key === 'country' });
  }

  private async fillMultiselect(scope: Scope, field: ApplyField, wanted: string[]): Promise<void> {
    const name = field.key; // e.g. question_1[]  (radio groups: plain name)
    const inputs = scope.locator(attr('name', name, 'input'));
    const n = await inputs.count();
    const list = scope.locator(`${attr('id', name, 'input')}[role="combobox"]`).first();
    if (n === 0 && (await list.count()) > 0) return this.fillMultiList(scope, field, list, wanted);
    if (n === 0) throw new Error('No checkbox inputs found');
    const labels: string[] = [];
    for (let i = 0; i < n; i++) {
      const id = await inputs.nth(i).getAttribute('id');
      const lab = id ? await scope.locator(attr('for', id, 'label')).first().textContent().catch(() => '') : '';
      labels.push((lab ?? '').trim());
    }
    for (const w of wanted) {
      const target = optionLabel(field, w);
      const i = bestMatch(labels, target);
      if (i < 0) throw new Error(`No checkbox matching "${target}"`);
      await inputs.nth(i).check({ timeout: this.pacer.stepTimeout });
      await this.pacer.pause();
    }
  }

  /** Several picks from a list: each shows as a chip, and the list closes after every one. */
  private async fillMultiList(scope: Scope, field: ApplyField, list: Locator, wanted: string[]): Promise<void> {
    const picked = () => list.evaluate((n) => [...(n.closest('.select')?.querySelectorAll('.select__multi-value__label') ?? [])].map((e) => e.textContent ?? ''));
    const options = scope.locator(`[id^="react-select-${field.key}-option"]`);
    for (const w of wanted) {
      const target = optionLabel(field, w);
      const has = async () => (await picked()).some((p) => norm(p) === norm(target));
      if (await has()) continue; // idempotent
      await pickFromCombobox(list, options, target, this.pacer);
      if (!(await has())) throw new Error(`"${target}" was not kept`);
    }
  }

  async submit(page: Page): Promise<void> {
    const scope = (await findScope(page, FORM_SELECTOR, this.pacer.stepTimeout)) ?? page;
    // NB: avoid Locator.last(): it was reported as not visible here.
    const inForm = scope.locator('form#application-form button[type="submit"]');
    const btn = (await inForm.count()) > 0 ? inForm.first() : scope.locator('button[type="submit"]').first();
    await btn.waitFor({ state: 'visible', timeout: this.pacer.stepTimeout });
    await btn.scrollIntoViewIfNeeded().catch(() => undefined);
    await this.pacer.pause();
    await btn.click({ timeout: this.pacer.stepTimeout });
  }

  async confirm(page: Page): Promise<ConfirmResult> {
    return pollConfirm(page, this.pacer, {
      success: async (p) => {
        if (/\/confirmation\b|[?&]confirmation=true|\/thanks?\b/i.test(p.url())) return true;
        for (const s of allScopes(p)) {
          const text = await bodyText(s);
          if (/thank you for applying|your application has been (submitted|received)|application (was )?(submitted|received)/i.test(text)) return true;
        }
        return false;
      },
      early: async (p) => {
        for (const s of allScopes(p)) {
          if (await s.locator(SECURITY_ANY).first().isVisible().catch(() => false)) {
            return { status: 'security_code', messages: ['Security code required (emailed verification code)'] };
          }
        }
        return null;
      },
      fieldErrors: (p) => this.collectErrors(p),
      formReady: (p) => formWithEnabledSubmit(p, FORM_SELECTOR, 'button[type="submit"]'),
    });
  }

  /**
   * Fills the emailed security code (one input, or one input per character), clicks the resubmit control and
   * re-confirms. Never touches the original submit flow: only the control inside the code challenge is clicked.
   */
  async enterSecurityCode(page: Page, code: string): Promise<ConfirmResult> {
    const chars = [...code.trim()];
    if (chars.length === 0) throw new Error('empty security code');
    let scope: Scope | null = null;
    for (const s of allScopes(page)) {
      if (await s.locator(SECURITY_INPUT).first().isVisible().catch(() => false)) {
        scope = s;
        break;
      }
    }
    if (!scope) throw new Error('security code inputs not found');
    const inputs = scope.locator(SECURITY_INPUT);
    const n = await inputs.count();
    if (n === 1) {
      await inputs.first().fill(chars.join(''), { timeout: this.pacer.stepTimeout });
    } else if (n >= chars.length) {
      for (let i = 0; i < chars.length; i++) {
        await inputs.nth(i).fill(chars[i], { timeout: this.pacer.stepTimeout });
      }
    } else {
      throw new Error(`unexpected security code layout (${n} inputs for ${chars.length} characters)`);
    }
    await this.pacer.pause();

    // The resubmit control: prefer a submit button in the same form as the code inputs, then the application
    // form's submit, then a visible button labelled like a verification action.
    const candidates = [
      inputs.first().locator('xpath=ancestor::form[1]').locator('button[type="submit"]'),
      scope.locator('form#application-form button[type="submit"]'),
      scope.getByRole('button', { name: /submit|verify|confirm|continue/i }),
    ];
    let clicked = false;
    for (const c of candidates) {
      const btn = c.first();
      if ((await btn.count().catch(() => 0)) > 0 && (await btn.isVisible().catch(() => false))) {
        await btn.click({ timeout: this.pacer.stepTimeout });
        clicked = true;
        break;
      }
    }
    if (!clicked) throw new Error('security code submit control not found');
    // Let the challenge resolve (inputs disappear on success) before re-reading the page; a wrong code leaves them.
    await inputs.first().waitFor({ state: 'hidden', timeout: this.pacer.stepTimeout }).catch(() => undefined);
    return this.confirm(page);
  }

  /** Field-level errors only: per-field `<id>-error` elements and aria-invalid inputs (never page alerts/toasts). */
  private async collectErrors(page: Page): Promise<string[]> {
    const out: string[] = [];
    for (const s of allScopes(page)) {
      out.push(...(await visibleTexts(s, '[id$="-error"], .helper-text--error, .field-error')));
      const invalid = await s
        .locator('[aria-invalid="true"]')
        .evaluateAll((els) =>
          els.map((e) => {
            const id = e.getAttribute('id') ?? '';
            const lab = id ? document.querySelector(`label[for="${id}"]`)?.textContent : '';
            return (lab ?? id).replace(/\s+/g, ' ').trim();
          }),
        )
        .catch(() => [] as string[]);
      out.push(...invalid.filter(Boolean).map((l) => `Invalid field: ${l}`));
    }
    return [...new Set(out.filter(Boolean))];
  }

  /**
   * Confirms the required flags from the page, and adds what the API leaves out: the education section, and any other
   * required field, so that the run answers or asks for it before Submit instead of being rejected after.
   */
  async discoverFields(page: Page, plan: ApplyPlan): Promise<ApplyPlan> {
    const scope = await findScope(page, FORM_SELECTOR, this.pacer.stepTimeout);
    if (!scope) return plan;
    const inputs = await scope
      .locator('input[id], textarea[id]')
      .evaluateAll((els) =>
        els.map((e) => ({
          id: e.id,
          required: e.getAttribute('aria-required') === 'true' || (e as HTMLInputElement).required,
          combobox: e.getAttribute('role') === 'combobox',
          type: e.getAttribute('type') ?? '',
          label: (document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.textContent ?? e.getAttribute('aria-label') ?? '').replace(/\*/g, '').replace(/\s+/g, ' ').trim(),
        })),
      )
      .catch(() => [] as { id: string; required: boolean; combobox: boolean; type: string; label: string }[]);
    const known = new Set(plan.fields.map((f) => (f.selector === '#candidate-location' ? 'candidate-location' : f.key)));
    const required = new Set(inputs.filter((i) => i.required).map((i) => i.id));
    const extra: ApplyField[] = [];
    const asksJob = inputs.some((i) => i.required && JOB_FIELD.test(i.id));
    for (const i of inputs) {
      const education = EDUCATION_FIELD.exec(i.id)?.[1];
      // Ticking "Current role" is what closes the end date, so it is read even though it is optional.
      if (asksJob && i.type === 'checkbox' && JOB_FIELD.test(i.id)) {
        extra.push({ key: i.id, label: i.label || 'Current role', fieldType: 'checkbox', required: false, selector: attr('id', i.id), meta: { domOnly: true } });
        continue;
      }
      // A box the form insists on, such as the consent below the survey. Boxes of a known question have its name first.
      if (i.type === 'checkbox' && i.required && i.label && !/^question_/.test(i.id)) {
        extra.push({ key: i.id, label: i.label, fieldType: 'checkbox', required: true, selector: attr('id', i.id), meta: { domOnly: true } });
        continue;
      }
      if (known.has(i.id) || !i.label || (!education && (!i.required || !['', 'text', 'number', 'email', 'tel', 'url'].includes(i.type)))) continue;
      extra.push({
        key: i.id,
        // "Start date month" alone reads as the day the user could start.
        label: JOB_FIELD.test(i.id) ? `Your latest job: ${i.label.toLowerCase()}` : i.label,
        fieldType: i.combobox && education !== 'school' ? 'select' : i.type === 'number' ? 'number' : 'text',
        required: i.required,
        selector: attr('id', i.id),
        meta: { domOnly: true, combobox: i.combobox, ...(education === 'school' ? { school: true } : {}) },
      });
    }
    for (const f of extra) {
      const list = f.key.startsWith('degree--') ? 'degrees' : f.key.startsWith('discipline--') ? 'disciplines' : null;
      if (/^(?:start|end)-(?:date-month-0|month--0)$/.test(f.key)) f.options = MONTHS.map((m) => ({ label: m, value: m }));
      if (list) f.options = await this.educationOptions(plan.ref.boardToken, list);
    }
    return { ...plan, fields: [...plan.fields.map((f) => (required.has(f.key) ? { ...f, required: true } : f)), ...extra] };
  }

  /** The degrees or fields of study this board offers. Without them the user is asked. */
  private async educationOptions(boardToken: string, list: 'degrees' | 'disciplines'): Promise<ApplyField['options']> {
    try {
      const t = assertSafeToken(boardToken, 'Greenhouse board token');
      const data = await atsFetchJson<{ items?: { id: number; text: string }[] }>(`${API}/${t}/education/${list}`);
      return (data.items ?? []).map((i) => ({ label: i.text, value: String(i.id) }));
    } catch {
      return undefined;
    }
  }

  /** Schools come from a search as you type. A school that is not in Greenhouse's list goes in as "Other", its own entry for that. */
  private async fillSchool(scope: Scope, field: ApplyField, school: string): Promise<void> {
    const el = scope.locator(attr('id', field.key)).first();
    const options = scope.locator(`[id^="react-select-${field.key}-option"]`);
    const plain = (s: string) => norm(s.replace(/\([^)]*\)/g, ' ')).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/^the /, '').trim();
    const wanted = [school, school.split(',')[0]].map(plain).filter(Boolean);
    await el.waitFor({ state: 'attached', timeout: this.pacer.stepTimeout });
    for (const query of [...new Set([school.split(/[,(]/)[0].trim(), 'Other'])]) {
      await el.click({ timeout: this.pacer.stepTimeout });
      await el.fill('');
      await el.pressSequentially(query.slice(0, 60), { delay: this.pacer.typeDelay });
      const found = () => options.allTextContents().then((t) => t.findIndex((x) => (query === 'Other' ? SCHOOL_NOT_LISTED.test(plain(x)) : wanted.includes(plain(x)))));
      let index = -1;
      for (const until = Date.now() + Math.max(this.pacer.stepTimeout, 5000); index < 0 && Date.now() < until; ) {
        index = await found().catch(() => -1);
        if (index < 0) await el.page().waitForTimeout(250);
      }
      if (index < 0) continue;
      await options.nth(index).click({ timeout: this.pacer.stepTimeout });
      await this.pacer.pause();
      return;
    }
    await el.press('Escape').catch(() => undefined);
    throw new Error(`"${school}" is not in the list of schools`);
  }
}
