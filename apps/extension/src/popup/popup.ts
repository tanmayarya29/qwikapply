import { AUTO_FILL_KEY, originsFor } from '../shared/auto-fill';
import { LINKEDIN_ORIGINS, linkedInJobUrl } from '../shared/linkedin';
import { isOfficialPage } from '../shared/official';
import { SITE_IDS, SITES, type SiteFacts } from '../shared/sites';
import type { BgRequest, BgResponse, EasyApplyStatus, GovQueue, GovRunState, LinkedInQueue, Task } from '../shared/types';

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
let waiting: Task[] = [];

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

/** Shown only while the open tab is a LinkedIn job. */
async function renderEasy(tabUrl: string | undefined) {
  const onJob = !!tabUrl && !!linkedInJobUrl(tabUrl);
  show('easy', onJob);
  const official = isOfficialPage(tabUrl);
  show('gov', official);
  show('page', !onJob && !official);
  if (!onJob) return;
  const s = await bg<EasyApplyStatus>({ type: 'easyStatus' });
  const at = s.nextAllowedAt && new Date(s.nextAllowedAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  $('easyText').textContent = s.allowed
    ? `${s.auto ? 'Applying by itself is on, so Submit is pressed for you.' : 'You check the form and press Submit.'} ${s.startedToday} of ${s.dailyLimit} used today.`
    : `${s.reason}${at ? ` You can use it again ${at}.` : ''}`;
  $<HTMLButtonElement>('easyFill').disabled = !s.allowed;
}

const MAX_SHOWN = 3;
const TASKS_INITIAL = 5;
const PAGE_STEP = 10;
const VISA: Record<string, string> = { may_sponsor: 'may sponsor a visa', unknown: 'abroad, no visa sponsor known' };

let discoverShown = MAX_SHOWN;
let tasksShown = TASKS_INITIAL;

function renderPager(containerId: string, total: number, shown: number, initial: number, onChange: (next: number) => void) {
  const row = $(containerId);
  const buttons: HTMLButtonElement[] = [];
  if (shown < total) {
    const more = document.createElement('button');
    const left = total - shown;
    more.textContent = `View more (${Math.min(PAGE_STEP, left)} of ${left} left)`;
    more.onclick = () => onChange(Math.min(total, shown + PAGE_STEP));
    buttons.push(more);
  }
  if (shown > initial) {
    const less = document.createElement('button');
    less.textContent = 'Show less';
    less.onclick = () => onChange(initial);
    buttons.push(less);
  }
  row.replaceChildren(...buttons);
  show(containerId, buttons.length > 0);
}

/** One button for LinkedIn's own search, and the best jobs from the user's alert emails. */
async function renderDiscover() {
  const q = await bg<LinkedInQueue>({ type: 'linkedInDiscover' });
  const off = q.easyApply.code === 'off';
  $('discoverText').textContent = off
    ? 'Easy Apply is off. This opens the page where you read the warning and turn it on.'
    : 'Opens your LinkedIn search for the last 24 hours. Open a job to see how well it fits.';
  $('discoverGo').onclick = guard(async () => {
    await chrome.tabs.create({ url: off ? q.setupUrl : q.searchUrl });
    window.close();
  });
  const paintDiscover = () => {
    const jobs = off ? [] : q.jobs;
    $('discoverJobs').replaceChildren(
      ...jobs.slice(0, discoverShown).map((j) => {
        const div = document.createElement('div');
        div.className = 'task';
        const b = document.createElement('b');
        b.textContent = j.title;
        const s = document.createElement('span');
        s.textContent = [j.company, j.location, j.visa && VISA[j.visa]].filter(Boolean).join(', ');
        const open = document.createElement('button');
        open.textContent = 'Open';
        open.setAttribute('aria-label', `Open ${j.title}`);
        open.style.marginTop = '6px';
        open.onclick = guard(async () => {
          await chrome.tabs.create({ url: j.url });
          window.close();
        });
        div.append(b, s, open);
        return div;
      }),
    );
    renderPager('discoverMore', jobs.length, discoverShown, MAX_SHOWN, (next) => {
      discoverShown = next;
      paintDiscover();
    });
  };
  paintDiscover();
  show('discover', true);
}

/** Only for accounts that may use each site. */
async function renderSites() {
  const { sites } = await bg<SiteFacts>({ type: 'siteFacts' });
  const boxes: HTMLElement[] = [];
  for (const id of SITE_IDS) {
    const status = sites.find((s) => s.site === id);
    if (!status?.available) continue;
    const info = SITES[id];
    const connected = await chrome.permissions.contains({ origins: info.origins });
    const box = document.createElement('div');
    box.className = 'auto';
    const h = document.createElement('h2');
    h.style.marginTop = '0';
    h.textContent = info.name;
    const p = document.createElement('p');
    p.textContent = !connected
      ? `Sign in to ${info.name} in this browser as usual. We never see your password.`
      : status.signedIn === false
        ? `You are signed out of ${info.name}. Sign in there to go on.`
        : status.enabled
          ? `Applies by itself while Chrome is open. ${status.startedToday} of ${status.dailyLimit} today.`
          : 'Connected. Turn on applying in the app, under Job sites.';
    box.append(h, p);
    if (!connected) {
      const btn = document.createElement('button');
      btn.textContent = `Connect ${info.name}`;
      btn.onclick = guard(async () => {
        // Opened first: Chrome's question closes this popup.
        const asked = chrome.permissions.request({ origins: info.origins });
        if (!(await asked)) throw new Error(`Chrome needs your permission for ${info.name}. Nothing was connected.`);
        msg('Connected.');
        await render();
      });
      box.append(btn);
    } else {
      if (status.enabled) {
        const note = document.createElement('p');
        note.style.margin = '0 0 6px';
        note.style.fontSize = '12px';
        note.style.color = 'var(--mut)';
        const formatNext = (iso: string | null | undefined) => {
          if (!iso) return '';
          const d = new Date(iso);
          return Number.isNaN(d.getTime()) ? '' : ` (next at ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})`;
        };
        const setNote = (text: string, err = false) => {
          note.textContent = text;
          note.style.color = err ? '#dc2626' : 'var(--mut)';
        };
        if (!status.allowed && status.reason) {
          setNote(`${status.reason}${formatNext(status.nextAllowedAt)}`);
        }
        const start = document.createElement('button');
        start.className = 'primary';
        start.textContent = `Start ${info.name} now`;
        start.style.marginBottom = '6px';
        start.onclick = guard(async () => {
          start.disabled = true;
          start.textContent = `Starting ${info.name}…`;
          try {
            const r = await bg<{ started: boolean; reason?: string }>({ type: 'siteRunNow', site: id });
            const text = r.started ? `Started ${info.name} tab.` : r.reason || 'Could not start.';
            setNote(text, !r.started);
            msg(text, !r.started);
          } catch (e) {
            const text = (e as Error).message || 'Could not start.';
            setNote(text, true);
            throw e;
          } finally {
            start.disabled = false;
            start.textContent = `Start ${info.name} now`;
          }
        });
        box.append(start, note);
      }
      const off = document.createElement('p');
      off.style.margin = '0';
      const a = document.createElement('a');
      a.textContent = 'Disconnect';
      a.onclick = guard(async () => {
        await chrome.permissions.remove({ origins: info.origins });
        msg('Disconnected.');
        await render();
      });
      off.append(a);
      box.append(off);
    }
    boxes.push(box);
  }
  $('siteBoxes').replaceChildren(...boxes);
}

async function renderGovQueue() {
  const [q, run] = await Promise.all([
    bg<GovQueue>({ type: 'govQueue' }),
    bg<GovRunState>({ type: 'govRunState' }),
  ]);
  const hasAny = q.jobs.length > 0 || run.active;
  show('govQueue', hasAny);
  if (!hasAny) return;
  const text = run.active && run.job
    ? `Active: ${run.job.title} (${run.job.recruiter}). Every page auto-fills; OTP, CAPTCHA, payment and Submit stay with you.`
    : q.savedOnly
      ? `${q.savedCount} saved official job${q.savedCount === 1 ? '' : 's'} ready. Opens each portal and fills pages automatically; OTP, CAPTCHA, payment and Submit stay with you.`
      : `${q.openCount} open official job${q.openCount === 1 ? '' : 's'}. Opens the queue and fills pages automatically; OTP, CAPTCHA, payment and Submit stay with you.`;
  $('govQueueText').textContent = text;
  show('govStopNow', run.active);
  const startBtn = $<HTMLButtonElement>('govStartNow');
  startBtn.textContent = run.active ? 'Open active job' : 'Start gov auto-apply';
  startBtn.onclick = guard(async () => {
    if (run.active && run.tabId) {
      await chrome.tabs.update(run.tabId, { active: true }).catch(() => undefined);
      window.close();
      return;
    }
    // Request host permissions for all queued official origins inside the click handler.
    const origins = [...new Set(q.jobs.map((j) => {
      try { return `${new URL(j.applyUrl).origin}/*`; } catch { return ''; }
    }).filter(Boolean))];
    if (origins.length) {
      // Invoke chrome.permissions.request synchronously inside the click handler to preserve the user gesture.
      const req = chrome.permissions.request({ origins });
      void chrome.storage.session.set({ govStarting: true }).catch(() => undefined);
      const granted = await req.catch(() => false);
      if (!granted) {
        await chrome.storage.session.remove('govStarting');
        msg('Grant permission for the official portals so QwikApply can auto-fill them.', true);
        return;
      }
      await chrome.storage.session.remove('govStarting');
    }
    const r = await bg<{ started: boolean; reason?: string; job?: { title: string } }>({ type: 'govRunStart' });
    msg(r.started ? `Opened ${r.job?.title ?? 'government job'}.` : r.reason || 'Could not start.', !r.started);
    if (r.started) window.close();
  });
  $('govStopNow').onclick = guard(async () => {
    await bg({ type: 'govRunStop' });
    msg('Government job queue stopped.');
    await render();
  });
}

async function render() {
  const { linked, apiBase, build } = await bg<{ linked: boolean; apiBase: string; build?: string }>({ type: 'state' });
  const old = build !== __QWIKAPPLY_BUILD__;
  show('update', old);
  if (old) {
    show('unlinked', false);
    show('linked', false);
    return;
  }
  $<HTMLInputElement>('apiBase').value = apiBase;
  show('unlinked', !linked);
  show('linked', linked);
  show('unlink', linked);
  if (!linked) return;

  const { tasks } = await bg<{ tasks: Task[] }>({ type: 'tasks' });
  const tab = await activeTab().catch(() => null);
  await renderEasy(tab?.url);
  const connected = await chrome.permissions.contains({ origins: LINKEDIN_ORIGINS });
  show('liOff', !connected);
  show('liOn', connected);
  show('liControls', connected);
  if (connected) await renderDiscover().catch(() => show('discover', false)); // an app that is not updated yet has no such list
  else show('discover', false);
  if (connected) void bg({ type: 'linkedInSync' }).catch((e: Error) => msg(e.message, true));
  await renderSites().catch(() => $('siteBoxes').replaceChildren()); // the same
  await renderGovQueue().catch(() => show('govQueue', false));
  const stored = (await chrome.storage.local.get('activeTask')).activeTask as Task | undefined;
  current = (tab && tasks.find((t) => samePage(t.url, tab.url))) || (stored && tasks.find((t) => t.applicationId === stored.applicationId)) || null;

  show('current', !!current);
  if (current) {
    $('curTitle').textContent = current.jobTitle;
    $('curCompany').textContent = current.company;
  }

  waiting = tasks;
  const checks = tasks.filter((t) => t.checkUrl).length;
  show('checks', checks > 0);
  $('checksText').textContent = `${checks} ${checks === 1 ? 'form waits' : 'forms wait'} for a CAPTCHA. QwikApply opens them here one after another, fills them in and presses Submit. You do the CAPTCHA on each page.`;
  const wanted = (await chrome.storage.local.get(AUTO_FILL_KEY))[AUTO_FILL_KEY] === true;
  // A job on a site that was not there before needs the user's yes again.
  const on = wanted && (await chrome.permissions.contains({ origins: originsFor(tasks) }));
  show('auto', tasks.length > 0 && !on);
  show('autoState', on);

  const list = $('tasks');
  $('tasksCount').textContent = tasks.length ? `(${tasks.length})` : '';
  const paintTasks = () => {
    list.textContent = '';
    if (!tasks.length) {
      list.textContent = 'Nothing waiting. Jobs that need your login show up here.';
      show('tasksMore', false);
      return;
    }
    for (const t of tasks.slice(0, tasksShown)) {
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
    renderPager('tasksMore', tasks.length, tasksShown, TASKS_INITIAL, (next) => {
      tasksShown = next;
      paintTasks();
    });
  };
  paintTasks();
}

$('reload').onclick = () => chrome.runtime.reload();

$('govFill').onclick = guard(async () => {
  const tab = await activeTab();
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['govform.js'] });
  await chrome.tabs.sendMessage(tab.id, { type: 'qwik:gov' });
  window.close(); // the panel shows on the page
});

