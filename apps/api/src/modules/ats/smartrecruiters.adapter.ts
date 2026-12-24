/**
 * SmartRecruiters adapter. Recon findings (2026-11-18, live public endpoints, read-only; sample boards: smartrecruiters, BoschGroup):
 *  - List: GET api.smartrecruiters.com/v1/companies/{company}/postings?limit=100&offset=N -> { offset, limit, totalFound,
 *          content:[{ id (numeric string), uuid, name, refNumber, company{identifier,name}, releasedDate (ISO),
 *          location{city,region,country,remote,hybrid,fullLocation}, department{label}, function{label}, typeOfEmployment{label},
 *          ref }] }. limit is capped at 100. Unknown companies answer 200 with totalFound 0. No descriptions in the list.
 *  - Detail: GET .../postings/{id} adds postingUrl, applyUrl, jobAd.sections{companyDescription,jobDescription,qualifications,
 *          additionalInformation}{title,text(HTML)}. Public. Used here to fetch descriptions (bounded, see MAX_*).
 *  - Posting URL: https://jobs.smartrecruiters.com/{company}/{id}[-slug] (the id-only form resolves, so it is the stable DB key).
 *  - NO public question schema: /postings/{id}/configuration answers 401 "Authentication data missing" (needs the company's
 *    token). plan() therefore returns only a baseline and discoverFields(page, plan) must read the live form.
 *
 * SERVER-SIDE APPLY IS NOT EXPECTED TO WORK. The application form lives at
 * https://jobs.smartrecruiters.com/oneclick-ui/company/{company}/publication/{uuid} and is fronted by DataDome
 * (captcha-delivery.com): both curl and a real headless Chromium got an interstitial challenge instead of the form (2026-11-18),
 * so the real form DOM could NOT be inspected. The fill/submit/confirm below are written against a local fixture that models a
 * generic accessible application form (label/aria-driven, keyed by name/id); they are UNVERIFIED against the real form. We do
 * not try to evade DataDome. Route SmartRecruiters applications to the browser extension / Inbox (see the orchestrator notes in
 * the change report: add 'smartrecruiters' to the extension platforms and treat captcha-delivery.com as a captcha challenge).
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
import { assertSafeToken, atsFetchJson } from './ats-http';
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

const API = 'https://api.smartrecruiters.com/v1/companies';
const PAGE_SIZE = 100;
/** Bounds per sync of one company: a 5,000-posting employer must not cost thousands of requests every 3 hours. */
const MAX_POSTINGS = 300;
const DETAIL_CONCURRENCY = 5;
const FORM = 'form';

interface SrPosting {
  id: string;
  name: string;
  releasedDate?: string;
  company?: { identifier?: string };
  location?: { city?: string; region?: string; country?: string; remote?: boolean; fullLocation?: string };
  department?: { label?: string };
  function?: { label?: string };
}

interface SrDetail extends SrPosting {
  postingUrl?: string;
  applyUrl?: string;
  jobAd?: { sections?: Record<string, { title?: string; text?: string } | undefined> };
}

const SECTION_ORDER = ['companyDescription', 'jobDescription', 'qualifications', 'additionalInformation'];

