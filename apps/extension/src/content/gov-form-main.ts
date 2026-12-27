/** Injected into an official government form (via popup button or active gov auto-apply queue). */
import type { BgRequest, BgResponse, GovQueueJob, GovRunState } from '../shared/types';
import { fillGovForm } from './gov-form';
import { createPanel, type Panel } from './panel';

declare global {
  interface Window {
    __qwikapplyGov?: boolean;
  }
}

async function send<T>(msg: BgRequest): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(msg);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response from QwikApply');
  return res.data;
}

if (!window.__qwikapplyGov) {
  window.__qwikapplyGov = true;
  let panel: Panel | null = null;
  let busy = false;
  let activeJob: GovQueueJob | null = null;
  const next = async (outcome: 'applied' | 'skipped') => {
    if (busy) return;
    busy = true;
    panel?.render({ status: outcome === 'applied' ? 'Recording applied and loading next job…' : 'Skipping to next government job…', groups: [], actions: [] });
    try {
      const r = await send<{ done: boolean; message?: string; job?: GovQueueJob; needsPermission?: boolean }>({ type: 'govRunNext', outcome });
      if (r.done) {
        activeJob = null;
        panel?.render({ status: r.message ?? 'Government job queue finished.', groups: [], actions: [] });
      } else if (r.needsPermission && r.job) {
        activeJob = r.job;
        panel?.render({
          status: `Opened ${r.job.title} (${r.job.recruiter}). Click the QwikApply extension icon once to allow filling on this portal.`,
          groups: [],
          actions: [],
        });
      }
    } catch (e) {
      panel?.render({ status: (e as Error).message, groups: [], actions: [{ label: 'Try again', run: () => void next(outcome) }] });
    } finally {
      busy = false;
    }
  };
  const stop = async () => {
    activeJob = null;
    await send({ type: 'govRunStop' }).catch(() => undefined);
    panel?.render({ status: 'Government job queue stopped. You can still fill this page manually.', groups: [], actions: [{ label: 'Fill again', run: () => void run() }] });
  };
  const run = async (job?: GovQueueJob | null) => {
    if (busy) return;
    busy = true;
    try {
      if (job !== undefined) activeJob = job;
      else if (!activeJob) {
        const state = await send<GovRunState>({ type: 'govRunState' }).catch(() => ({ active: false } as GovRunState));
        activeJob = state.active ? (state.job ?? null) : null;
      }
      panel ??= createPanel();
      panel.render({ status: activeJob ? `${activeJob.title} — filling from your saved details…` : 'Filling from your saved details…', groups: [], actions: [] });
      panel.render(await fillGovForm(document, send, () => void run(activeJob), { job: activeJob, onNext: (o) => void next(o), onStop: () => void stop() }));
    } catch (e) {
      panel?.render({ status: (e as Error).message, groups: [], actions: [{ label: 'Try again', run: () => void run(activeJob) }] });
    } finally {
      busy = false;
    }
  };
  chrome.runtime.onMessage.addListener((msg: { type?: string; job?: GovQueueJob }) => {
    if (msg?.type !== 'qwik:gov') return;
    panel?.reopen();
    void run(msg.job);
  });
}