$('easyFill').onclick = guard(async () => {
  const tab = await activeTab();
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['easyapply.js'] });
  await chrome.tabs.sendMessage(tab.id, { type: 'qwik:easyapply' });
  window.close(); // progress shows on the page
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
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  await chrome.tabs.sendMessage(tab.id, { type: 'qwik:fill' });
  window.close(); // the review panel shows on the page
});

$('autoOn').onclick = guard(async () => {
  // Chrome asks the user which sites this may read; it has to be the first thing after the click.
  // Its question can close this popup, so the choice is saved alongside. Without the permission it does nothing.
  const asked = chrome.permissions.request({ origins: originsFor(waiting) });
  await chrome.storage.local.set({ [AUTO_FILL_KEY]: true });
  if (!(await asked)) {
    await chrome.storage.local.set({ [AUTO_FILL_KEY]: false });
    throw new Error('Chrome needs your permission for those sites. Nothing was turned on.');
  }
  msg('On. Open a job and it starts filling.');
  await render();
});

$('checksStart').onclick = guard(async () => {
  // Chrome's question has to be the first thing after the click. It can close this popup: then press the button again.
  const ok = await chrome.permissions.request({ origins: originsFor(waiting.flatMap((t) => (t.checkUrl ? [{ url: t.checkUrl }] : []))) });
  if (!ok) throw new Error('Chrome needs your permission for those sites. Nothing was opened.');
  await bg({ type: 'checksStart' });
  window.close();
});