export class SmartRecruitersAdapter implements AtsAdapter {
  readonly id = 'smartrecruiters' as const;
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
    const nameOk = (s?: string) => (s && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s) ? s : null);
    // "744000158320111-senior-engineer" -> 744000158320111
    const idOf = (s?: string) => /^(\d{6,})(?:-.*)?$/.exec(s ?? '')?.[1];
    if (host === 'jobs.smartrecruiters.com' || host === 'careers.smartrecruiters.com') {
      // The apply app (oneclick-ui) is keyed by publication UUID, not posting id: board only.
      if (segs[0] === 'oneclick-ui') return nameOk(segs[2]) && segs[1] === 'company' ? { boardToken: segs[2] } : null;
      const company = nameOk(segs[0]);
      if (!company || company.toLowerCase() === 'api') return null;
      const id = idOf(segs[1]);
      return id ? { boardToken: company, jobId: id } : { boardToken: company };
    }
    if (host === 'api.smartrecruiters.com' && segs[0] === 'v1' && segs[1] === 'companies') {
      const company = nameOk(segs[2]);
      if (!company) return null;
      const id = segs[3] === 'postings' ? idOf(segs[4]) : undefined;
      return id ? { boardToken: company, jobId: id } : { boardToken: company };
    }
    return null;
  }

  async listJobs(boardToken: string, signal?: AbortSignal): Promise<DiscoveredJob[]> {
    const company = assertSafeToken(boardToken, 'SmartRecruiters company');
    const postings: SrPosting[] = [];
    for (let offset = 0; offset < MAX_POSTINGS; offset += PAGE_SIZE) {
      const page = await atsFetchJson<{ totalFound?: number; content?: SrPosting[] }>(
        `${API}/${company}/postings?limit=${PAGE_SIZE}&offset=${offset}`,
        { signal },
      );
      const rows = page.content ?? [];
      postings.push(...rows);
      if (rows.length < PAGE_SIZE || postings.length >= (page.totalFound ?? 0)) break;
    }
    const jobs = postings.slice(0, MAX_POSTINGS).map((p): DiscoveredJob => {
      const released = p.releasedDate ? new Date(p.releasedDate) : undefined;
      return {
        ats: 'smartrecruiters',
        boardToken: company,
        externalId: p.id,
        title: p.name,
        url: `https://jobs.smartrecruiters.com/${company}/${p.id}`,
        location: p.location?.fullLocation || [p.location?.city, p.location?.region, p.location?.country].filter(Boolean).join(', ') || undefined,
        department: p.department?.label ?? p.function?.label,
        postedAt: released && !Number.isNaN(released.getTime()) ? released : undefined,
        remote: p.location?.remote,
      };
    });
    // Descriptions are only on the detail endpoint. Best effort: a failed detail leaves the job without one.
    for (let i = 0; i < jobs.length; i += DETAIL_CONCURRENCY) {
      await Promise.all(
        jobs.slice(i, i + DETAIL_CONCURRENCY).map(async (j) => {
          try {
            const d = await atsFetchJson<SrDetail>(`${API}/${company}/postings/${j.externalId}`, { signal });
            const sections = d.jobAd?.sections ?? {};
            const html = SECTION_ORDER.map((k) => sections[k])
              .filter((s): s is { title?: string; text?: string } => !!s?.text)
              .map((s) => `<h3>${s.title ?? ''}</h3>${s.text}`)
              .join('\n');
            if (html) j.descriptionHtml = html;
          } catch (e) {
            if (signal?.aborted) throw e;
          }
        }),
      );
    }
    return jobs;
  }

  /** Baseline plan; the real question list only exists in the live form (call discoverFields on the loaded apply page). */
  async plan(ref: AtsJobRef, signal?: AbortSignal): Promise<ApplyPlan> {
    const company = assertSafeToken(ref.boardToken, 'SmartRecruiters company');
    const id = assertSafeToken(ref.jobId, 'SmartRecruiters posting id');
    let applyUrl = `https://jobs.smartrecruiters.com/${company}/${id}`;
    try {
      const d = await atsFetchJson<SrDetail>(`${API}/${company}/postings/${id}`, { signal });
      if (d.applyUrl) applyUrl = d.applyUrl;
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    return {
      ref: { ats: 'smartrecruiters', boardToken: company, jobId: id },
      applyUrl,
      fields: [
        { key: 'firstName', label: 'First name', fieldType: 'text', required: true },
        { key: 'lastName', label: 'Last name', fieldType: 'text', required: true },
        { key: 'email', label: 'Email', fieldType: 'email', required: true },
        { key: 'resume', label: 'Resume', fieldType: 'file', required: true },
      ],
    };
  }

  /** Read the rendered application form (page must be at the apply form). Keys are the control's name, else id. */
  async discoverFields(page: Page, plan: ApplyPlan): Promise<ApplyPlan> {
    const scope = await findScope(page, `${FORM} input, ${FORM} textarea, ${FORM} select`, this.pacer.stepTimeout * 2);
    if (!scope) return plan;
    const raw = await scope.evaluate(() => {
      const q = (window as any).__qaDeep;
      const all = (root: ParentNode, sel: string): Element[] => (q ? q.all(root, sel) : Array.from(root.querySelectorAll(sel)));
      const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
      const labelOf = (el: Element): string => {
        const root = el.getRootNode() as Document | ShadowRoot;
        const id = el.getAttribute('id');
        const byFor = id ? root.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`) : null;
        if (byFor) return clean(byFor.textContent);
        const aria = el.getAttribute('aria-label');
        if (aria) return clean(aria);
        const lb = el.getAttribute('aria-labelledby');
        if (lb) {
          const t = lb.split(/\s+/).map((i) => root.getElementById?.(i)?.textContent ?? '').join(' ');
          if (clean(t)) return clean(t);
        }
        const wrap = el.closest('label');
        if (wrap) return clean(wrap.textContent);
        return clean(el.getAttribute('placeholder') ?? el.getAttribute('name'));
      };
      const groupLabel = (el: Element): string => {
        const fs = el.closest('fieldset');
        const legend = fs?.querySelector('legend');
        return legend ? clean(legend.textContent) : '';
      };
      const controls = all(document, 'form input, form textarea, form select').filter((el) => {
        const t = (el.getAttribute('type') ?? '').toLowerCase();
        return !['hidden', 'submit', 'button', 'reset', 'image'].includes(t);
      }) as HTMLInputElement[];
      const groups = new Map<string, HTMLInputElement[]>();
      for (const el of controls) {
        const key = el.getAttribute('name') || el.getAttribute('id') || '';
        if (!key) continue;
        const g = groups.get(key) ?? [];
        g.push(el);
        groups.set(key, g);
      }
      return Array.from(groups.entries()).map(([key, els]) => {
        const first = els[0];
        const type = (first.getAttribute('type') ?? '').toLowerCase();
        const tag = first.tagName.toLowerCase();
        const required = els.some((e) => e.required || e.getAttribute('aria-required') === 'true') || /\*/.test(groupLabel(first));
        return {
          key,
          type,
          tag,
          required,
          label: type === 'radio' || (type === 'checkbox' && els.length > 1) ? groupLabel(first) || labelOf(first) : labelOf(first),
          options:
            tag === 'select'
              ? Array.from((first as unknown as HTMLSelectElement).options).map((o) => clean(o.text)).filter(Boolean)
              : type === 'radio' || (type === 'checkbox' && els.length > 1)
                ? els.map((e) => labelOf(e))
                : [],
        };
      });
    }, undefined, false); // main world: window.__qaDeep is installed there by the context init script
    const fields: ApplyField[] = raw.map((r) => {
      const base = { key: r.key, label: r.label || r.key, required: r.required, selector: attr('name', r.key) };
      const opts = r.options.map((l) => ({ label: l, value: l }));
      if (r.type === 'file') return { ...base, fieldType: 'file' };
      if (r.type === 'radio') return { ...base, fieldType: 'radio', options: opts };
      if (r.type === 'checkbox') return opts.length ? { ...base, fieldType: 'multiselect', options: opts } : { ...base, fieldType: 'checkbox' };
      if (r.tag === 'select') return { ...base, fieldType: 'select', options: opts.filter((o) => !/^(select|choose|please)/i.test(o.label)) };
      if (r.tag === 'textarea') return { ...base, fieldType: 'textarea' };
      const ft = ({ email: 'email', tel: 'tel', url: 'url', number: 'number', date: 'date' } as Record<string, ApplyField['fieldType']>)[r.type];
      return { ...base, fieldType: ft ?? 'text' };
    });
    return fields.length ? { ...plan, fields } : plan;
  }

  private control(scope: Scope, key: string): Locator {
    return scope.locator(`${FORM} ${attr('name', key)}, ${FORM} ${attr('id', key)}`);
  }

  async fill(page: Page, plan: ApplyPlan, values: FilledValue[]): Promise<FillReport> {
    const scope = await findScope(page, `${FORM} input, ${FORM} textarea, ${FORM} select`, this.pacer.stepTimeout * 2);
    if (!scope) {
      return { filled: [], failed: values.map((v) => ({ key: v.key, error: 'SmartRecruiters application form not found on page' })) };
    }
    return runFill(plan, values, async (field, value) => {
      const ctl = this.control(scope, field.key);
      await ctl.first().waitFor({ state: 'attached', timeout: this.pacer.stepTimeout });
      switch (field.fieldType) {
        case 'file':
          return setFile(ctl.first(), asFilePath(value), this.pacer);
        case 'select':
          return this.fillSelect(ctl.first(), field, asString(value));
        case 'radio':
          return this.fillChoice(ctl, asList(value).slice(0, 1), field);
        case 'multiselect':
          return this.fillChoice(ctl, asList(value), field);
        case 'checkbox': {
          const box = ctl.first();
          const want = truthy(asString(value));
          if ((await box.isChecked()) === want) return;
          await this.clickControl(box);
          return;
        }
        default:
          return fillText(ctl, asString(value), this.pacer);
      }
    });
  }

  private async fillSelect(sel: Locator, field: ApplyField, raw: string): Promise<void> {
    const wanted = optionLabel(field, raw);
    const labels = await sel.locator('option').allTextContents();
    const i = bestMatch(labels, wanted);
    if (i < 0) throw new Error(`No option matching "${wanted}"`);
    await sel.selectOption({ index: i });
    await this.pacer.pause();
  }

  /** Radio / checkbox group sharing one name. Clicks the associated label (inputs are usually visually hidden). */
  private async fillChoice(ctl: Locator, wanted: string[], field: ApplyField): Promise<void> {
    const n = await ctl.count();
    if (n === 0) throw new Error('No inputs found');
    const labels: string[] = [];
    for (let i = 0; i < n; i++) {
      labels.push(await ctl.nth(i).evaluate((el) => {
        const root = el.getRootNode() as Document | ShadowRoot;
        const id = el.getAttribute('id');
        const f = id ? root.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`) : null;
        return (f ?? el.closest('label'))?.textContent?.trim() ?? '';
      }));
    }
    for (const w of wanted) {
      const target = optionLabel(field, w);
      const i = bestMatch(labels, target);
      if (i < 0) throw new Error(`No option matching "${target}"`);
      if (await ctl.nth(i).isChecked()) continue; // idempotent
      await this.clickControl(ctl.nth(i));
    }
  }

  private async clickControl(box: Locator): Promise<void> {
    await box.evaluate((el) => {
      const root = el.getRootNode() as Document | ShadowRoot;
      const id = el.getAttribute('id');
      const lab = (id ? root.querySelector(`label[for="${id.replace(/"/g, '\\"')}"]`) : null) ?? el.closest('label');
      ((lab as HTMLElement | null) ?? (el as HTMLElement)).click();
    });
    await this.pacer.pause();
  }

  async submit(page: Page): Promise<void> {
    const scope = (await findScope(page, FORM, this.pacer.stepTimeout)) ?? page;
    // 'apply' is deliberately NOT a submit verb: "Apply" buttons open the form.
    const btn = scope.locator(`${FORM} button[type="submit"]`).filter({ hasText: /submit|send application/i }).first();
    await btn.waitFor({ state: 'visible', timeout: this.pacer.stepTimeout });
    await btn.scrollIntoViewIfNeeded().catch(() => undefined);
    await this.pacer.pause();
    await btn.click({ timeout: this.pacer.stepTimeout });
  }

  async confirm(page: Page): Promise<ConfirmResult> {
    return pollConfirm(page, this.pacer, {
      success: async (p) => {
        for (const s of allScopes(p)) {
          const text = await bodyText(s);
          if (/thank you for (applying|your application|submitting)|thanks for applying|application (has been |was )?(successfully )?(submitted|received|sent)/i.test(text)) return true;
        }
        return false;
      },
      fieldErrors: (p) => this.collectErrors(p),
      formReady: (p) => formWithEnabledSubmit(p, FORM, 'button[type="submit"]'),
    });
  }

  private async collectErrors(page: Page): Promise<string[]> {
    const out: string[] = [];
    for (const s of allScopes(page)) {
      out.push(...(await visibleTexts(s, `${FORM} [role="alert"], ${FORM} [class*="error" i][id], ${FORM} [data-test*="error" i]`)));
      const invalid = await s
        .locator(`${FORM} [aria-invalid="true"]`)
        .evaluateAll((els) => els.map((e) => e.getAttribute('name') || e.getAttribute('id') || ''))
        .catch(() => [] as string[]);
      out.push(...invalid.filter(Boolean).map((n) => `Invalid field: ${norm(n) ? n : ''}`));
    }
    return [...new Set(out.filter((m) => m && m !== 'Invalid field: '))];
  }
}
