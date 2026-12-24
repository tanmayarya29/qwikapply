import type { AnswerResult, AutofillSummary, FieldDescriptor } from '../shared/types';
import { FieldTarget, Root, applyValue, collectFields, highlight, isCombobox, readComboboxOptions, fileContextText } from './dom';

export type FetchAnswers = (url: string, fields: FieldDescriptor[]) => Promise<AnswerResult[]>;

export interface RunOptions {
  seen: WeakSet<Element>;
  fetchAnswers: FetchAnswers;
  url: string;
}

/**
 * One scan+fill pass. Sends field descriptors to the API, fills what comes back, and marks:
 * green = filled, amber = required but unanswered, blue = file input for the user to attach.
 * Never clicks anything except checkbox/radio inputs.
 */
export async function runAutofill(root: Root, opts: RunOptions): Promise<AutofillSummary> {
  const targets = collectFields(root, { seen: opts.seen });
  const summary: AutofillSummary = { filled: 0, needsYou: 0, files: 0, total: targets.length, unanswered: [] };
  if (!targets.length) return summary;

  const askable = targets.filter((t) => t.descriptor.fieldType !== 'file');
  for (const t of targets) t.elements.forEach((e) => opts.seen.add(e));
  // Comboboxes only render their options when opened: read them so the API answers with a real option.
  for (const t of askable) {
    const el = t.elements[0];
    if (isCombobox(el)) t.descriptor.options = await readComboboxOptions(el);
  }

  const answers = askable.length ? await opts.fetchAnswers(opts.url, askable.map((t) => t.descriptor)) : [];
  const byKey = new Map(answers.map((a) => [a.key, a]));

  for (const t of targets) {
    if (t.descriptor.fieldType === 'file') {
      if (t.descriptor.required || /resume|\bcv\b|cover letter/i.test(fileContextText(t.elements[0], t.descriptor.label))) {
        highlight(t, 'file');
        summary.files++;
      }
      continue;
    }
    const value = byKey.get(t.descriptor.key)?.value;
    if (value && (await applyValue(t, value))) {
      highlight(t, 'filled');
      summary.filled++;
    } else if (t.descriptor.required) {
      highlight(t, 'needs');
      summary.needsYou++;
      summary.unanswered!.push(t.descriptor);
    }
  }
  return summary;
}

/**
 * Watches for new form fields (multi-step flows such as LinkedIn Easy Apply: the user clicks Next, the modal
 * swaps its content) and fills only the not-yet-seen ones. Debounced; capped so a busy page cannot loop.
 */
export function watchForNewFields(
  doc: Document,
  opts: RunOptions,
  onSummary: (s: AutofillSummary) => void,
  { debounceMs = 700, maxRuns = 30 } = {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let runs = 0;
  let busy = false;
  const MO = (doc.defaultView as any)?.MutationObserver ?? MutationObserver;
  const obs = new MO(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      if (busy || runs >= maxRuns) return;
      busy = true;
      try {
        if (!collectFields(doc, { seen: opts.seen }).length) return;
        runs++;
        onSummary(await runAutofill(doc, opts));
      } catch {
        /* a failed rescan must never break the page */
      } finally {
        busy = false;
      }
    }, debounceMs);
  });
  obs.observe(doc.body, { childList: true, subtree: true });
  return () => {
    if (timer) clearTimeout(timer);
    obs.disconnect();
  };
}

export type { FieldTarget };
