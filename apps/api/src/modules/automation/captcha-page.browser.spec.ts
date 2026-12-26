import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { captchaPicture, enterCaptchaAnswer, loadedCaptcha, readCaptcha } from './captcha-page';

/** Made-up checks on a made-up page, built like the ones application forms show. Nothing goes online. */
let browser: Browser;
let page: Page;
beforeAll(async () => {
  browser = await chromium.launch({ args: ['--no-sandbox'] });
});
afterAll(() => browser.close());
beforeEach(async () => {
  page = await (await browser.newContext()).newPage();
  return () => page.context().close();
});

const DOT = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
async function show(frame: string) {
  await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: route.request().url().includes('hcaptcha.com') ? frame : '<iframe src="https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html" width="400" height="500"></iframe>' }));
  await page.goto('https://form.example/apply');
}
const tiles = (style: string) => Array.from({ length: 9 }, () => `<div class="task" style="float:left;width:110px;height:110px"><div class="image" style="width:100px;height:100px;${style}"></div></div>`).join('');

describe('a check that is still loading', () => {
  it('is read once its tiles and their pictures are there', async () => {
    await show(`<div class="prompt-text"></div><div class="task-grid" style="width:340px"></div><script>
      setTimeout(() => { document.querySelector('.prompt-text').textContent = 'Select every boat'; document.querySelector('.task-grid').innerHTML = ${JSON.stringify(tiles(''))}; }, 1000);
      setTimeout(() => document.querySelectorAll('.image').forEach((i) => { i.style.backgroundImage = 'url(${DOT})'; }), 2000);
    </script>`);
    expect((await readCaptcha(page))?.kind).toBe('unsupported');
    expect(await loadedCaptcha(page)).toMatchObject({ kind: 'squares', prompt: 'Select every boat', columns: 3, count: 9, loading: false });
    expect(await captchaPicture(page)).not.toBeNull();
  }, 20_000);

  it('waits for the drawing, and takes "move it into" as a drag', async () => {
    await show(`<div class="prompt-text">Move the key into the lock with its shape</div><canvas width="360" height="300"></canvas><script>
      setTimeout(() => { const c = document.querySelector('canvas').getContext('2d'); c.fillRect(20, 20, 60, 60); }, 1500);
    </script>`);
    expect(await readCaptcha(page)).toMatchObject({ kind: 'drags', loading: true });
    expect(await loadedCaptcha(page)).toMatchObject({ kind: 'drags', loading: false });
  }, 20_000);
});

describe('a check in a frame inside a screen-sized one, as on Lever forms', () => {
  const inner = (hash: string, size: string) => `<iframe src="https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html#frame=${hash}" style="position:absolute;left:300px;top:150px;${size}"></iframe>`;
  const outer = (visibility: string) => `<iframe id="outer" src="https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha-enclave.html#frame=enclave" style="position:fixed;inset:0;width:100vw;height:100vh;border:0;visibility:${visibility}"></iframe>`;
  async function nested(visibility: string) {
    const body = (url: string) => {
      if (url.includes('enclave')) return inner('checkbox-invisible', 'width:0;height:0') + inner('challenge', 'width:400px;height:500px');
      if (url.includes('hcaptcha.html')) return `<div class="prompt-text">Select every boat</div><div class="task-grid" style="width:340px">${tiles(`background-image:url(${DOT})`)}</div><div class="button-submit" style="clear:both">Verify</div><script>
        window.pressed = []; document.querySelectorAll('.task, .button-submit').forEach((e, i) => { e.onclick = () => window.pressed.push(i); });</script>`;
      return outer(visibility);
    };
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: body(route.request().url()) }));
    await page.goto('https://form.example/apply');
  }

  it('is read, shown without the form around it, and gets exactly the presses of the user', async () => {
    await nested('visible');
    expect(await loadedCaptcha(page)).toMatchObject({ kind: 'squares', prompt: 'Select every boat', columns: 3, count: 9 });
    const png = await captchaPicture(page);
    expect(png!.readUInt32BE(16)).toBeLessThan(420); // the width of the check, not of the screen
    expect(await enterCaptchaAnswer(page, { squares: [2, 6] })).toBe(true);
    const frame = page.frames().find((f) => f.url().endsWith('frame=challenge'))!;
    expect(await frame.evaluate(() => (window as any).pressed)).toEqual([2, 6, 9]);
  }, 20_000);

  it('is not there while the outer frame is hidden', async () => {
    await nested('hidden');
    expect(await readCaptcha(page)).toBeNull();
  });
});