$('autoOff').onclick = guard(async () => {
  await chrome.storage.local.set({ [AUTO_FILL_KEY]: false });
  msg('Off.');
  await render();
});

$('liConnect').onclick = guard(async () => {
  // Chrome's question can close this popup, so the background script opens LinkedIn and tells the app.
  void bg({ type: 'linkedInConnecting' }).catch(() => undefined);
  const ok = await chrome.permissions.request({ origins: LINKEDIN_ORIGINS });
  if (!ok) throw new Error('Chrome needs your permission for LinkedIn. Nothing was connected.');
  window.close();
});

$('liStartNow').onclick = guard(async () => {
  const btn = $<HTMLButtonElement>('liStartNow');
  const note = $('liNote');
  btn.disabled = true;
  btn.textContent = 'Starting…';
  try {
    const r = await bg<{ started: boolean; reason?: string }>({ type: 'autoStartNow' });
    const text = r.started ? 'Started LinkedIn auto-apply tab.' : r.reason || 'Could not start.';
    note.textContent = text;
    note.style.color = r.started ? 'var(--mut)' : '#dc2626';
    show('liNote', true);
    msg(text, !r.started);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Start auto-apply';
  }
});

$('liDisconnect').onclick = guard(async () => {
  await chrome.permissions.remove({ origins: LINKEDIN_ORIGINS });
  await bg({ type: 'linkedInState', state: 'off' });
  msg('Disconnected.');
  await render();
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

$('logins').onclick = guard(async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('vault.html') });
  window.close();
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
