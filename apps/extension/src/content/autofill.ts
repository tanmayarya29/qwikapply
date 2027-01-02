import type { AnswerResult, AutofillSummary, FieldDescriptor } from '../shared/types';
import { FieldTarget, Root, applyValue, collectFields, fileContextText, hasValue, highlight, isCombobox, readComboboxOptions } from './dom';

export type FetchAnswers = (url: string, fields: FieldDescriptor[]) => Promise<AnswerResult[]>;

/** yours: a question only the user may answer. file: a file the user attaches. */
export type ItemState = 'filled' | 'needs' | 'yours' | 'file';

export interface FieldItem {
  target: FieldTarget;
  state: ItemState;
}

export interface RunOptions {
  seen: WeakSet<Element>;
  groupChoices?: boolean;
  fetchAnswers: FetchAnswers;
  url: string;
  /** Told about every field that matters to the user, for the review panel. */
  onItem?: (item: FieldItem) => void;
}

/**
 * One scan+fill pass. Sends field descriptors to the API, fills what comes back, and marks:
 * green = filled, amber = required but unanswered, blue = file input for the user to attach.
 * Never clicks anything except checkbox/radio inputs and the options of a list.
 */
export async function runAutofill(root: Root, opts: RunOptions): Promise<AutofillSummary> {
  const targets = collectFields(root, { seen: opts.seen, groupChoices: opts.groupChoices });
  const summary: AutofillSummary = { filled: 0, unanswered: [] };
  if (!targets.length) return summary;

  const askable = targets.filter((t) => t.descriptor.fieldType !== 'file');
  // Comboboxes only render their options when opened: read them so the API answers with a real option.
  for (const t of askable) {
    const el = t.elements[0];
    if (isCombobox(el)) t.descriptor.options = await readComboboxOptions(el);
  }

  const clamp = (d: FieldDescriptor): FieldDescriptor => ({
    ...d,
    key: d.key.slice(0, 300),
    label: d.label.slice(0, 1000),
    ...(d.options ? { options: d.options.slice(0, 300).map((o) => o.slice(0, 300)) } : {}),
  });
  const answers = askable.length
    ? await opts.fetchAnswers(opts.url, askable.slice(0, 200).map((t) => clamp(t.descriptor)))
    : [];
  // Only mark targets seen after fetchAnswers succeeds so transient errors don't permanently skip them.
  for (const t of targets) t.elements.forEach((e) => opts.seen.add(e));
  const byKey = new Map(answers.map((a) => [a.key, a]));

  for (const t of targets) {
    if (t.descriptor.fieldType === 'file') {
      if (t.descriptor.required || /resume|\bcv\b|cover letter/i.test(fileContextText(t.elements[0], t.descriptor.label))) {
        highlight(t, 'file');
        opts.onItem?.({ target: t, state: 'file' });
      }
      continue;
    }
    // Filled in by the page or the user while we were asking: theirs stays.
    if (!t.descriptor.multiple && !['radio', 'checkbox'].includes(t.descriptor.fieldType) && hasValue(t.elements[0])) continue;
    const answer = byKey.get(t.descriptor.key);
    if (answer?.value && !answer.userOnly && (await applyValue(t, answer.value))) {
      highlight(t, 'filled');
      summary.filled++;
      opts.onItem?.({ target: t, state: 'filled' });
      continue;
    }
    if (t.descriptor.required) {
      highlight(t, 'needs');
      summary.unanswered.push(t.descriptor);
    }
    if (answer?.userOnly) opts.onItem?.({ target: t, state: 'yours' });
    else if (t.descriptor.required) opts.onItem?.({ target: t, state: 'needs' });
  }
  return summary;
}

/**
 * Watches for new form fields (multi-step forms: the user presses Next and the page swaps its content) and fills only
 * the ones not seen yet. Debounced; capped so a busy page cannot loop.
 */
export function watchForNewFields(doc: Document, getRoot: () => Root, opts: RunOptions, { debounceMs = 700, maxRuns = 30 } = {}): () => void {
  if (!doc.body) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstPending = 0;
  let runs = 0;
  let busy = false;
  const MO = (doc.defaultView as any)?.MutationObserver ?? MutationObserver;
  const obs = new MO(() => {
    const now = Date.now();
    if (!firstPending) firstPending = now;
    if (timer) clearTimeout(timer);
    const delay = now - firstPending >= debounceMs * 3 ? 0 : debounceMs;
    timer = setTimeout(async () => {
      firstPending = 0;
      if (busy || runs >= maxRuns) return;
      busy = true;
      try {
        if (!collectFields(getRoot(), { seen: opts.seen }).length) return;
        runs++;
        await runAutofill(getRoot(), opts);
      } catch {
        /* a failed rescan must never break the page */
      } finally {
        busy = false;
      }
    }, delay);
  });
  obs.observe(doc.body, { childList: true, subtree: true });
  return () => {
    if (timer) clearTimeout(timer);
    obs.disconnect();
  };
}
