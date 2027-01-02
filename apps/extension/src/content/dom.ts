/**
 * Pure-ish DOM helpers: field discovery, label extraction, value setting. No chrome.* usage, so they
 * can be unit-tested with jsdom. NOTHING in this file ever clicks a button: only checkbox/radio inputs
 * are clicked (to toggle them the way a user would).
 */
import { wait } from '../shared/wait';
import type { FieldDescriptor, FieldType } from '../shared/types';

export type Root = Document | ShadowRoot | Element;

export interface FieldTarget {
  descriptor: FieldDescriptor;
  /** One element, or every radio of a group. */
  elements: HTMLElement[];
}

const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'password', 'range', 'color']);
const clean = (s: string | null | undefined) =>
  (s ?? '').replace(/\s+/g, ' ').replace(/\s*\*+\s*$/, '').replace(/\s*\((required|optional)\)\s*$/i, '').trim();

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);

// ------------------------------------------------------------------ traversal

/** All form controls under `root`, crossing open shadow roots and same-origin iframes. */
export function queryControls(root: Root, out: HTMLElement[] = [], depth = 0): HTMLElement[] {
  if (depth > 6) return out;
  const scope = root as ParentNode;
  scope.querySelectorAll('input, textarea, select').forEach((el) => out.push(el as HTMLElement));
  scope.querySelectorAll('*').forEach((el) => {
    const sr = (el as Element).shadowRoot;
    if (sr) queryControls(sr, out, depth + 1);
    if (el.tagName === 'IFRAME') {
      try {
        const doc = (el as HTMLIFrameElement).contentDocument; // null/throws when cross-origin
        if (doc) queryControls(doc, out, depth + 1);
      } catch {
        /* cross-origin: skip */
      }
    }
  });
  return out;
}

function hiddenByStyle(el: Element): boolean {
  let node: Element | null = el;
  while (node) {
    if ((node as HTMLElement).hidden) return true;
    const view: Window | null | undefined = node.ownerDocument?.defaultView;
    const cs: CSSStyleDeclaration | undefined = view?.getComputedStyle(node);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return true;
    const parent: Element | null = node.parentElement;
    node = parent ?? ((node.getRootNode() as ShadowRoot).host ?? null);
  }
  return false;
}

export function isFillable(el: HTMLElement): boolean {
  const tag = el.tagName;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    if (SKIP_INPUT_TYPES.has(type)) return false;
  }
  if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly) return false;
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  if (ac.startsWith('cc-') || ac === 'one-time-code' || ac.startsWith('new-password') || ac.startsWith('current-password')) return false;
  // File inputs are routinely visually hidden behind a styled button; only honour the hidden attribute.
  if (tag === 'INPUT' && (el as HTMLInputElement).type === 'file') return !el.hidden;
  return !hiddenByStyle(el);
}

// ------------------------------------------------------------------ labels

function textOfIds(el: Element, ids: string): string {
  const root = el.getRootNode() as Document | ShadowRoot;
  return ids
    .split(/\s+/)
    .map((id) => clean(root.getElementById?.(id)?.textContent))
    .filter(Boolean)
    .join(' ');
}

/** Text of a label-ish element without its embedded controls (so a <select>'s options do not leak in). */
function textWithoutControls(node: Element): string {
  const c = node.cloneNode(true) as Element;
  c.querySelectorAll('input, select, textarea, button, script, style').forEach((x) => x.remove());
  return clean(c.textContent);
}

function ownLabels(el: HTMLElement): string {
  const labels = (el as HTMLInputElement).labels;
  if (labels && labels.length) {
    const t = Array.from(labels).map(textWithoutControls).filter(Boolean).join(' ');
    if (t) return t;
  }
  const wrap = el.closest('label');
  return wrap ? textWithoutControls(wrap) : '';
}

