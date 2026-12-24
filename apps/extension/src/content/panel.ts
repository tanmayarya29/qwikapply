/** The review panel beside the form: what was filled, what is left, and the user's choice to send it. */
export interface PanelItem {
  label: string;
  value?: string;
  /** Brings the field into view. */
  show?: () => void;
}

export interface PanelView {
  status: string;
  groups: { title: string; items: PanelItem[]; tone?: 'ask' }[];
  note?: string;
  actions: { label: string; run: () => void; primary?: boolean; disabled?: boolean }[];
}

const CSS = `
:host{all:initial}
.p{position:fixed;z-index:2147483647;right:16px;bottom:16px;width:340px;max-width:calc(100vw - 32px);max-height:min(560px,calc(100vh - 32px));display:flex;flex-direction:column;box-sizing:border-box;font:14px/1.45 system-ui,sans-serif;color:#111827;background:#fff;border:1px solid #c7cbd4;border-radius:12px;box-shadow:0 8px 28px rgba(17,24,39,.22)}
header{display:flex;align-items:center;justify-content:space-between;padding:12px 14px 4px}
b{font-weight:600}.body{overflow:auto;padding:0 14px}.status{margin:4px 0 10px}
h3{font-size:13px;font-weight:600;margin:12px 0 4px}.ask h3{color:#8a4b00}
ul{list-style:none;margin:0;padding:0}li{padding:5px 0;border-top:1px solid #eceef2}
.l{color:#4b5563;font-size:12.5px}.v{overflow-wrap:anywhere}
button{font:inherit;cursor:pointer;border-radius:8px;border:1px solid #c7cbd4;background:#fff;color:#111827;padding:7px 12px}
button:focus-visible{outline:2px solid #4338ca;outline-offset:2px}button:disabled{opacity:.55;cursor:default}
.go{border:0;background:none;padding:0;text-align:left;width:100%;border-radius:4px}.go:hover .l{text-decoration:underline}
.x{border:0;padding:2px 8px}.pri{background:#4338ca;border-color:#4338ca;color:#fff}
footer{padding:10px 14px 14px}.note{color:#4b5563;font-size:12.5px;margin:0 0 8px}.acts{display:flex;gap:8px;flex-wrap:wrap}`;

/**
 * Closed shadow root and trusted events only, so scripts on the page can neither read the panel nor press its buttons.
 * All page text is set as plain text.
 */
export function createPanel(doc: Document = document) {
  const host = doc.createElement('div');
  host.setAttribute('data-qwikapply-panel', '');
  const root = host.attachShadow({ mode: 'closed' });
  const style = doc.createElement('style');
  style.textContent = CSS;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const onUser = (b: HTMLElement, run: () => void) => b.addEventListener('click', (e) => e.isTrusted && run());

  const box = el('section', 'p');
  box.setAttribute('aria-label', 'QwikApply');
  const head = el('header');
  const close = el('button', 'x', 'Close');
  onUser(close, () => host.remove());
  head.append(el('b', '', 'QwikApply'), close);
  const body = el('div', 'body');
  const status = el('p', 'status');
  status.setAttribute('role', 'status');
  const lists = el('div');
  body.append(status, lists);
  const foot = el('footer');
  box.append(head, body, foot);
  root.append(style, box);

  let last = '';
  return {
    host,
    render(view: PanelView) {
      if (!host.isConnected && !last) doc.documentElement.append(host);
      const now = JSON.stringify(view);
      if (now === last) return; // unchanged: keep focus and scroll where they are
      last = now;
      if (status.textContent !== view.status) status.textContent = view.status;
      lists.replaceChildren(
        ...view.groups.filter((g) => g.items.length).map((g) => {
          const sec = el('div', g.tone ?? '');
          const ul = el('ul');
          for (const it of g.items) {
            const li = el('li');
            const inner = it.show ? el('button', 'go') : el('div');
            if (it.show) onUser(inner, it.show);
            inner.append(el('div', 'l', it.label));
            if (it.value) inner.append(el('div', 'v', it.value));
            li.append(inner);
            ul.append(li);
          }
          sec.append(el('h3', '', g.title), ul);
          return sec;
        }),
      );
      foot.replaceChildren();
      if (view.note) foot.append(el('p', 'note', view.note));
      const acts = el('div', 'acts');
      for (const a of view.actions) {
        const b = el('button', a.primary ? 'pri' : '', a.label);
        b.disabled = !!a.disabled;
        onUser(b, a.run);
        acts.append(b);
      }
      foot.append(acts);
      foot.hidden = !view.note && !view.actions.length;
    },
    /** Puts the panel back after the user closed it, on their next request. */
    reopen() {
      last = '';
      doc.documentElement.append(host);
    },
  };
}
export type Panel = ReturnType<typeof createPanel>;
