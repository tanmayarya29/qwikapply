/**
 * Lever adapter. Recon findings (2026-11-16, live public endpoints, read-only):
 *  - List: GET api.lever.co/v0/postings/{site}?mode=json -> JSON array of { id (uuid), text (title), hostedUrl, applyUrl,
 *          categories{location,team,department,commitment,allLocations[]}, workplaceType (remote|hybrid|on-site),
 *          createdAt (epoch ms), description/descriptionPlain (+ lists[], additional/additionalPlain, opening*) }.
 *          NO question schema in the public API -> plan() parses the server-rendered apply page instead (plain HTTP GET).
 *  - Apply page: https://jobs.lever.co/{site}/{id}/apply  (server-rendered <form id="application-form">, multipart POST).
 *          Standard fields by name: resume (file, hidden #resume-upload-input), name, email, phone, location (typeahead,
 *          hidden selectedLocation), org, urls[LinkedIn|GitHub|Portfolio|...], comments (textarea #additional-information).
 *          Custom questions are "cards": hidden input cards[{cardId}][baseTemplate] holds JSON
 *          { text, fields:[{ type: text|textarea|dropdown|multiple-choice|multiple-select, text, required, options[{text}] }] };
 *          controls are named cards[{cardId}][field{i}] (radio/checkbox value === option text; dropdown = <select>).
 *          Optional EEO/diversity survey: eeo[...] selects; consents: consent[...] checkboxes.
 *          Uploading a resume triggers server-side parsing ("Analyzing resume...") that can overwrite name/email/etc., so
 *          files are filled FIRST and we wait for .resume-upload-working to clear.
 *          Submit: #btn-submit (type=button; invisible hCaptcha, token in h-captcha-response). Success redirects to
 *          /{site}/{id}/thanks.
 *  - EU region (jobs.eu.lever.co) is not supported (parseUrl returns null).
 * NOT verified against a live submit; fill/confirm verified against a local fixture modelled on the real page.
 */
import * as cheerio from 'cheerio';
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
import { assertSafeToken, atsFetchJson, atsFetchText } from './ats-http';
import { formatPay, payPeriod } from './pay-range';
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
  runFill,
  Scope,
  setFile,
  truthy,
  visibleTexts,
} from './dom-utils';

const API = 'https://api.lever.co/v0/postings';
const FORM = 'form#application-form';

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  workplaceType?: string;
  description?: string;
  descriptionPlain?: string;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
  categories?: { location?: string; team?: string; department?: string; allLocations?: string[] };
}