/** Closest preceding text near the control (label-like sibling/ancestor-sibling), for unlabeled fields. */
function nearestText(el: HTMLElement): string {
  let node: Element | null = el;
  for (let hops = 0; hops < 3 && node; hops++) {
    // Only the IMMEDIATE previous sibling: anything further back is likely another field's label.
    // An empty one (a live region waiting for a message) says nothing, so it does not count.
    let sib: Element | null = node.previousElementSibling;
    while (sib && !clean(sib.textContent) && !sib.matches('input, select, textarea') && !sib.querySelector('input, select, textarea')) sib = sib.previousElementSibling;
    if (sib && !sib.matches('label[for], input, select, textarea') && !sib.querySelector('input, select, textarea')) {
      const t = textWithoutControls(sib);
      if (t && t.length <= 200) return t;
    }
    node = node.parentElement;
  }
  return '';
}

function humanize(s: string): string {
  return clean(s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' '));
}

/**
 * Best human label for a control: aria-labelledby, aria-label, <label for>/wrapping label,
 * nearest preceding text, placeholder, title, then the name/id.
 */
export function extractLabel(el: HTMLElement): string {
  const lb = el.getAttribute('aria-labelledby');
  if (lb) {
    const t = textOfIds(el, lb);
    if (t) return t;
  }
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  const own = ownLabels(el);
  if (own) return own;
  const near = nearestText(el);
  if (near) return near;
  return (
    clean(el.getAttribute('placeholder')) ||
    clean(el.getAttribute('title')) ||
    humanize(el.getAttribute('data-testid') || el.getAttribute('name') || el.id || '')
  );
}

/** Label of a radio group: fieldset legend / role=group|radiogroup label, else nearest text above the group. */
export function groupLabel(radios: HTMLElement[]): string {
  const first = radios[0];
  const fs = first.closest('fieldset');
  const legend = fs?.querySelector('legend');
  if (legend) {
    const t = textWithoutControls(legend);
    if (t) return t;
  }
  const grp = first.closest('[role="radiogroup"], [role="group"]');
  if (grp) {
    const lb = grp.getAttribute('aria-labelledby');
    const t = (lb && textOfIds(grp, lb)) || clean(grp.getAttribute('aria-label'));
    if (t) return t;
  }
  // Every choice carrying the same name: that name is the question.
  const names = new Set(radios.map((r) => clean(r.getAttribute('aria-label'))));
  if (radios.length > 1 && names.size === 1 && !names.has('')) return [...names][0];
  // Walk up to the container that holds ALL radios, then read the text just above it.
  let container: HTMLElement | null = first.parentElement;
  while (container && !radios.every((r) => container!.contains(r))) container = container.parentElement;
  if (container) {
    const t = nearestText(container);
    if (t) return t;
    const own = Array.from(container.children).find(
      (c) => !c.querySelector('input') && textWithoutControls(c).length > 0,
    );
    if (own) return textWithoutControls(own);
  }
  return extractLabel(first);
}

/** The words of one choice: its label, a name of its own, or the text beside it. */
function choiceText(radio: HTMLInputElement, group: HTMLElement[]): string {
  const own = ownLabels(radio);
  if (own) return own;
  const name = clean(radio.getAttribute('aria-label'));
  if (name && !group.some((r) => r !== radio && clean(r.getAttribute('aria-label')) === name)) return name;
  let box: HTMLElement = radio;
  while (box.parentElement && !group.some((r) => r !== radio && box.parentElement!.contains(r))) box = box.parentElement;
  return (group.length > 1 && textWithoutControls(box)) || radio.value;
}

/** Whether the question is printed above the field with a star, when the field itself does not say it is required. */
function starred(el: HTMLElement, label: string): boolean {
  let node: Element | null = el;
  for (let hops = 0; label && node && hops < 6; hops++, node = node.parentElement) {
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      const raw = (sib.textContent ?? '').trim();
      if (/\*$/.test(raw) && clean(raw) === label) return true;
    }
  }
  return false;
}

