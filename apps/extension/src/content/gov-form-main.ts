/** Injected into the official form the user has open when they press "Fill this government form" in the popup. */
import type { BgRequest, BgResponse } from '../shared/types';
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
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      panel ??= createPanel();
      panel.render({ status: 'Filling from your saved details…', groups: [], actions: [] });
      panel.render(await fillGovForm(document, send, () => void run()));
    } catch (e) {
      panel?.render({ status: (e as Error).message, groups: [], actions: [{ label: 'Try again', run: () => void run() }] });
    } finally {
      busy = false;
    }
  };
  chrome.runtime.onMessage.addListener((msg: { type?: string }) => {
    if (msg?.type !== 'qwik:gov') return;
    panel?.reopen();
    void run();
  });
}