interface CardField {
  type: string;
  text: string;
  required?: boolean;
  options?: { text: string }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class LeverAdapter implements AtsAdapter {
  readonly id = 'lever' as const;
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
    const host = u.hostname.toLowerCase();
    const segs = u.pathname.split('/').filter(Boolean);
    const siteOk = (s?: string) => (s && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s) ? s : null);
    if (host === 'jobs.lever.co') {
      const site = siteOk(segs[0]);
      if (!site) return null;
      return UUID.test(segs[1] ?? '') ? { boardToken: site, jobId: segs[1] } : { boardToken: site };
    }
    if (host === 'api.lever.co') {
      // /v0/postings/{site}[/{id}]
      if (segs[0] === 'v0' && segs[1] === 'postings') {
        const site = siteOk(segs[2]);
        if (!site) return null;
        return UUID.test(segs[3] ?? '') ? { boardToken: site, jobId: segs[3] } : { boardToken: site };
      }
    }
    return null;
  }

  async listJobs(boardToken: string, signal?: AbortSignal): Promise<DiscoveredJob[]> {
    const site = assertSafeToken(boardToken, 'Lever site');
    const data = await atsFetchJson<LeverPosting[]>(`${API}/${site}?mode=json`, { signal });
    return (Array.isArray(data) ? data : []).map((p) => ({
      ats: 'lever',
      boardToken: site,
      externalId: p.id,
      title: p.text,
      url: p.hostedUrl,
      location: p.categories?.location ?? p.categories?.allLocations?.[0],
      department: p.categories?.department ?? p.categories?.team,
      descriptionHtml: p.description,
      descriptionText: p.descriptionPlain,
      postedAt: typeof p.createdAt === 'number' ? new Date(p.createdAt) : undefined,
      remote: p.workplaceType ? p.workplaceType === 'remote' : undefined,
      salary: p.salaryRange ? formatPay([{ ...p.salaryRange, period: payPeriod(p.salaryRange.interval) }]) : undefined,
    }));
  }

  async plan(ref: AtsJobRef, signal?: AbortSignal): Promise<ApplyPlan> {
    const site = assertSafeToken(ref.boardToken, 'Lever site');
    const id = assertSafeToken(ref.jobId, 'Lever posting id');
    const applyUrl = `https://jobs.lever.co/${site}/${id}/apply`;
    const html = await atsFetchText(applyUrl, { signal, accept: 'text/html' });
    return { ref: { ats: 'lever', boardToken: site, jobId: id }, applyUrl, fields: parseLeverForm(html) };
  }

  async discoverFields(page: Page, plan: ApplyPlan): Promise<ApplyPlan> {
    const html = await page.content();
    const fields = parseLeverForm(html);
    return fields.length ? { ...plan, fields } : plan;
  }

  async fill(page: Page, plan: ApplyPlan, values: FilledValue[]): Promise<FillReport> {
    const scope = await findScope(page, FORM, this.pacer.stepTimeout);
    if (!scope) {
      return {
        filled: [],
        failed: values.map((v) => ({ key: v.key, error: 'Lever application form not found on page' })),
      };
    }
    return runFill(plan, values, async (field, value) => {
      switch (field.fieldType) {
        case 'file':
          await setFile(scope.locator(attr('name', field.key, 'input')), asFilePath(value), this.pacer);
          // Resume parsing may rewrite other inputs; let it finish before we write our values.
          await scope
            .locator('.resume-upload-working')
            .first()
            .waitFor({ state: 'hidden', timeout: 10_000 })
            .catch(() => undefined);
          return;
        case 'select':
          return this.fillSelect(scope, field, asString(value));
        case 'radio':
          return this.fillChoice(scope, field, asList(value).slice(0, 1), 'radio');
        case 'multiselect':
          return this.fillChoice(scope, field, asList(value), 'checkbox');
        case 'checkbox': {
          const loc = scope.locator(attr('name', field.key, 'input')).first();
          return truthy(asString(value)) ? loc.check() : loc.uncheck();
        }
        default: {
          const loc = scope.locator(attr('name', field.key));
          if (field.key === 'location') {
            // Idempotent: already typed AND a suggestion was selected on a previous run.
            const [cur, sel] = await Promise.all([
              loc.first().inputValue().catch(() => ''),
              scope.locator(attr('name', 'selectedLocation', 'input')).first().inputValue().catch(() => ''),
            ]);
            if (sel && norm(cur) === norm(asString(value))) return;
          }
          if (field.key !== 'location') return fillText(loc, asString(value), this.pacer);
          // Lever looks a place up on key presses only: text put in the box in one go never brings up a suggestion.
          await loc.first().fill('', { timeout: this.pacer.stepTimeout });
          await loc.first().pressSequentially(asString(value), { delay: 30 });
          await this.pickLocationSuggestion(scope, loc, asString(value), field.required);
        }
      }
    });
  }

  /**
   * Lever's location box is a typeahead that sets hidden selectedLocation. Click a suggestion ONLY if it
   * contains the city (first comma-separated part of the value). If none does: a required field is reported
   * as failed (the form would not accept free text), an optional one keeps the typed text.
   */
  private async pickLocationSuggestion(scope: Scope, input: Locator, value: string, required: boolean): Promise<void> {
    const items = scope.locator('.dropdown-results .dropdown-location, .dropdown-container .dropdown-location');
    const city = norm(value.split(',')[0]);
    // Lever looks the place up as you type, which can take several seconds; until then it may show older results.
    for (const until = Date.now() + (required ? 10_000 : 3_000); city; ) {
      const texts = (await items.allTextContents().catch(() => [] as string[])).map((t) => t.trim());
      const idx = texts.findIndex((t) => norm(t).includes(city));
      if (idx >= 0 && (await items.nth(idx).isVisible().catch(() => false))) {
        await items.nth(idx).click();
        return;
      }
      if (Date.now() >= until) break;
      await input.page().waitForTimeout(200);
    }
    if (required) {
      await input.fill('').catch(() => undefined);
      throw new Error(`No location suggestion matching "${value}"`);
    }
  }

  private async fillSelect(scope: Scope, field: ApplyField, raw: string): Promise<void> {
    const wanted = optionLabel(field, raw);
    const el = scope.locator(attr('name', field.key, 'select')).first();
    await el.waitFor({ state: 'attached', timeout: this.pacer.stepTimeout });
    const labels = await el.locator('option').allTextContents();
    const i = bestMatch(labels, wanted);
    if (i < 0) throw new Error(`No option matching "${wanted}"`);
    const current = await el.evaluate((n) => (n as HTMLSelectElement).selectedOptions[0]?.textContent ?? '');
    if (norm(current) === norm(labels[i])) return; // idempotent
    await el.selectOption({ index: i });
    await this.pacer.pause();
  }

  private async fillChoice(scope: Scope, field: ApplyField, wanted: string[], kind: 'radio' | 'checkbox'): Promise<void> {
    const inputs = scope.locator(attr('name', field.key, `input[type="${kind}"]`));
    const n = await inputs.count();
    if (n === 0) throw new Error('No inputs found');
    const values: string[] = [];
    for (let i = 0; i < n; i++) values.push((await inputs.nth(i).getAttribute('value')) ?? '');
    for (const w of wanted) {
      const target = optionLabel(field, w);
      const i = bestMatch(values, target);
      if (i < 0) throw new Error(`No option matching "${target}"`);
      await inputs.nth(i).check({ timeout: this.pacer.stepTimeout });
      await this.pacer.pause();
    }
  }

  async submit(page: Page): Promise<void> {
    const scope = (await findScope(page, FORM, this.pacer.stepTimeout)) ?? page;
    const btn = scope.locator('#btn-submit, button[data-qa="btn-submit"]').first();
    await btn.waitFor({ state: 'visible', timeout: this.pacer.stepTimeout });
    await btn.scrollIntoViewIfNeeded().catch(() => undefined);
    await this.pacer.pause();
    await btn.click({ timeout: this.pacer.stepTimeout });
  }

  async confirm(page: Page): Promise<ConfirmResult> {
    return pollConfirm(page, this.pacer, {
      success: async (p) => {
        if (/\/thanks\/?(\?|#|$)/i.test(p.url())) return true;
        for (const s of allScopes(p)) {
          const text = await bodyText(s);
          if (/application (has been )?(submitted|received)|thank you for (your )?(applying|application)|we('| ha)ve received your application/i.test(text)) return true;
        }
        return false;
      },
      fieldErrors: (p) => this.collectErrors(p),
      formReady: (p) => formWithEnabledSubmit(p, FORM, '#btn-submit, button[data-qa="btn-submit"]'),
    });
  }

  /** Field-level errors only: aria-invalid inputs and per-field error elements (never the generic page banner). */
  private async collectErrors(page: Page): Promise<string[]> {
    const out: string[] = [];
    for (const s of allScopes(page)) {
      out.push(...(await visibleTexts(s, `${FORM} .field-error, ${FORM} [id$="-error"]`)));
      const invalid = await s
        .locator(`${FORM} [aria-invalid="true"]`)
        .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).name || e.getAttribute('id') || ''))
        .catch(() => [] as string[]);
      out.push(...[...new Set(invalid)].filter(Boolean).map((n) => `Invalid or missing field: ${n}`));
    }
    return [...new Set(out.filter(Boolean))];
  }
}