function isRequired(el: HTMLElement, label: string): boolean {
  if ((el as HTMLInputElement).required) return true;
  if (el.getAttribute('aria-required') === 'true') return true;
  const wrap = el.closest('label');
  const raw = ((el as HTMLInputElement).labels?.[0]?.textContent ?? wrap?.textContent ?? '').trim();
  return /\*\s*$/.test(raw) || /\(required\)/i.test(raw) || /required/i.test(label.slice(-12)) || starred(el, label);
}

// ------------------------------------------------------------------ collection

/** ARIA combobox inputs (react-select and friends): a text box that opens a list of options. */
export function isCombobox(el: Element): el is HTMLInputElement {
  return el.tagName === 'INPUT' && el.getAttribute('role') === 'combobox';
}

function fieldTypeOf(el: HTMLElement): FieldType {
  if (isCombobox(el)) return 'select';
  if (el.tagName === 'TEXTAREA') return 'textarea';
  if (el.tagName === 'SELECT') return 'select';
  const t = ((el as HTMLInputElement).type || 'text').toLowerCase();
  if (t === 'checkbox' || t === 'radio' || t === 'file' || t === 'email' || t === 'tel' || t === 'url' || t === 'number' || t === 'date') return t;
  return 'text';
}

export function hasValue(el: HTMLElement): boolean {
  if (isCombobox(el)) {
    // react-select keeps the input empty and shows the chosen option in a sibling "single-value" element.
    const box = el.closest('[class*="container"], [class*="select"]') ?? el.parentElement;
    const shown = box?.querySelector('[class*="single-value"], [class*="singleValue"], [class*="multi-value"]');
    return !!clean(shown?.textContent) || !!el.value.trim();
  }
  if (el.tagName === 'SELECT') {
    const s = el as HTMLSelectElement;
    // The first entry is usually "Select…". When there is nothing else to choose, it is the answer.
    return !!s.value && (s.selectedIndex > 0 || s.options.length === 1);
  }
  return !!(el as HTMLInputElement).value?.trim();
}

const shadowIds = new WeakMap<Node, number>();
let nextShadowId = 1;
const shadowRootId = (node: Node) => {
  let id = shadowIds.get(node);
  if (!id) {
    id = nextShadowId++;
    shadowIds.set(node, id);
  }
  return id;
};

function selectOptions(el: HTMLSelectElement): string[] {
  return Array.from(el.options)
    .filter((o) => o.value !== '' && !o.disabled)
    .map((o) => clean(o.textContent).slice(0, 300))
    .filter(Boolean)
    .slice(0, 300);
}

export interface CollectOptions {
  /** Elements already sent to the API (rescans skip them). */
  seen?: WeakSet<Element>;
  /** Reads boxes and buttons that stand together without a shared name as the choices of the question above them. */
  groupChoices?: boolean;
}

/**
 * Discovers fillable fields. Fields that already hold a value are left alone (never overwrite the user).
 * Radio inputs are grouped by name within their root/form into one field with options.
 */
