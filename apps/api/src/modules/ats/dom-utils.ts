import * as path from 'path';
import type { Frame, Locator, Page } from 'patchright';
import { detectCaptchaChallenge } from '../automation/page-checks';
import type { AdapterOptions, ApplyField, ConfirmResult, FilledValue, FillReport } from './ats.types';

/** Both Page and Frame expose locator()/evaluate(); forms may live in either. */
export type Scope = Page | Frame;

export const DEFAULT_HUMAN_DELAY = { minMs: 60, maxMs: 180 };
export const DEFAULT_STEP_TIMEOUT = 8000;
export const DEFAULT_CONFIRM_TIMEOUT = 15_000;

export class Pacer {
  private readonly range: { minMs: number; maxMs: number } | false;
  readonly stepTimeout: number;
  readonly confirmTimeout: number;
  constructor(opts: AdapterOptions = {}) {
    this.range = opts.humanDelay === undefined ? DEFAULT_HUMAN_DELAY : opts.humanDelay;
    this.stepTimeout = opts.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT;
    this.confirmTimeout = opts.confirmTimeoutMs ?? DEFAULT_CONFIRM_TIMEOUT;
  }
  /** Per-key typing delay for pressSequentially (0 when disabled). */
  get typeDelay(): number {
    return this.range ? 25 : 0;
  }
  async pause(): Promise<void> {
    if (!this.range) return;
    const ms = this.range.minMs + Math.random() * (this.range.maxMs - this.range.minMs);
    await new Promise((r) => setTimeout(r, ms));
  }
}

