import { AUTO_APPLY_CONSENT_TEXT, SCAN_NOTE_TEXT } from '../shared/types';
import { describeCoverage, describeScan, describeScanNext, describeSearchProgress } from '../shared/scan';
import { describeLimits } from '../shared/auto';
import type { AutoStatus, ScanStatus, AutofillSummary, BgRequest, BgResponse, Task } from '../shared/types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);

function msg(text: string, err = false) {
  const m = $('msg');
  m.textContent = text;
  m.className = err ? 'err' : '';
}

async function bg<T = any>(req: BgRequest): Promise<T> {
  const res: BgResponse<T> = await chrome.runtime.sendMessage(req);
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'No response');
  return res.data;
}

const guard = (fn: () => Promise<void>) => async () => {
  try {
    await fn();
  } catch (e) {
    msg((e as Error).message, true);
    await render().catch(() => undefined);
  }
};

let current: Task | null = null;

const samePage = (a: string, b: string) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return false;
  }
};

async function activeTab(): Promise<{ id: number; url: string; title: string }> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab');
  return { id: tab.id, url: tab.url ?? '', title: tab.title ?? '' };
}

const OUTCOME_TEXT: Record<string, string> = {
  submitted: 'Applied',
  needs_input: 'Needs your input (see your Inbox)',
  external: 'Applies on the company site (see your Inbox)',
  skipped: 'Skipped, not open to you',
  failed: 'Failed',
};

export function describeCount(a: AutoStatus): string {
  const i = a.info;
  if (!i) return 'Today: no data yet';
  const cap = i.linkedinCap != null ? Math.min(i.linkedinCap, i.dailyCap || i.linkedinCap) : i.dailyCap;
  const flags = [i.paused ? 'autopilot paused' : '', i.dryRun ? 'dry run' : ''].filter(Boolean).join(', ');
  return `Today: ${i.appliedToday} / ${cap} LinkedIn applications${flags ? ` (${flags})` : ''}`;
}

async function renderAuto() {
  const a = await bg<AutoStatus>({ type: 'autoStatus' });
  $<HTMLInputElement>('autoOn').checked = a.enabled;
  $('autoConsentText').textContent = AUTO_APPLY_CONSENT_TEXT;
  show('autoBody', a.enabled);
  $('autoCount').textContent = describeCount(a);
  show('autoNow', !!a.running);
  if (a.running) $('autoNow').textContent = `Applying now: ${a.running.title}${a.running.company ? ` at ${a.running.company}` : ''}`;
  $('autoLast').textContent = a.last
    ? `Last: ${a.last.title} - ${OUTCOME_TEXT[a.last.outcome] ?? a.last.outcome}${a.last.detail && a.last.outcome !== 'submitted' ? ` (${a.last.detail})` : ''}`
    : 'Last: nothing yet';
  const pauseBtn = $<HTMLButtonElement>('autoPause');
  pauseBtn.textContent = a.paused ? 'Resume' : 'Pause';
  pauseBtn.title = a.paused ? '' : 'Stops starting new applications; one already running finishes first.';
}