export function collectFields(root: Root, opts: CollectOptions = {}): FieldTarget[] {
  const seen = opts.seen;
  const controls = queryControls(root).filter((el) => isFillable(el) && !seen?.has(el));
  const targets: FieldTarget[] = [];
  const usedKeys = new Map<string, number>();
  const uniqueKey = (base: string) => {
    const b = base || 'field';
    const n = (usedKeys.get(b) ?? 0) + 1;
    usedKeys.set(b, n);
    return n === 1 ? b : `${b}__${n}`;
  };

  const radioGroups = new Map<string, HTMLInputElement[]>();
  const grouped = new Set<HTMLElement>();
  const choices = opts.groupChoices ? (controls.filter((el) => ['radio', 'checkbox'].includes(fieldTypeOf(el))) as HTMLInputElement[]) : [];
  for (const el of choices) {
    // Buttons that share a name are a group already.
    if (grouped.has(el) || (el.type === 'radio' && el.name && choices.some((c) => c !== el && c.name === el.name))) continue;
    const group = choicesAround(el, choices);
    const label = group.length > 1 ? headingOf(group) : '';
    if (!label || group.some((c) => grouped.has(c))) continue;
    group.forEach((c) => grouped.add(c));
    if (group.some((c) => c.checked)) continue;
    targets.push({
      descriptor: {
        key: uniqueKey(slug(label)),
        label,
        fieldType: el.type === 'radio' ? 'radio' : 'select',
        options: group.map((c) => choiceText(c, group)).filter(Boolean),
        required: group.some((c) => isRequired(c, label)),
        ...(el.type === 'checkbox' ? { multiple: true } : {}),
      },
      elements: group,
    });
  }
  for (const el of controls) {
    if (grouped.has(el)) continue;
    const type = fieldTypeOf(el);
    if (type === 'radio') {
      const r = el as HTMLInputElement;
      const rootNode = r.getRootNode() as any;
      const gid = `${rootNode?.host ? `sr${shadowRootId(rootNode)}` : 'd'}:${r.form ? Array.from(r.ownerDocument.forms).indexOf(r.form) : -1}:${r.name || r.id}`;
      const arr = radioGroups.get(gid) ?? [];
      arr.push(r);
      radioGroups.set(gid, arr);
      continue;
    }
    if (type === 'checkbox' && (el as HTMLInputElement).checked) continue;
    if (type !== 'file' && type !== 'checkbox' && hasValue(el)) continue;

    const label = extractLabel(el);
    const descriptor: FieldDescriptor = {
      key: uniqueKey((el as HTMLInputElement).name || el.id || slug(label)),
      label,
      fieldType: type,
      required: isRequired(el, label),
    };
    if (type === 'select' && el.tagName === 'SELECT') descriptor.options = selectOptions(el as HTMLSelectElement);
    targets.push({ descriptor, elements: [el] });
  }

  for (const radios of radioGroups.values()) {
    if (radios.some((r) => r.checked)) continue;
    const options = radios.map((r) => choiceText(r, radios)).filter(Boolean);
    const label = groupLabel(radios);
    targets.push({
      descriptor: {
        key: uniqueKey(radios[0].name || radios[0].id || slug(label)),
        label,
        fieldType: 'radio',
        options,
        required: radios.some((r) => r.required || r.getAttribute('aria-required') === 'true') || starred(radios[0], label),
      },
      elements: radios,
    });
  }
  return targets;
}

/** The choices standing together with this one: everything of its kind in the smallest block that holds another. */
function choicesAround(el: HTMLInputElement, all: HTMLInputElement[]): HTMLInputElement[] {
  for (let box = el.parentElement; box; box = box.parentElement) {
    const within = all.filter((c) => box!.contains(c));
    if (within.length < 2) continue;
    return within.every((c) => c.type === el.type) ? within : [el];
  }
  return [el];
}

/** The question above a block of choices; empty when only the choices themselves can be read. */
function headingOf(group: HTMLInputElement[]): string {
  const label = groupLabel(group);
  return label && !group.some((c) => norm(choiceText(c, group)) === norm(label)) ? label : '';
}

/** Label plus the text of a few enclosing blocks: upload inputs are often labelled just "Attach" or deeply nested inside a dropzone. */
export function fileContextText(el: HTMLElement, label: string): string {
  let text = `${label} ${el.getAttribute('data-testid') ?? ''}`.trim();
  let node: HTMLElement | null = el.parentElement;
  for (let i = 0; node && i < 5; i++, node = node.parentElement) {
    text += ' ' + clean(node.textContent).slice(0, 300);
    if (/resume|cv|cover/i.test(text)) break;
  }
  return text;
}

// ------------------------------------------------------------------ comboboxes

