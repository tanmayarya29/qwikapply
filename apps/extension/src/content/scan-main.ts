/**
 * Injected by the background worker into the scan tab (chrome.scripting.executeScript). Reads the results list of one
 * search and reports back; the worker owns posting to the API, pacing between searches and closing the tab.
 */
import type { BgResponse, ScanPageResult } from '../shared/types';
import { scanSearchPages } from './scan';

declare global {
  interface Window {
    __qwikapplyScan?: boolean;
  }
}

if (!window.__qwikapplyScan) {
  window.__qwikapplyScan = true;
  chrome.runtime.onMessage.addListener((msg: any, _sender: unknown, sendResponse: (r: unknown) => void) => {
    if (msg?.type !== 'qwik:scan') return;
    const maxPages = Math.min(Math.max(Number(msg.maxPages) || 1, 1), 5);
    sendResponse({ ok: true }); // started; the result comes back as a 'scanDone' message
    scanSearchPages(document, { maxPages, easyApplyFilter: msg.easyApplyFilter === true })
      .catch((): ScanPageResult => ({ status: 'timeout', cards: [], pages: 0 }))
      .then(async (result) => {
        const res: BgResponse | undefined = await chrome.runtime.sendMessage({ type: 'scanDone', result }).catch(() => undefined);
        void res;
        window.__qwikapplyScan = false; // the next search in this tab injects again
      });
  });
}
