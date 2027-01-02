/**
 * Measures how the app handles human checks, on practice forms served from this computer with the test keys the vendors
 * publish for this purpose. Nothing is solved and no real form is opened. Run: npm run -s captcha:practice -- [rounds]
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Page } from 'playwright';
import { readCaptcha } from '../src/modules/automation/captcha-page';
import { detectCaptchaChallenge } from '../src/modules/automation/page-checks';

interface Practice { name: string; script: string; box: string; token: string; checkbox?: string; passes: boolean }
const turnstile = (name: string, key: string, passes: boolean): Practice => ({ name: `Turnstile, ${name}`, script: 'https://challenges.cloudflare.com/turnstile/v0/api.js', box: `<div class="cf-turnstile" data-sitekey="${key}"></div>`, token: 'cf-turnstile-response', passes });
const FORMS: Practice[] = [
  turnstile('passes by itself', '1x00000000000000000000AA', true),
  turnstile('always refuses', '2x00000000000000000000AB', false),
  { name: 'hCaptcha, tick the box', script: 'https://js.hcaptcha.com/1/api.js', box: '<div class="h-captcha" data-sitekey="10000000-ffff-ffff-ffff-000000000001"></div>', token: 'h-captcha-response', checkbox: '#checkbox', passes: true },
  { name: 'reCAPTCHA v2, tick the box', script: 'https://www.google.com/recaptcha/api.js', box: '<div class="g-recaptcha" data-sitekey="6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI"></div>', token: 'g-recaptcha-response', checkbox: '#recaptcha-anchor', passes: true },
];

/** Turnstile hides its frame from the page's own elements, but not from the browser. */
const VENDOR = /challenges\.cloudflare\.com|hcaptcha\.com|google\.com\/recaptcha/;

const answered = (page: Page, token: string) => page.evaluate((t) => [...document.querySelectorAll<HTMLInputElement>(`[name="${t}"]`)].some((e) => !!e.value), token);

async function until(what: () => Promise<boolean>, ms: number): Promise<number | null> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await what().catch(() => false)) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

async function main() {
  const rounds = Math.min(Number(process.argv[2]) || 3, 20);
  const server = createServer((req, res) => {
    const f = FORMS[Number(new URL(req.url!, 'http://localhost').searchParams.get('form'))];
    res.setHeader('content-type', 'text/html');
    res.end(f ? `<!doctype html><title>Practice</title><form><input name="email"><script src="${f.script}" async defer></script>${f.box}<button>Submit</button></form>` : '');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const browser = await chromium.launch();
  const seconds = (all: number[]) => (all.length ? `${(all.sort((a, b) => a - b)[Math.floor(all.length / 2)] / 1000).toFixed(1)} s` : '-');
  const rows: Record<string, unknown>[] = [];
  try {
    for (const [i, form] of FORMS.entries()) {
      const shown: number[] = [];
      const done: number[] = [];
      let right = 0;
      for (let n = 0; n < rounds; n++) {
        const page = await (await browser.newContext()).newPage();
        await page.goto(`http://localhost:${port}/?form=${i}`);
        const drawn = await until(async () => page.frames().some((f) => VENDOR.test(f.url())), 15_000);
        if (drawn !== null) shown.push(drawn);
        if (form.checkbox) {
          for (const frame of page.frames()) await frame.locator(form.checkbox).first().click({ timeout: 3_000 }).catch(() => undefined);
        }
        const passed = await until(() => answered(page, form.token), form.passes ? 15_000 : 5_000);
        if (passed !== null) done.push(passed);
        // A check that has been answered must not be taken for one that waits for the user.
        const puzzle = (await detectCaptchaChallenge(page)) && !!(await readCaptcha(page));
        if (drawn !== null && (passed !== null) === form.passes && !(form.passes && puzzle)) right++;
        await page.context().close();
      }
      rows.push({ check: form.name, rounds, 'as expected': `${right} of ${rounds}`, 'check appears': seconds(shown), 'answer accepted': seconds(done) });
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.table(rows);
}

void main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
