/**
 * Chrome lets the timers of a tab that nobody looks at run once a minute, so a run that waits half a second at a time
 * would stand still. There the background script, whose timers keep time, says when it is over.
 */
export function wait(ms: number): Promise<void> {
  return new Promise((done) => {
    setTimeout(done, ms);
    if (typeof document === 'undefined' || !document.hidden) return;
    const runtime = (globalThis as { chrome?: { runtime?: { id?: string; sendMessage(m: unknown): Promise<unknown> } } }).chrome?.runtime;
    if (runtime?.id) runtime.sendMessage({ type: 'wait', ms }).then(() => done(), () => undefined); // without an answer, the timer above is left
  });
}
/** The longest the background script waits at once: Chrome may stop it after 30 quiet seconds. */
export const MAX_WAIT_MS = 10_000;