const tick = (ms = 60) => wait(ms);

function key(el: HTMLElement, k: string) {
  const view: any = el.ownerDocument.defaultView ?? window;
  el.dispatchEvent(new view.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
}

function mouse(el: HTMLElement, type: string) {
  const view: any = el.ownerDocument.defaultView ?? window;
  el.dispatchEvent(new view.MouseEvent(type, { bubbles: true, cancelable: true }));
}

/** Options currently rendered for this combobox: its aria-controls listbox, else the nearest ancestor holding options, else a single open portal listbox on body. */
function comboOptions(el: HTMLInputElement): HTMLElement[] {
  const doc = el.ownerDocument;
  const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
  const lb = id ? doc.getElementById(id) : null;
  const pick = (scope: ParentNode) =>
    Array.from(scope.querySelectorAll<HTMLElement>('[role="option"]')).filter((o) => o.getAttribute('aria-disabled') !== 'true');
  if (lb) return pick(lb);
  let node: HTMLElement | null = el.parentElement;
  for (let i = 0; node && i < 6; i++, node = node.parentElement) {
    const found = pick(node);
    if (found.length) return found;
  }
  const portals = Array.from(doc.querySelectorAll<HTMLElement>('[role="listbox"]')).filter((box) => {
    const cs = doc.defaultView?.getComputedStyle(box);
    return (!cs || (cs.display !== 'none' && cs.visibility !== 'hidden')) && pick(box).length > 0;
  });
  return portals.length === 1 ? pick(portals[0]) : [];
}

async function openCombobox(el: HTMLInputElement) {
  el.focus();
  mouse(el, 'mousedown');
  el.click();
  if (!comboOptions(el).length) key(el, 'ArrowDown');
  await tick();
}

async function closeCombobox(el: HTMLInputElement) {
  key(el, 'Escape');
  await tick(20);
}

/** Opens the menu just long enough to read its option labels (sent to the API so answers pick a real option). */
export async function readComboboxOptions(el: HTMLInputElement): Promise<string[]> {
  await openCombobox(el);
  const labels = comboOptions(el).map((o) => clean(o.textContent)).filter(Boolean);
  await closeCombobox(el);
  return Array.from(new Set(labels.map((l) => l.slice(0, 300)))).slice(0, 300);
}

/** Selects the option matching `value`. Never leaves typed text behind: no match means the field stays empty. */
export async function fillCombobox(el: HTMLInputElement, value: string): Promise<boolean> {
  const want = norm(value);
  const match = (opts: HTMLElement[]) =>
    opts.find((o) => norm(o.textContent ?? '') === want) ??
    opts.find((o) => want.length > 2 && norm(o.textContent ?? '').startsWith(want));
  await openCombobox(el);
  let hit = match(comboOptions(el));
  if (!hit) {
    // Async/searchable menus only render options after typing.
    setNativeValue(el, value);
    fire(el, 'input');
    await tick(400);
    hit = match(comboOptions(el));
  }
  if (!hit) {
    setNativeValue(el, '');
    fire(el, 'input');
    await closeCombobox(el);
    return false;
  }
  mouse(hit, 'mousedown');
  mouse(hit, 'mouseup');
  hit.click();
  await tick();
  return true;
}

// ------------------------------------------------------------------ setting values

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function fire(el: HTMLElement, type: string, ctor: 'Event' | 'FocusEvent' = 'Event') {
  const view: any = el.ownerDocument.defaultView ?? window;
  const E = view[ctor] ?? Event;
  el.dispatchEvent(new E(type, { bubbles: true, cancelable: false, composed: true }));
}

/** React/Vue-compatible: use the prototype's native setter so the framework's value tracker sees a change. */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const view: any = el.ownerDocument.defaultView ?? window;
  const proto =
    el.tagName === 'TEXTAREA' ? view.HTMLTextAreaElement.prototype
    : el.tagName === 'SELECT' ? view.HTMLSelectElement.prototype
    : view.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

export function fillText(el: HTMLInputElement | HTMLTextAreaElement, value: string): boolean {
  fire(el, 'focus', 'FocusEvent');
  setNativeValue(el, value);
  fire(el, 'input');
  fire(el, 'change');
  fire(el, 'blur', 'FocusEvent');
  return el.value === value || el.value.length > 0;
}

export function fillSelect(el: HTMLSelectElement, value: string): boolean {
  const want = norm(value);
  const opt =
    Array.from(el.options).find((o) => o.value === value) ??
    Array.from(el.options).find((o) => norm(o.textContent ?? '') === want) ??
    Array.from(el.options).find((o) => want && norm(o.value) === want);
  if (!opt) return false;
  setNativeValue(el, opt.value);
  fire(el, 'input');
  fire(el, 'change');
  return true;
}

export function fillRadio(radios: HTMLInputElement[], value: string): boolean {
  const want = norm(value);
  const hit =
    radios.find((r) => norm(choiceText(r, radios)) === want) ??
    radios.find((r) => norm(r.value) === want);
  if (!hit) return false;
  if (!hit.checked) hit.click(); // a real click so frameworks and site handlers run
  return hit.checked;
}

/** Ticks each of the choices, or none when one of them is not there. */
export function fillBoxes(boxes: HTMLInputElement[], value: string): boolean {
  const found = value.split('\n').map(norm).filter(Boolean).map((want) => boxes.find((b) => norm(choiceText(b, boxes)) === want));
  if (!found.length || found.some((b) => !b)) return false;
  for (const b of found) if (!b!.checked) b!.click();
  return found.every((b) => b!.checked);
}

export function fillCheckbox(el: HTMLInputElement, value: string): boolean {
  const yes = /^(true|yes|y|1)$/i.test(value.trim());
  if (!yes) return false; // never un-check, never guess
  if (!el.checked) el.click();
  return el.checked;
}

/** Applies one resolved answer to a target. Returns whether the field now holds the value. */
export function applyValue(target: FieldTarget, value: string): boolean | Promise<boolean> {
  const { fieldType } = target.descriptor;
  const el = target.elements[0];
  if (isCombobox(el)) return fillCombobox(el, value);
  if (target.descriptor.multiple) return fillBoxes(target.elements as HTMLInputElement[], value);
  switch (fieldType) {
    case 'file':
      return false;
    case 'radio':
      return fillRadio(target.elements as HTMLInputElement[], value);
    case 'checkbox':
      return fillCheckbox(el as HTMLInputElement, value);
    case 'select':
      return fillSelect(el as HTMLSelectElement, value);
    default:
      return fillText(el as HTMLInputElement | HTMLTextAreaElement, value);
  }
}

// ------------------------------------------------------------------ highlighting

export type Mark = 'filled' | 'needs' | 'file';
const COLORS: Record<Mark, { outline: string; bg: string }> = {
  filled: { outline: '#16a34a', bg: 'rgba(22,163,74,0.10)' },
  needs: { outline: '#d97706', bg: 'rgba(217,119,6,0.12)' },
  file: { outline: '#2563eb', bg: 'rgba(37,99,235,0.10)' },
};

export function highlight(target: FieldTarget, mark: Mark) {
  const c = COLORS[mark];
  for (const el of target.elements) {
    // File inputs are often invisible: mark their label/parent as well.
    const hosts = mark === 'file' ? [el, el.closest('label') ?? el.parentElement] : [el];
    for (const h of hosts) {
      if (!h) continue;
      const s = (h as HTMLElement).style;
      s.outline = `2px solid ${c.outline}`;
      s.outlineOffset = '1px';
      if (mark !== 'file') s.backgroundColor = c.bg;
      (h as HTMLElement).setAttribute('data-qwikapply', mark);
    }
  }
}
