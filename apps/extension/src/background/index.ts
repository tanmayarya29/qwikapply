import { BgRequest, BgResponse, DEFAULT_API_BASE, ResumeFile } from '../shared/types';
import { buildLinkBody } from '../shared/link';

const TOKEN_KEY = 'deviceToken';
const BASE_KEY = 'apiBase';

async function store() {
  const s = await chrome.storage.local.get([TOKEN_KEY, BASE_KEY]);
  return { token: (s[TOKEN_KEY] as string | undefined) ?? null, apiBase: ((s[BASE_KEY] as string | undefined) ?? DEFAULT_API_BASE).replace(/\/+$/, '') };
}

async function apiRaw(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<Response> {
  const { token, apiBase } = await store();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init.auth !== false) {
    if (!token) throw new Error('Not linked');
    headers.Authorization = `Device ${token}`;
  }
  const res = await fetch(`${apiBase}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 401 && init.auth !== false) {
    await chrome.storage.local.remove(TOKEN_KEY); // revoked from the web app
    throw new Error('This browser was unlinked. Link it again from QwikApply.');
  }
  return res;
}

async function api(path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}) {
  const res = await apiRaw(path, init);
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const m = json?.message;
    throw new Error(Array.isArray(m) ? m.join(', ') : m || `Request failed (${res.status})`);
  }
  return json;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function fetchResume(applicationId: string): Promise<ResumeFile | null> {
  const res = await apiRaw(`/extension/tasks/${encodeURIComponent(applicationId)}/resume`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Resume request failed (${res.status})`);
  const disp = res.headers.get('content-disposition') ?? '';
  const name = /filename="?([^";]+)"?/i.exec(disp)?.[1] ?? 'Resume.pdf';
  const buf = await res.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > 8 * 1024 * 1024) return null;
  return { name, type: res.headers.get('content-type')?.split(';')[0] || 'application/pdf', base64: toBase64(buf) };
}

async function handle(req: BgRequest): Promise<unknown> {
  switch (req.type) {
    case 'state': {
      const { token, apiBase } = await store();
      return { linked: !!token, apiBase };
    }
    case 'link': {
      const r = await api('/extension/devices', { method: 'POST', auth: false, body: buildLinkBody(req.code, req.consent) });
      await chrome.storage.local.set({ [TOKEN_KEY]: r.deviceToken });
      return { linked: true };
    }
    case 'unlink':
      await chrome.storage.local.remove([TOKEN_KEY, 'activeTask']);
      return { linked: false };
    case 'setApiBase':
      await chrome.storage.local.set({ [BASE_KEY]: req.apiBase.trim() || DEFAULT_API_BASE });
      return { ok: true };
    case 'tasks':
      return api('/extension/tasks');
    case 'easyStatus':
      return api('/extension/easy-apply');
    case 'easyStart':
      return api('/extension/easy-apply/start', { method: 'POST', body: { url: req.url, title: req.title, company: req.company } });
    case 'easyResult':
      return api(`/extension/easy-apply/${encodeURIComponent(req.applicationId)}/result`, {
        method: 'POST',
        body: { outcome: req.outcome, reason: req.reason },
      });
    case 'resumeFile':
      return fetchResume(req.applicationId);
    case 'answers':
      return api('/extension/answers', { method: 'POST', body: { url: req.url, fields: req.fields } });
    case 'saveJob':
      return api('/extension/save-job', { method: 'POST', body: { url: req.url, title: req.title, company: req.company } });
    case 'result':
      return api(`/extension/tasks/${encodeURIComponent(req.applicationId)}/result`, {
        method: 'POST',
        body: { outcome: req.outcome, pageUrl: req.pageUrl },
      });
  }
}

chrome.runtime.onMessage.addListener((msg: BgRequest, _sender: unknown, sendResponse: (r: BgResponse) => void) => {
  handle(msg).then(
    (data) => sendResponse({ ok: true, data }),
    (err: Error) => sendResponse({ ok: false, error: err.message }),
  );
  return true;
});
