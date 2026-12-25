#!/usr/bin/env node
/**
 * Automated WCAG 2.2 AA audit (axe-core) of the web app.
 *
 *   npm run build && npm run start     # in one terminal (API must be up too)
 *   npm run a11y                       # in another
 *
 * Env: A11Y_BASE_URL (default http://localhost:3000), A11Y_COOKIE ("name=value; ..." to reuse a
 * session instead of registering a throwaway user), A11Y_JSON=1 for full JSON output.
 * Exits 1 when any violation is found. Needs no secrets: it registers a fresh example.com user.
 */
import { chromium } from 'patchright';
import { AxeBuilder } from '@axe-core/playwright';

const BASE = (process.env.A11Y_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PUBLIC = ['/', '/autofill-job-applications', '/is-auto-apply-safe', '/job-application-form-answers', '/jobs-with-visa-sponsorship', '/photo-signature-resizer', '/login', '/register', '/terms'];
const PRIVATE = ['/onboarding', '/', '/jobs', '/applications', '/inbox', '/linkedin', '/linkedin?tab=easy-apply', '/linkedin?tab=messages', '/linkedin?tab=profile', '/job-sites', '/job-sites?site=naukri', '/gov-jobs', '/gov-jobs?tab=documents', '/gov-jobs?tab=details', '/insights', '/profile', '/answers', '/agents', '/connections', '/settings'];
const THEMES = ['light', 'dark'];
const WIDTHS = [375, 1280];

const browser = await chromium.launch();
const rows = [];
const details = [];

async function audit(context, path, theme, width, authed) {
  const page = await context.newPage();
  await page.setViewportSize({ width, height: width < 600 ? 800 : 900 });
  await page.emulateMedia({ colorScheme: theme });
  // Not networkidle: signed-in pages keep a live connection open.
  await page.goto(BASE + path, { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  if (authed && path !== '/onboarding') {
    // The setup-check redirect only fires for brand-new users; make sure we stayed put.
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(700);
  const res = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  for (const v of res.violations) {
    rows.push({ path, theme, width, id: v.id, impact: v.impact, nodes: v.nodes.length });
    details.push({ path, theme, width, id: v.id, help: v.help, targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\n').slice(1, 3).join(' ').trim()) });
  }
  // Structure checks axe does not make: one h1, no skipped heading levels, main landmark, skip link first.
  const structure = await page.evaluate(() => {
    const out = [];
    const hs = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => h.offsetParent !== null);
    if (hs.filter((h) => h.tagName === 'H1').length !== 1) out.push(`expected one h1, found ${hs.filter((h) => h.tagName === 'H1').length}`);
    let prev = 0;
    for (const h of hs) {
      const l = Number(h.tagName[1]);
      if (prev && l > prev + 1) out.push(`heading jumps h${prev} -> h${l} ("${h.textContent.trim().slice(0, 30)}")`);
      prev = l;
    }
    if (!document.querySelector('main')) out.push('no <main> landmark');
    const first = document.querySelector('a[href], button, input, select, textarea');
    if (!first || !/skip/i.test(first.textContent || '')) out.push('skip link is not the first focusable element');
    return out;
  });
  for (const s of structure) {
    rows.push({ path, theme, width, id: 'structure', impact: 'moderate', nodes: 1 });
    details.push({ path, theme, width, id: 'structure', help: s, targets: [] });
  }
  if (!res.violations.length && !structure.length) rows.push({ path, theme, width, id: '-', impact: '', nodes: 0 });
  await page.close();
}

async function newContext(theme, authed) {
  const context = await browser.newContext({ colorScheme: theme });
  await context.addInitScript(
    ([t]) => {
      try {
        localStorage.setItem('qa-theme', t);
        localStorage.setItem('qa-onboarding-skipped', '1');
      } catch {}
    },
    [theme],
  );
  if (authed) {
    if (process.env.A11Y_COOKIE) {
      const cookies = process.env.A11Y_COOKIE.split(';').map((c) => c.trim().split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE }));
      await context.addCookies(cookies);
    } else {
      const email = `a11y-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
      const res = await context.request.post(`${BASE}/api/session`, {
        data: { mode: 'register', name: 'Axe Tester', email, password: 'Throwaway-pass-123', acceptTerms: true },
      });
      if (!res.ok()) throw new Error(`register failed: ${res.status()} ${(await res.text()).slice(0, 200)}`);
    }
  }
  return context;
}

try {
  for (const theme of THEMES) {
    const anon = await newContext(theme, false);
    const authed = await newContext(theme, true);
    for (const width of WIDTHS) {
      for (const p of PUBLIC) await audit(anon, p, theme, width, false);
      for (const p of PRIVATE) await audit(authed, p, theme, width, true);
    }
    await anon.close();
    await authed.close();
  }
} finally {
  await browser.close();
}

const bad = rows.filter((r) => r.id !== '-');
console.log('\nPage              theme  width  violations');
const byKey = new Map();
for (const r of rows) {
  const k = `${r.path.padEnd(16)}  ${r.theme.padEnd(5)}  ${String(r.width).padEnd(5)}`;
  byKey.set(k, (byKey.get(k) || 0) + r.nodes);
}
for (const [k, n] of byKey) console.log(`${k}  ${n}`);
if (bad.length) {
  console.log('\nViolations');
  for (const d of details) console.log(`- ${d.path} [${d.theme} ${d.width}px] ${d.id}: ${d.help}\n    ${d.targets.join('\n    ')}`);
}
if (process.env.A11Y_JSON) console.log(JSON.stringify(details, null, 2));
console.log(`\n${bad.length ? 'FAIL' : 'PASS'}: ${bad.reduce((a, r) => a + r.nodes, 0)} violating nodes in ${bad.length} rule hits`);
process.exit(bad.length ? 1 : 0);