/** Parse the server-rendered Lever apply form into ApplyFields. Pure (testable from HTML). */
export function parseLeverForm(html: string): ApplyField[] {
  const $ = cheerio.load(html);
  const form = $('form#application-form').first();
  if (!form.length) return [];
  const fields: ApplyField[] = [];
  const seen = new Set<string>();
  const clean = (s: string) => s.replace(/[✱*]/g, '').replace(/\s+/g, ' ').trim();

  // 1. Custom question cards (authoritative schema from baseTemplate JSON)
  form.find('input[type="hidden"][name$="[baseTemplate]"]').each((_, el) => {
    const name = $(el).attr('name') ?? '';
    const m = name.match(/^cards\[([^\]]+)\]\[baseTemplate\]$/);
    if (!m) return;
    let tpl: { text?: string; fields?: CardField[] };
    try {
      tpl = JSON.parse($(el).attr('value') ?? '{}');
    } catch {
      return;
    }
    (tpl.fields ?? []).forEach((cf, i) => {
      const key = `cards[${m[1]}][field${i}]`;
      if (seen.has(key)) return;
      seen.add(key);
      const type: ApplyField['fieldType'] =
        cf.type === 'textarea'
          ? 'textarea'
          : cf.type === 'dropdown'
            ? 'select'
            : cf.type === 'multiple-choice'
              ? 'radio'
              : cf.type === 'multiple-select'
                ? 'multiselect'
                : cf.type === 'date'
                  ? 'date'
                  : 'text';
      let options = (cf.options ?? []).map((o) => ({ label: o.text, value: o.text }));
      if (type === 'select' && options.length === 0) {
        options = form
          .find(`select[name="${key}"] option`)
          .map((_, o) => ({ label: $(o).text().trim(), value: $(o).attr('value') ?? '' }))
          .get()
          .filter((o) => o.value !== '');
      }
      fields.push({
        key,
        label: clean(cf.text),
        fieldType: type,
        required: !!cf.required,
        ...(options.length ? { options } : {}),
        selector: attr('name', key),
        meta: { card: tpl.text, leverType: cf.type },
      });
    });
  });

  // 2. Standard fields + leftovers: every named, visible control in .application-question outside cards
  form.find('li.application-question').each((_, li) => {
    const $li = $(li);
    if ($li.find('input[name^="cards["], select[name^="cards["], textarea[name^="cards["]').length) return;
    const labelEl = $li.find('.application-label').first();
    const required = labelEl.find('.required').length > 0 || $li.find('[required]').length > 0;
    const label = clean(labelEl.text());
    $li.find('input, select, textarea').each((__, c) => {
      const $c = $(c);
      const name = $c.attr('name');
      const type = ($c.attr('type') ?? '').toLowerCase();
      if (!name || type === 'hidden' || seen.has(name)) return;
      seen.add(name);
      const tag = String($c.prop('tagName')).toLowerCase();
      let fieldType: ApplyField['fieldType'] = 'text';
      if (type === 'file') fieldType = 'file';
      else if (tag === 'textarea') fieldType = 'textarea';
      else if (tag === 'select') fieldType = 'select';
      else if (type === 'checkbox') fieldType = 'checkbox';
      else if (type === 'radio') fieldType = 'radio';
      else if (type === 'email' || name === 'email') fieldType = 'email';
      else if (name === 'phone') fieldType = 'tel';
      else if (type === 'url') fieldType = 'url';
      const urlLabel = name.match(/^urls\[(.+)\]$/)?.[1];
      const options =
        tag === 'select'
          ? $c
              .find('option')
              .map((___, o) => ({ label: $(o).text().trim(), value: $(o).attr('value') ?? '' }))
              .get()
              .filter((o) => o.value !== '')
          : undefined;
      fields.push({
        key: name,
        label: urlLabel ?? (label || name),
        fieldType,
        required: required || $c.attr('required') !== undefined,
        ...(options?.length ? { options } : {}),
        selector: attr('name', name),
      });
    });
  });
  return fields;
}
