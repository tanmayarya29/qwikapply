/**
 * Workable adapter. Recon findings (2026-11-18, live public endpoints, read-only; sample board: apply.workable.com/huggingface):
 *  - List (primary): GET apply.workable.com/api/v1/widget/accounts/{account}?details=true -> { name, description, jobs:[{ title,
 *          shortcode, employment_type, telecommuting, department, url, shortlink, application_url, published_on (YYYY-MM-DD),
 *          country, city, state, locations[], description (HTML) }] }. One unauthenticated GET, no pagination, descriptions
 *          included. NOTE the widget `url`/`application_url` are account-less (apply.workable.com/j/{shortcode}), so we build the
 *          canonical https://apply.workable.com/{account}/j/{shortcode}/ ourselves.
 *  - List (fallback): POST apply.workable.com/api/v3/accounts/{account}/jobs  body {query,location,department,worktype,remote}
 *          -> { results:[{ id, shortcode, title, remote, location{city,region,country}, department[], published, workplace }],
 *          total, nextPage? }. A GET returns 404. Unknown accounts answer 200 with an empty list (indistinguishable from "no jobs").
 *          No descriptions here. Pagination (`token` / `nextPage`) is implemented from Workable's public docs and NOT verified
 *          (the only board I checked had a single page).
 *  - Question schema: GET apply.workable.com/api/v1/jobs/{shortcode}/form -> [{ name: section, fields:[{ id, label, required,
 *          type: text|email|paragraph|file|dropdown|boolean|..., maxLength, options:[{ name, value }], singleOption }] }].
 *          Public, account-less, JSON. So plan() needs no DOM.
 *  - Apply page: https://apply.workable.com/{account}/j/{shortcode}/apply/ is a client-rendered React SPA (the HTML shell has no
 *          form). Rendered DOM: form[data-ui="application-form"]; each field carries data-ui="{fieldId}":
 *            text/email  -> <input data-ui=id name=id>;  paragraph -> <textarea data-ui=id name=id>
 *            file        -> <input type=file data-ui=id> (visually hidden, label[for] is the "Choose file" button)
 *            dropdown    -> <div data-ui=id data-input-type=select> with a READONLY input[role=combobox]; clicking opens a
 *                           <dialog open> holding <ul role=listbox><li role=option value=...>; a hidden input[name=id] stores it
 *            boolean     -> <fieldset role=radiogroup data-ui=id> of <div data-ui=option role=radio aria-checked> wrapping a
 *                           hidden input[type=radio][value=true|false] and a visible YES / NO label
 *          Submit: button[data-ui="apply-button"] "Submit application". A "Cookie Consent" modal (data-ui=cookie-consent) overlays
 *          the page and is declined first. Cloudflare Turnstile is enabled (invisible container in the form; features
 *          wjb_acp_turnstile_captcha_enabled): in a real headless browser it may or may not auto-pass. A visible challenge is
 *          parked by the runner's captcha check, never solved.
 * NOT verified: the multiple-choice ("multiple"), date, number and phone widgets, the validation-error DOM and the post-submit
 * confirmation page; those are modelled on the other fields and on generic ARIA patterns and covered only by a local fixture.
 * Education / experience "group" fields (nested `fields`, rendered as "+ Add" repeaters) are not supported (fill reports them as failed
 * -> the run parks for a person). Phone is an intl-tel-input widget (country picker + input[type=tel]); consent is `{id:"gdpr",
 * type:"boolean", onlyTrueAllowed:true}` with NO label, rendered as div[data-ui=gdpr] > label > div[role=checkbox] (hidden input[name=gdpr]).
 * NOT verified against a live submit.
 */
import type { Locator, Page } from 'patchright';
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
import { assertSafeToken, AtsHttpError, atsFetchJson } from './ats-http';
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
  formWithEnabledSubmit,
  norm,
  optionLabel,
  Pacer,
  pollConfirm,
  runFill,
  Scope,
  setFile,
  truthy,
  visibleTexts,
} from './dom-utils';