function whenText(ts: number): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`;
}

async function renderScan() {
  const s = await bg<ScanStatus>({ type: 'scanStatus' });
  const info = (await bg<AutoStatus>({ type: 'autoStatus' })).info;
  const list = $('limitList');
  list.textContent = '';
  for (const line of describeLimits(info, s.limits)) {
    const li = document.createElement('li');
    li.textContent = line;
    list.append(li);
  }
  $<HTMLInputElement>('scanOn').checked = s.enabled;
  $<HTMLInputElement>('workWindows').checked = (await chrome.storage.local.get('workWindows')).workWindows !== false;
  $('scanNote').textContent = SCAN_NOTE_TEXT;
  $('scanLast').textContent = s.last ? `Last scan ${whenText(s.last.at)}: ${describeScan(s.last)}` : describeScan(null);
  $('scanNext').textContent = describeScanNext(s, Date.now(), whenText);
  show('scanProgress', !!s.progress);
  if (s.progress) $('scanProgress').textContent = describeSearchProgress(s.progress);
  const cover = s.progress ? { covered: s.progress.covered, total: s.progress.total } : s.coverage;
  show('scanCover', !!cover && cover.total > 0);
  if (cover) $('scanCover').textContent = describeCoverage(cover.covered, cover.total);
  show('scanPause', !!s.paused);
  if (s.paused) $('scanPause').textContent = `Paused: ${s.paused.message}`;
  const btn = $<HTMLButtonElement>('scanNow');
  btn.disabled = !s.enabled || s.running;
  btn.textContent = s.running ? 'Scanning...' : 'Scan now';
}

async function render() {
  const { linked, apiBase } = await bg<{ linked: boolean; apiBase: string }>({ type: 'state' });
  $<HTMLInputElement>('apiBase').value = apiBase;
  show('unlinked', !linked);
  show('linked', linked);
  show('unlink', linked);
  if (!linked) return;
  await renderAuto();
  await renderScan().catch(() => undefined);

  const { tasks } = await bg<{ tasks: Task[] }>({ type: 'tasks' });
  const tab = await activeTab().catch(() => null);
  const stored = (await chrome.storage.local.get('activeTask')).activeTask as Task | undefined;
  current = (tab && tasks.find((t) => samePage(t.url, tab.url))) || (stored && tasks.find((t) => t.applicationId === stored.applicationId)) || null;

  show('current', !!current);
  if (current) {
    $('curTitle').textContent = current.jobTitle;
    $('curCompany').textContent = current.company;
  }

  const list = $('tasks');
  list.textContent = '';
  if (!tasks.length) list.textContent = 'Nothing waiting. Jobs that need your login show up here.';
  for (const t of tasks) {
    const div = document.createElement('div');
    div.className = 'task';
    const b = document.createElement('b');
    b.textContent = t.jobTitle;
    const s = document.createElement('span');
    s.textContent = `${t.company} (${t.platform})`;
    const open = document.createElement('button');
    open.textContent = 'Open';
    open.style.marginTop = '6px';
    open.onclick = guard(async () => {
      await chrome.storage.local.set({ activeTask: t });
      await chrome.tabs.create({ url: t.url });
      window.close();
    });
    div.append(b, s, open);
    list.append(div);
  }
}

$('autoOn').onchange = guard(async () => {
  await bg({ type: 'autoConsent', enabled: $<HTMLInputElement>('autoOn').checked });
  await renderAuto();
  await renderScan();
});
$('scanOn').onchange = guard(async () => {
  await bg({ type: 'scanSet', enabled: $<HTMLInputElement>('scanOn').checked });
  await renderScan();
});
$('workWindows').onchange = guard(async () => {
  await chrome.storage.local.set({ workWindows: $<HTMLInputElement>('workWindows').checked });
});
$('scanNow').onclick = guard(async () => {
  msg('Starting a LinkedIn scan in a background tab...');
  await bg({ type: 'scanNow' });
  await renderScan();
});
$('autoPause').onclick = guard(async () => {
  const a = await bg<AutoStatus>({ type: 'autoStatus' });
  await bg({ type: 'autoSet', paused: !a.paused });
  await renderAuto();
});

$('consent').onchange = () => {
  $<HTMLButtonElement>('link').disabled = !$<HTMLInputElement>('consent').checked;
};

$('link').onclick = guard(async () => {
  const code = $<HTMLInputElement>('code').value.trim();
  if (!code) throw new Error('Enter the link code');
  const consent = $<HTMLInputElement>('consent').checked;
  if (!consent) throw new Error('Tick the box to allow QwikApply to fill forms in this browser.');
  await bg({ type: 'link', code, consent });
  msg('Linked.');
  await render();
});

$('autofill').onclick = guard(async () => {
  const tab = await activeTab();
  if (!/^https?:/.test(tab.url)) throw new Error('Open a job application page first.');
  msg('Autofilling...');
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  const res: BgResponse<AutofillSummary> = await chrome.tabs.sendMessage(tab.id, { type: 'qwik:autofill' });
  if (!res?.ok) throw new Error(res && 'error' in res ? res.error : 'Autofill failed');
  const s = res.data;
  msg(`Filled ${s.filled}. ${s.needsYou} need you.${s.files ? ' Attach your resume yourself.' : ''} Review, then submit on the site.`);
});

$('save').onclick = guard(async () => {
  const tab = await activeTab();
  const r = await bg<{ created: boolean }>({ type: 'saveJob', url: tab.url, title: tab.title });
  msg(r.created ? 'Saved to QwikApply.' : 'Already in QwikApply.');
});

$('submitted').onclick = guard(async () => {
  if (!current) return;
  const tab = await activeTab();
  await bg({ type: 'result', applicationId: current.applicationId, outcome: 'submitted', pageUrl: tab.url });
  await chrome.storage.local.remove('activeTask');
  msg('Recorded as submitted.');
  await render();
});

$('skip').onclick = guard(async () => {
  if (!current) return;
  await bg({ type: 'result', applicationId: current.applicationId, outcome: 'abandoned' });
  await chrome.storage.local.remove('activeTask');
  msg('Skipped. It stays in your Inbox.');
  await render();
});

$('refresh').onclick = guard(render);
$('saveBase').onclick = guard(async () => {
  const apiBase = $<HTMLInputElement>('apiBase').value;
  try {
    const origin = new URL(apiBase).origin + '/*';
    const ok = await chrome.permissions.request({ origins: [origin] });
    if (!ok) throw new Error('Permission to reach that URL was denied.');
  } catch (e) {
    if (e instanceof TypeError) throw new Error('Enter a valid URL.');
    throw e;
  }
  await bg({ type: 'setApiBase', apiBase });
  msg('Saved.');
  await render();
});
$('unlink').onclick = guard(async () => {
  await bg({ type: 'unlink' });
  msg('Unlinked. You can also revoke it in the web app.');
  await render();
});

render().catch((e) => msg((e as Error).message, true));
setInterval(() => void renderAuto().then(renderScan).catch(() => undefined), 5000);