export function norm(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[*✱]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Index of the best match for `desired` among `candidates` (exact > prefix > contains), or -1. */
export function bestMatch(candidates: string[], desired: string): number {
  const d = norm(desired);
  if (!d) return -1;
  const n = candidates.map(norm);
  let i = n.findIndex((c) => c === d);
  if (i >= 0) return i;
  i = n.findIndex((c) => c.startsWith(d) || (c.length >= 3 && d.startsWith(c)));
  if (i >= 0) return i;
  i = n.findIndex((c) => c.includes(d));
  if (i >= 0) return i;
  return n.findIndex((c) => c.length >= 3 && d.includes(c));
}

export function truthy(v: string): boolean {
  return /^(true|yes|y|on|1|checked|agree|i agree)$/i.test(v.trim());
}

/** CSS attribute selector for an arbitrary id/name (avoids CSS-escaping digit-leading ids). */
export function attr(name: string, value: string, tag = ''): string {
  return `${tag}[${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

/**
 * Find the Page/Frame that contains `selector` (main frame first, then child frames).
 * Polls until timeout so late-loading embeds are found.
 */
export async function findScope(page: Page, selector: string, timeoutMs: number): Promise<Scope | null> {
  const deadline = Date.now() + timeoutMs;
  do {
    const scopes: Scope[] = [page, ...page.frames().filter((f) => f !== page.mainFrame())];
    for (const s of scopes) {
      try {
        if ((await s.locator(selector).count()) > 0) return s;
      } catch {
        // detached frame; ignore
      }
    }
    await new Promise((r) => setTimeout(r, 200));
  } while (Date.now() < deadline);
  return null;
}

export function optionLabel(field: ApplyField | undefined, v: string): string {
  const opts = field?.options;
  if (!opts) return v;
  const byValue = opts.find((o) => o.value === v);
  if (byValue) return byValue.label;
  const i = bestMatch(
    opts.map((o) => o.label),
    v,
  );
  return i >= 0 ? opts[i].label : v;
}

export async function fillText(loc: Locator, value: string, pacer: Pacer): Promise<void> {
  await loc.first().waitFor({ state: 'attached', timeout: pacer.stepTimeout });
  const current = await loc.first().inputValue().catch(() => null);
  if (current === value) return; // idempotent
  await loc.first().fill(value, { timeout: pacer.stepTimeout });
  await pacer.pause();
}

export async function setFile(loc: Locator, filePath: string, pacer: Pacer): Promise<void> {
  await loc.first().waitFor({ state: 'attached', timeout: pacer.stepTimeout });
  const base = path.basename(filePath);
  const existing = await loc
    .first()
    .evaluate((el) => Array.from((el as HTMLInputElement).files ?? []).map((f) => f.name))
    .catch(() => [] as string[]);
  if (existing.length === 1 && existing[0] === base) return; // idempotent
  await loc.first().setInputFiles(filePath, { timeout: pacer.stepTimeout });
  await pacer.pause();
}

/**
 * Pick an option from a custom (React) combobox: click, type to filter, click the option whose visible
 * text best matches. `options` locates the currently rendered option elements.
 */
export async function pickFromCombobox(
  input: Locator,
  options: Locator,
  desired: string,
  pacer: Pacer,
  opts: { allowFirst?: boolean } = {},
): Promise<string> {
  await input.waitFor({ state: 'attached', timeout: pacer.stepTimeout });
  await input.click({ timeout: pacer.stepTimeout });
  const query = desired.slice(0, 40);
  // react-select filters on typed text; if the list is short/unfiltered we still match on text.
  await input.pressSequentially(query, { delay: pacer.typeDelay });
  let texts: string[] = [];
  try {
    await options.first().waitFor({ state: 'visible', timeout: Math.min(pacer.stepTimeout, 4000) });
    texts = (await options.allTextContents()).map((t) => t.trim());
  } catch {
    // nothing rendered
  }
  let idx = bestMatch(texts, desired);
  if (idx < 0 && opts.allowFirst && texts.length > 0) idx = 0;
  if (idx < 0) {
    // Clear what we typed first: clearing opens the list again, and an open list covers the fields below it.
    await input.fill('').catch(() => undefined);
    await input.press('Escape').catch(() => undefined);
    await input.blur().catch(() => undefined);
    throw new Error(`No option matching "${desired}" (saw ${texts.length ? texts.slice(0, 8).join(' | ') : 'none'})`);
  }
  await options.nth(idx).click({ timeout: pacer.stepTimeout });
  await pacer.pause();
  return texts[idx];
}

export interface FieldHandlers {
  /** Handle one value for one field; throw to record a failure. */
  (field: ApplyField, value: FilledValue['value']): Promise<void>;
}

/** Shared fill loop: runs files first (some ATSs re-parse the form after a resume upload), records per-field results. */
export async function runFill(
  plan: { fields: ApplyField[] },
  values: FilledValue[],
  handler: FieldHandlers,
): Promise<FillReport> {
  const report: FillReport = { filled: [], failed: [] };
  const byKey = new Map(plan.fields.map((f) => [f.key, f]));
  const isFile = (v: FilledValue) => typeof v.value === 'object' && !Array.isArray(v.value);
  const ordered = [...values.filter(isFile), ...values.filter((v) => !isFile(v))];
  for (const v of ordered) {
    const field = byKey.get(v.key);
    if (!field) {
      report.failed.push({ key: v.key, error: 'Unknown field key (not in plan)' });
      continue;
    }
    try {
      await handler(field, v.value);
      report.filled.push(v.key);
    } catch (e) {
      report.failed.push({ key: v.key, error: e instanceof Error ? e.message.split('\n')[0] : String(e) });
    }
  }
  return report;
}

export function asString(v: FilledValue['value']): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.join(', ');
  return v.filePath;
}

export function asList(v: FilledValue['value']): string[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return [v];
  throw new Error('Expected string or string[] value');
}

export function asFilePath(v: FilledValue['value']): string {
  if (typeof v === 'object' && !Array.isArray(v) && v.filePath) return v.filePath;
  throw new Error('Expected { filePath } value');
}

/** Visible text of elements matching selector (trimmed, non-empty, de-duplicated). */
export async function visibleTexts(scope: Scope, selector: string): Promise<string[]> {
  const out = await scope
    .locator(selector)
    .evaluateAll((els) =>
      els
        .filter((el) => {
          const r = (el as HTMLElement).getBoundingClientRect();
          const cs = getComputedStyle(el as HTMLElement);
          return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden';
        })
        .map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()),
    )
    .catch(() => [] as string[]);
  return [...new Set(out.filter(Boolean))];
}

export async function bodyText(scope: Scope): Promise<string> {
  return (await scope.locator('body').innerText({ timeout: 3000 }).catch(() => '')).replace(/\s+/g, ' ');
}

/** All scopes (page + frames) for confirmation scanning. */
export function allScopes(page: Page): Scope[] {
  return [page, ...page.frames().filter((f) => f !== page.mainFrame())];
}

export interface ConfirmProbe {
  /** True once a success signal (confirmation URL / thank-you copy) is visible. */
  success(page: Page): Promise<boolean>;
  /** Optional early exit (e.g. a security-code prompt): returned as-is as soon as seen. */
  early?(page: Page): Promise<ConfirmResult | null>;
  /** FIELD-LEVEL validation messages only (aria-invalid inputs, per-field error elements). Never generic alerts/toasts. */
  fieldErrors(page: Page): Promise<string[]>;
  /** The application form with an ENABLED submit control is still present. */
  formReady(page: Page): Promise<boolean>;
}

/**
 * Shared confirm() loop. Polls until the pacer's confirm deadline; returns 'submitted' as soon as a success
 * signal appears. 'error' is returned ONLY at the deadline, with no success signal, when field-level validation
 * errors are present AND the form with an enabled submit control is still there. Everything else is 'unknown'
 * (the caller then treats the click as possibly submitted and never retries).
 */
export async function pollConfirm(page: Page, pacer: Pacer, probe: ConfirmProbe): Promise<ConfirmResult> {
  const deadline = Date.now() + pacer.confirmTimeout;
  const poll = Math.max(10, Math.min(400, Math.floor(pacer.confirmTimeout / 4)));
  for (;;) {
    if (await probe.success(page).catch(() => false)) return { status: 'submitted' };
    const early = await probe.early?.(page).catch(() => null);
    if (early) return early;
    // It closes unanswered within two minutes, and nothing else will happen until it is answered.
    if (await detectCaptchaChallenge(page)) return { status: 'unknown' };
    if (Date.now() >= deadline) break;
    await new Promise((r) => setTimeout(r, poll));
  }
  const errors = await probe.fieldErrors(page).catch(() => [] as string[]);
  if (errors.length > 0 && (await probe.formReady(page).catch(() => false))) {
    return { status: 'error', messages: errors };
  }
  const seen = await pageNotices(page);
  return seen.length ? { status: 'unknown', messages: seen } : { status: 'unknown' };
}

/** What the page itself was saying (banners, toasts), kept only to explain an unconfirmed submit; it never decides the result. */
async function pageNotices(page: Page): Promise<string[]> {
  const out: string[] = [];
  for (const s of allScopes(page)) {
    const texts = await s.locator('[role="alert"]:visible, [role="status"]:visible, [aria-live]:visible, [class*="toast" i]:visible').allInnerTexts().catch(() => [] as string[]);
    for (const t of texts) {
      const text = t.replace(/\s+/g, ' ').trim().slice(0, 160);
      if (text && !out.includes(text)) out.push(text);
    }
  }
  return out.slice(0, 5);
}

/** True when any scope holds `formSelector` containing a visible, enabled submit control. */
export async function formWithEnabledSubmit(page: Page, formSelector: string, submitSelector: string): Promise<boolean> {
  for (const s of allScopes(page)) {
    try {
      if ((await s.locator(formSelector).count()) === 0) continue;
      const btn = s.locator(submitSelector).first();
      if ((await btn.isVisible()) && (await btn.isEnabled())) return true;
    } catch {
      // detached frame
    }
  }
  return false;
}
