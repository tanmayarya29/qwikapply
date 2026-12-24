/**
 * Fixture tests for the generic page-loop path: file-chooser guard, shadow-DOM queries, and
 * stamped (non-positional) selectors. Drives a local page with headless patchright chromium.
 */
import { createServer, Server } from 'http';
import { mkdtempSync, writeFileSync } from 'fs';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { chromium, Browser, BrowserContext, Page } from 'patchright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { armFileChooser, installDeepQuery, setChooserResume } from './browser-guards';
import { PageAnalyzerAgent } from '../agents/specialized/page-analyzer.agent';
import { FormFillerAgent, looksLikeFinalSubmit } from '../agents/specialized/form-filler.agent';

const PAGES: Record<string, string> = {
  '/upload': `<html><body>
    <label for="f" class="btn" style="padding:8px;border:1px solid #000">Browse</label>
    <input id="f" type="file" style="display:none">
    <button id="b" onclick="document.getElementById('f').click()">Choose resume</button>
    <input id="g" type="file">
  </body></html>`,
  '/shadow': `<html><body>
    <input name="plain" type="text">
    <div id="host"></div>
    <script>
      const root = document.getElementById('host').attachShadow({ mode: 'open' });
      root.innerHTML = '<label for="em">Work email</label><input id="em" type="email">';
    </script>
  </body></html>`,
  '/twins': `<html><body>
    <div><button onclick="window.clicked='first'">Go</button></div>
    <div><button onclick="window.clicked='second'">Go</button></div>
    <p><span><button onclick="window.clicked='third'">Go</button></span></p>
  </body></html>`,
  '/applybtn': `<html><body><form><button type="submit">Apply now</button></form></body></html>`,
};

let server: Server;
let base = '';
let browser: Browser;
let context: BrowserContext;
let page: Page;
let resumePath = '';

const llm = {
  generateJSON: async () => ({
    platform: 'custom', pageType: 'form', loginRequired: false, scenario: 'form',
    recommendedAction: 'fill_form', actionSelector: null, actionText: null, reasoning: '',
  }),
} as any;

beforeAll(async () => {
  server = createServer((req, res) => {
    const html = PAGES[(req.url ?? '').split('?')[0]];
    if (!html) { res.statusCode = 404; res.end('nf'); return; }
    res.setHeader('content-type', 'text/html');
    res.end(html);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  resumePath = path.join(mkdtempSync(path.join(os.tmpdir(), 'guards-')), 'resume.pdf');
  writeFileSync(resumePath, '%PDF-1.4 test');
  browser = await chromium.launch({ headless: true });
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
});

beforeEach(async () => {
  await context?.close();
  context = await browser.newContext();
  armFileChooser(context);
  await installDeepQuery(context);
  page = await context.newPage();
});

const filesOn = (sel: string) => page.locator(sel).evaluate((el: HTMLInputElement) => el.files?.length ?? 0);

describe('file chooser guard + upload path', () => {
  const filler = () =>
    new FormFillerAgent(llm, {} as any, {} as any, {
      armFileChooser,
      setChooserResume,
      humanDelay: async () => undefined,
    } as any, {} as any, {} as any);

  it('a styled label Browse button gets the resume via the guard (no hang)', async () => {
    await page.goto(`${base}/upload`);
    const res = await (filler() as any).uploadResume(page, 'label.btn', resumePath);
    expect(res).toBe('filled');
    expect(await filesOn('#f')).toBe(1);
  });

  it('a button that triggers a hidden input via JS gets the resume', async () => {
    await page.goto(`${base}/upload`);
    expect(await (filler() as any).uploadResume(page, '#b', resumePath)).toBe('filled');
    expect(await filesOn('#f')).toBe(1);
  });

  it('a real file input is set directly', async () => {
    await page.goto(`${base}/upload`);
    expect(await (filler() as any).uploadResume(page, '#g', resumePath)).toBe('filled');
    expect(await filesOn('#g')).toBe(1);
  });

  it('with no resume path, a stray Browse click is cancelled instead of hanging', async () => {
    await page.goto(`${base}/upload`);
    await page.locator('label.btn').click({ timeout: 3000 });
    await page.waitForTimeout(300);
    expect(await filesOn('#f')).toBe(0);
    await expect(page.evaluate(() => 1 + 1)).resolves.toBe(2);
  });
});

describe('shadow DOM queries', () => {
  it('finds a field inside an open shadow root, with its label', async () => {
    await page.goto(`${base}/shadow`);
    const a = await new PageAnalyzerAgent(llm).analyzePage(page);
    const email = a.fields.find((f) => f.type === 'email');
    expect(email?.label).toBe('Work email');
    expect(email?.selector).toMatch(/^\[data-qwikapply-target="qa-\d+"\]$/);
    await page.fill(email!.selector, 'a@b.co');
    expect(await page.locator(email!.selector).inputValue()).toBe('a@b.co');
  });

  it('degrades without throwing when the init script is absent', async () => {
    const bare = await browser.newContext();
    try {
      const p = await bare.newPage();
      await p.goto(`${base}/shadow`);
      const a = await new PageAnalyzerAgent(llm).analyzePage(p);
      expect(a.fields.some((f) => f.name === 'plain')).toBe(true);
      expect(a.fields.some((f) => f.type === 'email')).toBe(false);
    } finally {
      await bare.close();
    }
  });
});

describe('stamped selectors', () => {
  it('gives identical unlabeled buttons distinct selectors that each hit the right element', async () => {
    await page.goto(`${base}/twins`);
    const a = await new PageAnalyzerAgent(llm).analyzePage(page);
    expect(a.buttons.map((b) => b.text)).toEqual(['Go', 'Go', 'Go']);
    const sels = a.buttons.map((b) => b.selector);
    expect(new Set(sels).size).toBe(3);
    expect(sels.join(' ')).not.toMatch(/nth-of-type/);
    const want = ['first', 'second', 'third'];
    for (let i = 0; i < sels.length; i++) {
      await page.click(sels[i]);
      expect(await page.evaluate(() => (window as any).clicked, undefined, false)).toBe(want[i]);
    }
  });

  it('re-stamps on re-snapshot without duplicating stamps', async () => {
    await page.goto(`${base}/twins`);
    const agent = new PageAnalyzerAgent(llm);
    await agent.analyzePage(page);
    const b = await agent.analyzePage(page);
    expect(await page.locator('[data-qwikapply-target]').count()).toBe(3);
    await page.click(b.buttons[1].selector);
    expect(await page.evaluate(() => (window as any).clicked, undefined, false)).toBe('second');
  });

  it('does not treat an "Apply" button as the submit button', async () => {
    await page.goto(`${base}/applybtn`);
    const a = await new PageAnalyzerAgent(llm).analyzePage(page);
    expect(a.submitButton).toBeNull();
    expect(looksLikeFinalSubmit({ actionText: 'Apply now', submitButton: a.submitButton })).toBe(false);
  });
});
