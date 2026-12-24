/** A small notice in the corner of the page, with an optional button. */
export function banner(text: string, action?: { label: string; run: () => void }) {
  const id = 'qwikapply-banner';
  let host = document.getElementById(id);
  if (!host) {
    host = document.createElement('div');
    host.id = id;
    host.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;';
    const sr = host.attachShadow({ mode: 'open' });
    sr.innerHTML =
      '<style>.b{font:14px/1.45 system-ui,sans-serif;background:#111827;color:#f9fafb;padding:12px 14px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:320px}button{font:inherit;cursor:pointer;color:inherit}.x{float:right;margin-left:10px;background:none;border:0}.a{margin-top:8px;background:#fff;color:#111827;border:0;border-radius:6px;padding:6px 12px}.a[hidden]{display:none}</style><div class="b" role="status"><button class="x" aria-label="Close">x</button><div class="t"></div><button class="a" hidden></button></div>';
    sr.querySelector('.x')!.addEventListener('click', () => host!.remove());
    document.documentElement.appendChild(host);
  }
  host.shadowRoot!.querySelector('.t')!.textContent = text;
  const a = host.shadowRoot!.querySelector<HTMLButtonElement>('.a')!;
  a.hidden = !action;
  a.textContent = action?.label ?? '';
  a.onclick = action ? () => action.run() : null;
}
