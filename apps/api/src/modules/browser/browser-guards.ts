import { Logger } from '@nestjs/common';
import type { BrowserContext, Page } from 'playwright';

const logger = new Logger('BrowserGuards');

/** Resume path to hand to the next native file chooser, per context (set around an upload click). */
const resumePaths = new WeakMap<BrowserContext, string | null>();
const armedContexts = new WeakSet<BrowserContext>();
const guardedPages = new WeakSet<Page>();
const deepQueryContexts = new WeakSet<BrowserContext>();

/**
 * Init script: window.__qaDeep = { all(root, sel), one(root, sel) } querying through open shadow roots.
 * `root` may be a Document, ShadowRoot or Element (an element's own open shadowRoot is searched too).
 */
export const DEEP_QUERY_SCRIPT = `(() => {
  if (window.__qaDeep) return;
  const all = (root, sel) => {
    const out = [];
    const seen = new Set();
    const walk = (r) => {
      r.querySelectorAll(sel).forEach((e) => { if (!seen.has(e)) { seen.add(e); out.push(e); } });
      r.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) walk(e.shadowRoot); });
    };
    const start = root || document;
    walk(start);
    if (start.shadowRoot) walk(start.shadowRoot);
    return out;
  };
  Object.defineProperty(window, '__qaDeep', {
    value: { all, one: (root, sel) => all(root, sel)[0] || null },
    configurable: true,
  });
})();`;

/** Set (or clear with null) the file the file-chooser guard supplies for this context. */
export function setChooserResume(context: BrowserContext, filePath: string | null): void {
  resumePaths.set(context, filePath);
}

function guardPage(context: BrowserContext, page: Page): void {
  if (guardedPages.has(page)) return;
  guardedPages.add(page);
  page.on('filechooser', (chooser) => {
    const file = resumePaths.get(context);
    // Always answer: an unanswered chooser leaves a native OS dialog open and hangs the run.
    chooser.setFiles(file ? file : []).catch((err: Error) => logger.warn(`File chooser answer failed: ${err.message}`));
  });
}

/**
 * Answers every native file chooser on every current and future page/popup of the context:
 * with the context's resume path when one is set, otherwise with no files. Idempotent.
 */
export function armFileChooser(context: BrowserContext): void {
  if (armedContexts.has(context)) return;
  armedContexts.add(context);
  for (const page of context.pages()) guardPage(context, page);
  context.on('page', (page) => guardPage(context, page));
}

/** Installs window.__qaDeep on all future documents (and best-effort on already-open pages). Idempotent. */
export async function installDeepQuery(context: BrowserContext): Promise<void> {
  if (deepQueryContexts.has(context)) return;
  deepQueryContexts.add(context);
  await context.addInitScript(DEEP_QUERY_SCRIPT);
  for (const page of context.pages()) {
    await page.evaluate(DEEP_QUERY_SCRIPT).catch(() => undefined);
  }
}