const HOST = 'https://apply.workable.com';
const FORM = 'form[data-ui="application-form"]';
const ENTRY = (id: string) => attr('data-ui', id);
const RESERVED = new Set(['j', 'api', 'static', 'assets']);
const MAX_V3_PAGES = 10;

interface WidgetJob {
  title: string;
  shortcode: string;
  employment_type?: string;
  telecommuting?: boolean;
  department?: string;
  published_on?: string;
  created_at?: string;
  country?: string;
  city?: string;
  state?: string;
  description?: string;
}

interface V3Job {
  shortcode: string;
  title: string;
  remote?: boolean;
  workplace?: string;
  department?: string[] | string;
  published?: string;
  location?: { city?: string; region?: string | null; country?: string };
}

interface FormField {
  id: string;
  label: string;
  required?: boolean;
  type: string;
  options?: { name: string; value: string }[];
  singleOption?: boolean;
  onlyTrueAllowed?: boolean;
  fields?: FormField[];
}

const place = (...parts: (string | null | undefined)[]) => parts.map((p) => (p ?? '').trim()).filter(Boolean).join(', ') || undefined;
const date = (s?: string) => {
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

export class WorkableAdapter implements AtsAdapter {
  readonly id = 'workable' as const;
  private readonly pacer: Pacer;

  constructor(opts: AdapterOptions = {}) {
    this.pacer = new Pacer(opts);
  }

  parseUrl(raw: string): { boardToken: string; jobId?: string } | null {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return null;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.hostname.toLowerCase() !== 'apply.workable.com') return null;
    const segs = u.pathname.split('/').filter(Boolean);
    const acctOk = (s?: string) => (s && !RESERVED.has(s.toLowerCase()) && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s) ? s : null);
    const codeOk = (s?: string) => (s && /^[A-Za-z0-9]{6,16}$/.test(s) ? s : null);
    // API forms: /api/v3/accounts/{acct}/jobs[/{code}], /api/v1/widget/accounts/{acct}
    if (segs[0] === 'api') {
      const i = segs.indexOf('accounts');
      const acct = i >= 0 ? acctOk(segs[i + 1]) : null;
      if (!acct) return null;
      const code = segs[i + 2] === 'jobs' ? codeOk(segs[i + 3]) : null;
      return code ? { boardToken: acct, jobId: code } : { boardToken: acct };
    }
    // Account-less /j/{code} short links carry no board: not usable on their own.
    const acct = acctOk(segs[0]);
    if (!acct) return null;
    const code = segs[1] === 'j' ? codeOk(segs[2]) : null;
    return code ? { boardToken: acct, jobId: code } : { boardToken: acct };
  }

  private jobUrl(account: string, shortcode: string): string {
    return `${HOST}/${account}/j/${shortcode}/`;
  }

  async listJobs(boardToken: string, signal?: AbortSignal): Promise<DiscoveredJob[]> {
    const account = assertSafeToken(boardToken, 'Workable account');
    try {
      const data = await atsFetchJson<{ jobs?: WidgetJob[] }>(`${HOST}/api/v1/widget/accounts/${account}?details=true`, { signal });
      return (data.jobs ?? []).map((j) => ({
        ats: 'workable',
        boardToken: account,
        externalId: j.shortcode,
        title: j.title,
        url: this.jobUrl(account, j.shortcode),
        location: place(j.city, j.state, j.country),
        department: j.department || undefined,
        descriptionHtml: j.description,
        postedAt: date(j.published_on ?? j.created_at),
        remote: j.telecommuting,
      }));
    } catch (e) {
      // Widget disabled for this account: fall back to the paginated v3 listing (no descriptions).
      if (!(e instanceof AtsHttpError) || ![403, 404].includes(e.status)) throw e;
    }
    return this.listV3(account, signal);
  }

  private async listV3(account: string, signal?: AbortSignal): Promise<DiscoveredJob[]> {
    const out: DiscoveredJob[] = [];
    let token: string | undefined;
    for (let page = 0; page < MAX_V3_PAGES; page++) {
      const data = await atsFetchJson<{ results?: V3Job[]; nextPage?: string }>(`${HOST}/api/v3/accounts/${account}/jobs`, {
        signal,
        jsonBody: { query: '', location: [], department: [], worktype: [], remote: [], ...(token ? { token } : {}) },
      });
      for (const j of data.results ?? []) {
        out.push({
          ats: 'workable',
          boardToken: account,
          externalId: j.shortcode,
          title: j.title,
          url: this.jobUrl(account, j.shortcode),
          location: place(j.location?.city, j.location?.region, j.location?.country),
          department: Array.isArray(j.department) ? j.department[0] : j.department,
          postedAt: date(j.published),
          remote: j.remote ?? (j.workplace ? j.workplace === 'remote' : undefined),
        });
      }
      if (!data.nextPage) break;
      token = data.nextPage;
    }
    return out;
  }

  async plan(ref: AtsJobRef, signal?: AbortSignal): Promise<ApplyPlan> {
    const account = assertSafeToken(ref.boardToken, 'Workable account');
    const code = assertSafeToken(ref.jobId, 'Workable shortcode');
    const sections = await atsFetchJson<{ fields?: FormField[] }[]>(`${HOST}/api/v1/jobs/${code}/form`, { signal });
    const fields = (Array.isArray(sections) ? sections : []).flatMap((s) => s.fields ?? []).map(mapField);
    return {
      ref: { ats: 'workable', boardToken: account, jobId: code },
      applyUrl: `${HOST}/${account}/j/${code}/apply/`,
      fields,
    };
  }

  async fill(page: Page, plan: ApplyPlan, values: FilledValue[]): Promise<FillReport> {
    const scope = await findScope(page, FORM, this.pacer.stepTimeout * 2);
    if (!scope) {
      return { filled: [], failed: values.map((v) => ({ key: v.key, error: 'Workable application form not found on page' })) };
    }
    await this.dismissCookies(page);
    return runFill(plan, values, async (field, value) => {
      if (field.meta?.unsupported) throw new Error(`Unsupported Workable field type "${String(field.meta.workableType)}"`);
      const entry = scope.locator(`${FORM} ${ENTRY(field.key)}`).first();
      await entry.waitFor({ state: 'attached', timeout: this.pacer.stepTimeout });
      const shape = await entry.evaluate((el) => {
        const tag = el.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea') return (el as HTMLInputElement).type === 'file' ? 'file' : 'text';
        if (el.getAttribute('data-input-type') === 'select') return 'select';
        if (el.querySelector('input[type="radio"]')) return 'radio';
        if (el.querySelector('input[type="checkbox"]')) return 'checkbox';
        if (el.querySelector('input[type="file"]')) return 'file-wrapper';
        return 'text-wrapper';
      });
      switch (shape) {
        case 'file':
          return setFile(entry, asFilePath(value), this.pacer);
        case 'file-wrapper':
          return setFile(entry.locator('input[type="file"]'), asFilePath(value), this.pacer);
        case 'select':
          return this.fillSelect(scope, entry, field, asString(value));
        case 'radio':
          return this.fillRadio(entry, field, asString(value));
        case 'checkbox':
          return field.fieldType === 'checkbox'
            ? this.fillConsent(entry, truthy(asString(value)))
            : this.fillChecks(entry, field, asList(value));
        case 'text-wrapper':
          // phone widgets (intl-tel-input) put a country search box next to the number field: prefer type=tel
          return fillText(entry.locator('input[type="tel"], input:not([type="hidden"]):not([type="search"]), textarea').first(), asString(value), this.pacer);
        default:
          return fillText(entry, asString(value), this.pacer);
      }
    });
  }

  /** The consent modal overlays the form and intercepts clicks; decline optional cookies like a user who just wants to apply. */
  private async dismissCookies(page: Page): Promise<void> {
    for (const s of allScopes(page)) {
      const btn = s.locator('[data-ui="cookie-consent-decline"]').first();
      try {
        if (await btn.isVisible()) {
          await btn.click({ timeout: this.pacer.stepTimeout });
          await this.pacer.pause();
        }
      } catch {
        // already gone
      }
    }
  }

  private async fillSelect(scope: Scope, entry: Locator, field: ApplyField, raw: string): Promise<void> {
    const wanted = optionLabel(field, raw);
    const input = entry.locator('input[role="combobox"]').first();
    const current = await input.inputValue().catch(() => '');
    if (current && norm(current) === norm(wanted)) return; // idempotent
    await input.click({ timeout: this.pacer.stepTimeout });
    const options = entry.locator('[role="listbox"] [role="option"]');
    await options.first().waitFor({ state: 'visible', timeout: this.pacer.stepTimeout });
    const texts = (await options.allTextContents()).map((t) => t.trim());
    const i = bestMatch(texts, wanted);
    if (i < 0) {
      await input.press('Escape').catch(() => undefined);
      throw new Error(`No option matching "${wanted}" (saw ${texts.slice(0, 8).join(' | ')})`);
    }
    await options.nth(i).click({ timeout: this.pacer.stepTimeout });
    await this.pacer.pause();
    void scope;
  }

  /** Yes/No (and any single-choice) radio group: the inputs are aria-hidden, so click the visible role=radio wrapper. */
  private async fillRadio(entry: Locator, field: ApplyField, raw: string): Promise<void> {
    const options = entry.locator('[data-ui="option"], [role="radio"]');
    const n = await options.count();
    if (n === 0) throw new Error('No radio options found');
    const labels = (await options.allTextContents()).map((t) => t.trim());
    const wanted = field.meta?.boolean ? (truthy(raw) ? 'yes' : 'no') : optionLabel(field, raw);
    const i = bestMatch(labels, wanted);
    if (i < 0) throw new Error(`No option matching "${wanted}"`);
    if ((await options.nth(i).getAttribute('aria-checked')) === 'true') return; // idempotent
    await options.nth(i).click({ timeout: this.pacer.stepTimeout });
    await this.pacer.pause();
  }

  /** Single consent checkbox: a role=checkbox div wraps a hidden input; click the visible control, never the hidden input. */
  private async fillConsent(entry: Locator, want: boolean): Promise<void> {
    const control = entry.locator('[role="checkbox"]').first();
    const hasRole = (await control.count()) > 0;
    const checked = hasRole ? (await control.getAttribute('aria-checked')) === 'true' : await entry.locator('input[type="checkbox"]').first().isChecked();
    if (checked === want) return; // idempotent
    if (hasRole) await control.click({ timeout: this.pacer.stepTimeout });
    else await entry.locator('input[type="checkbox"]').first().evaluate((el) => (el.closest('label') ?? (el as HTMLElement)).click());
    await this.pacer.pause();
  }

  private async fillChecks(entry: Locator, field: ApplyField, wanted: string[]): Promise<void> {
    const boxes = entry.locator('input[type="checkbox"]');
    const n = await boxes.count();
    if (n === 0) throw new Error('No checkbox options found');
    const labels: string[] = [];
    for (let i = 0; i < n; i++) {
      const text = await boxes.nth(i).evaluate((el) => (el.closest('label')?.textContent ?? el.parentElement?.textContent ?? '').trim());
      labels.push(text);
    }
    for (const w of wanted) {
      const target = optionLabel(field, w);
      const i = bestMatch(labels, target);
      if (i < 0) throw new Error(`No option matching "${target}"`);
      if (await boxes.nth(i).isChecked()) continue; // idempotent
      await boxes.nth(i).evaluate((el) => (el.closest('label') ?? (el as HTMLElement)).click());
      await this.pacer.pause();
    }
  }

  async submit(page: Page): Promise<void> {
    await this.dismissCookies(page);
    const scope = (await findScope(page, FORM, this.pacer.stepTimeout)) ?? page;
    const btn = scope.locator('button[data-ui="apply-button"], button[type="submit"]').filter({ hasText: /submit/i }).first();
    await btn.waitFor({ state: 'visible', timeout: this.pacer.stepTimeout });
    await btn.scrollIntoViewIfNeeded().catch(() => undefined);
    await this.pacer.pause();
    await btn.click({ timeout: this.pacer.stepTimeout });
  }

  async confirm(page: Page): Promise<ConfirmResult> {
    return pollConfirm(page, this.pacer, {
      success: async (p) => {
        if (/\/apply\/success\b/i.test(p.url())) return true;
        for (const s of allScopes(p)) {
          const text = await bodyText(s);
          if (/thank you for (applying|your application|submitting)|application (has been |was )?(successfully )?(submitted|received|sent)|successfully (applied|submitted)/i.test(text)) return true;
        }
        return false;
      },
      fieldErrors: (p) => this.collectErrors(p),
      formReady: (p) => formWithEnabledSubmit(p, FORM, 'button[data-ui="apply-button"], button[type="submit"]'),
    });
  }

  /** Field-level errors only: aria-invalid controls and error elements inside the form (not generic banners). */
  private async collectErrors(page: Page): Promise<string[]> {
    const out: string[] = [];
    for (const s of allScopes(page)) {
      out.push(...(await visibleTexts(s, `${FORM} [data-role="error"], ${FORM} [id$="_error"], ${FORM} [data-ui$="_error"]`)));
      const invalid = await s
        .locator(`${FORM} [aria-invalid="true"]`)
        .evaluateAll((els) => els.map((e) => e.getAttribute('name') || e.getAttribute('id') || ''))
        .catch(() => [] as string[]);
      out.push(...invalid.filter(Boolean).map((n) => `Invalid field: ${n}`));
    }
    return [...new Set(out.filter(Boolean))];
  }
}

