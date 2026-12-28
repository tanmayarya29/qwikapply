import type { DomSnapshot } from '../shared/types';
import { extractLabel, hasValue, queryControls } from './dom';
import { findModal } from './easy-apply';
import { humanCheckOpen, isShown } from './page';

const norm = (s: string | null | undefined, max = 200) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const shownText = (root: ParentNode, sel: string, maxItems: number, maxLen: number): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(sel))) {
    if (!isShown(el)) continue;
    const raw = el.tagName.toLowerCase() === 'input' ? (el as HTMLInputElement).value : el.textContent;
    const t = norm(el.getAttribute('aria-label') || raw, maxLen);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= maxItems) break;
  }
  return out;
};

/** Strips query/hash so tokens or session IDs are never sent to the analyzer. */
export const safeSnapshotUrl = (href: string): string => {
  try {
    const u = new URL(href);
    return `${u.origin}${u.pathname}`;
  } catch {
    return href.split(/[?#]/)[0];
  }
};

const fieldType = (el: HTMLElement): string => {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return 'textarea';
  if (tag === 'select') return 'select';
  if (tag === 'input') return ((el as HTMLInputElement).type || 'text').toLowerCase().slice(0, 40);
  return (el.getAttribute('role') || tag).slice(0, 40);
};

const SENSITIVE_FIELD_RE = /^(?:cc-|one-time-code|current-password|new-password)/i;

/**
 * Builds a compact, password-free DOM snapshot suitable for POST /api/v1/extension/analyze.
 * Never includes field values, cookies, or password/sensitive inputs.
 */
export function buildPageSnapshot(doc: Document, href: string): DomSnapshot {
  const modal = findModal(doc);
  const scope: Document | HTMLElement = modal ?? doc;
  const controls = queryControls(scope).filter((el) => isShown(el) && !(el as HTMLInputElement).disabled);
  const hasPasswordInput =
    controls.some((el) => (el as HTMLInputElement).type?.toLowerCase() === 'password') ||
    Array.from(scope.querySelectorAll<HTMLInputElement>('input[type="password"]')).some(isShown);
  const fields = controls
    .filter((el) => {
      const type = fieldType(el);
      if (type === 'password' || type === 'hidden') return false;
      const ac = (el.getAttribute('autocomplete') ?? '').trim();
      return !SENSITIVE_FIELD_RE.test(ac);
    })
    .slice(0, 120)
    .map((el) => {
      const inp = el as HTMLInputElement;
      const type = fieldType(el);
      return {
        label: norm(extractLabel(el) || inp.name || inp.id, 200),
        fieldType: type,
        required: inp.required || el.getAttribute('aria-required') === 'true',
        hasValue: type === 'radio' || type === 'checkbox' ? inp.checked : hasValue(el),
      };
    });
  const jobCardCount = Math.min(500, doc.querySelectorAll('[data-job-id], .job-card-container, .srp-jobtuple, .employer-row').length);

  return {
    url: safeSnapshotUrl(href),
    title: norm(doc.title, 200),
    headings: shownText(scope, 'h1, h2, h3, [role="heading"]', 20, 200),
    buttons: shownText(scope, 'button, a[role="button"], input[type="submit"], [role="button"]', 40, 120),
    alerts: shownText(doc, '[role="alert"], [role="status"], .toast, .alert, .notification', 20, 250),
    fields,
    hasPasswordInput,
    hasModal: !!modal,
    hasCaptchaFrame: humanCheckOpen(doc),
    jobCardCount,
  };
}
