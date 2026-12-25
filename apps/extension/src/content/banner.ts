export interface BannerAction {
  label: string;
  run: () => void;
}

/** A small notice in the corner of the page, with up to two buttons. */
export function banner(text: string, ...actions: BannerAction[]) {
  const id = 'qwikapply-banner';
  let host = document.getElementById(id);
  if (!host) {
    host = document.createElement('div');
    host.id = id;
    host.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;';
    const sr = host.attachShadow({ mode: 'open' });
    sr.innerHTML =
      '<style>.b{font:14px/1.45 system-ui,sans-serif;background:#111827;color:#f9fafb;padding:12px 14px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.3);max-width:320px}button{font:inherit;cursor:pointer;color:inherit}.x{float:right;margin-left:10px;background:none;border:0}.t{white-space:pre-line}.as{display:flex;flex-wrap:wrap;gap:8px}.a{margin-top:8px;border:1px solid #fff;border-radius:6px;padding:6px 12px;background:none}.a:first-child{background:#fff;color:#111827}</style><div class="b" role="status"><button class="x" aria-label="Close">x</button><div class="t"></div><div class="as"></div></div>';
    sr.querySelector('.x')!.addEventListener('click', () => host!.remove());
    document.documentElement.appendChild(host);
  }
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