/** Public form-schema field -> ApplyField. Unknown widget types are kept but flagged so fill() fails them loudly. */
export function mapField(f: FormField): ApplyField {
  const base = { key: f.id, label: (f.label ?? f.id).trim(), required: f.required === true, selector: ENTRY(f.id) };
  const opts = (f.options ?? []).map((o) => ({ label: String(o.value).trim(), value: String(o.name) }));
  switch (f.type) {
    case 'text':
      return { ...base, fieldType: 'text' };
    case 'email':
      return { ...base, fieldType: 'email' };
    case 'paragraph':
      return { ...base, fieldType: 'textarea' };
    case 'file':
      return { ...base, fieldType: 'file' };
    case 'number':
      return { ...base, fieldType: 'number' };
    case 'date':
      return { ...base, fieldType: 'date' };
    case 'phone':
      return { ...base, fieldType: 'tel' };
    case 'boolean':
      // Consent (e.g. GDPR privacy notice): `onlyTrueAllowed`, no label, rendered as a single checkbox.
      if (f.onlyTrueAllowed) {
        return { ...base, label: f.label?.trim() || 'Privacy notice consent', fieldType: 'checkbox', meta: { consent: true } };
      }
      return { ...base, fieldType: 'radio', options: [{ label: 'Yes', value: 'true' }, { label: 'No', value: 'false' }], meta: { boolean: true } };
    case 'dropdown':
      return f.singleOption === false
        ? { ...base, fieldType: 'multiselect', options: opts }
        : { ...base, fieldType: 'select', options: opts };
    case 'multiple':
      return { ...base, fieldType: 'multiselect', options: opts };
    default:
      // e.g. `group` (education / experience: rendered as "+ Add" repeaters): a person has to do these.
      return { ...base, fieldType: 'text', meta: { unsupported: true, workableType: f.type } };
  }
}
