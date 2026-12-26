export interface BannerAction {
  label: string;
  run: () => void;
}

declare global {
  interface Window {
    /** Shared by our scripts on the page, which are separate bundles. */
    __qwikapplyBanner?: { host: HTMLElement; timer: ReturnType<typeof setInterval> };
  }
}

/** An open modal dialog covers the page and takes every click, so the notice has to sit inside it while it is open. */
function place(host: HTMLElement) {
  const home = Array.from(document.querySelectorAll('dialog[open]')).pop() ?? document.documentElement;
  if (host.parentNode === home) return;
  home.appendChild(host);
  try {
    host.showPopover?.(); // out of the dialog's own box, so its edges do not cut the notice off
  } catch {
    /* it still shows, only within the dialog */
  }
}

function create(): HTMLElement {
  const host = document.createElement('div');
  host.id = 'qwikapply-banner';
  host.setAttribute('popover', 'manual');
  host.style.cssText =
    'display:block;position:fixed;z-index:2147483647;inset:auto 16px 16px auto;margin:0;padding:0;border:0;background:none;overflow:visible;width:auto;height:auto;';
  const sr = host.attachShadow({ mode: 'open' });
  sr.innerHTML =
    '<style>.b{font:14px/1.45 system-ui,sans-serif;background:#111827;color:#f9fafb;padding:12px 14px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:320px}button{font:inherit;cursor:pointer;color:inherit}.x{float:right;margin-left:10px;background:none;border:0}.t{white-space:pre-line}.as{display:flex;flex-wrap:wrap;gap:8px}.a{margin-top:8px;border:1px solid #fff;border-radius:6px;padding:6px 12px;background:none}.a:first-child{background:#fff;color:#111827}</style><div class="b" role="status"><button class="x" aria-label="Close">x</button><div class="t"></div><div class="as"></div></div>';
  sr.querySelector('.x')!.addEventListener('click', closeBanner);
  // Our own clicks are not the dialog's business: some close when they see one.
  for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) host.addEventListener(type, (e) => e.stopPropagation());
  return host;
}

export function closeBanner() {
  const shown = window.__qwikapplyBanner;
  if (!shown) return;
  clearInterval(shown.timer);
  shown.host.remove();
  window.__qwikapplyBanner = undefined;
}

/** A small notice in the corner of the page, with up to two buttons. */
export function banner(text: string, ...actions: BannerAction[]) {
  if (!window.__qwikapplyBanner) {
    const host = create();
    window.__qwikapplyBanner = { host, timer: setInterval(() => place(host), 300) };
  }
  const { host } = window.__qwikapplyBanner;
  place(host);
  host.shadowRoot!.querySelector('.t')!.textContent = text;
  host.shadowRoot!.querySelector('.as')!.replaceChildren(
    ...actions.map(({ label, run }) => {
      const b = document.createElement('button');
      b.className = 'a';
      b.textContent = label;
      b.onclick = () => run();
      return b;
    }),
  );
}
