import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chromium, type Browser, type Page } from 'patchright';
import { FormFillerAgent } from './form-filler.agent';
import { PageAnalyzerAgent } from './page-analyzer.agent';

/** The filler against real controls in a real browser. The model is a stub: only the page and our rules decide. */
const YES_NO = (name: string) =>
  `<label><input type="radio" name="${name}" value="1"> Yes</label><label><input type="radio" name="${name}" value="0"> No</label>`;

const FORM = `<form onsubmit="window.sent = true; return false">
  <label for="fn">First name *</label><input id="fn" required>
  <label for="em">Email *</label><input id="em" type="email" required>
  <label for="cc">Country *</label>
  <select id="cc" required><option value="">Select...</option><option>Canada</option><option>India</option></select>
  <fieldset><legend>Are you willing to relocate? *</legend>${YES_NO('reloc')}</fieldset>
  <div role="radiogroup" aria-label="Can you work overlapping US hours? *">
    <div role="radio" aria-checked="false" onclick="this.setAttribute('aria-checked','true')">Yes</div>
    <div role="radio" aria-checked="false" onclick="this.setAttribute('aria-checked','true')">No</div>
  </div>
  <label for="yrs">Total years of professional experience *</label><input id="yrs" type="number" required>
  <label for="start">Earliest start date *</label><input id="start" type="date" required>
  <label for="city">Preferred office *</label>
  <input id="city" role="combobox" aria-autocomplete="list" aria-required="true" autocomplete="off">
  <ul id="list" role="listbox" hidden></ul>
  <label for="hp">Leave this field blank</label><input id="hp">
  <label for="g">Gender</label><select id="g"><option value="">Select...</option><option>Female</option><option>Male</option></select>
  EXTRA
  <button type="submit">Submit application</button>
</form>
<script>
  const input = document.getElementById('city'), list = document.getElementById('list');
  const all = ['Pune, India', 'Punta Arenas, Chile', 'Bengaluru, India'];
  input.addEventListener('input', () => {
    list.innerHTML = '';
    for (const c of all.filter((x) => x.toLowerCase().startsWith(input.value.toLowerCase()))) {
      const li = document.createElement('li');
      li.setAttribute('role', 'option'); li.textContent = c;
      li.onclick = () => { input.value = c; list.hidden = true; };
      list.append(li);
    }
    list.hidden = false;
  });
</script>`;

const classify = (over: object = {}) => ({
  platform: 'custom', pageType: 'form', loginRequired: false, scenario: 'form', recommendedAction: 'fill_form',
  actionSelector: null, actionText: null, reasoning: 'test', ...over,
});

let browser: Browser;
let page: Page;

beforeAll(async () => { browser = await chromium.launch({ headless: true }); }, 60_000);
afterAll(async () => { await browser?.close(); });
beforeEach(async () => { page = await (await browser.newContext()).newPage(); });

function setup(qa: { question: string; answer: string }[] = [], modelAnswers: object[] = [], pageKind: object = {}) {
  const llm = {
    generateJSON: vi.fn(async (task: string) => (task === 'field_decision' ? { answers: modelAnswers } : classify(pageKind))),
  };
  const prisma = {
    applicationProfile: {
      findUnique: async () => ({
        firstName: 'Asha', email: 'asha@example.com', country: 'India', willingToRelocate: false, yearsExperience: 6,
        earliestStartDate: new Date('2027-02-01T00:00:00Z'), extra: { lateHoursOk: true },
      }),
    },
    qAEntry: { findMany: async () => qa },
    resume: { findFirst: async () => ({ rawText: 'Built a payments platform in Rust', contentJson: {} }) },
  };
  const browserService = {
    humanDelay: async () => undefined,
    humanType: (p: Page, sel: string, text: string) => p.fill(sel, text),
  };
  const agent = new FormFillerAgent(llm as any, new PageAnalyzerAgent(llm as any), browserService as any, prisma as any, {} as any);
  const modelCalls = () => llm.generateJSON.mock.calls.filter((c: any[]) => c[0] === 'field_decision');
  return { agent, modelCalls };
}
const values = () =>
  page.evaluate(() => {
    const v = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
    return {
      fn: v('fn'), em: v('em'), cc: v('cc'), yrs: v('yrs'), start: v('start'), city: v('city'), hp: v('hp'), g: v('g'),
      reloc: (document.querySelector('[name=reloc]:checked') as HTMLInputElement | null)?.value ?? null,
      hours: [...document.querySelectorAll('[role=radio]')].map((e) => e.getAttribute('aria-checked')),
      sent: !!(window as any).sent,
    };
  }, undefined, false);
const OFFICE = [{ question: 'Preferred office', answer: 'Pune' }];

describe('filling a form', () => {
  it('fills every kind of control from the profile and saved answers, and leaves traps and personal questions alone', async () => {
    await page.setContent(FORM.replace('EXTRA', ''));
    const { agent, modelCalls } = setup(OFFICE);
    const res = await agent.fillPage(page, 'u1', 'Acme');
    expect(res.fieldsFailed).toEqual([]);
    expect(res.needsHuman).toEqual([]);
    expect(await values()).toMatchObject({
      fn: 'Asha', em: 'asha@example.com', cc: 'India', yrs: '6', start: '2027-02-01', city: 'Pune, India',
      hp: '', g: '', reloc: '0', hours: ['true', 'false'],
    });
    expect(modelCalls()).toHaveLength(0);
  }, 30_000);

  it.each([
    ['visa', `<fieldset><legend>Will you require visa sponsorship? *</legend>${YES_NO('visa')}</fieldset>`],
    ['a field known only by its name', '<input name="workAuthorization" required>'],
    ['terms', '<label><input type="checkbox" required> I agree to the terms and conditions</label>'],
  ])('a required question only the user may answer (%s) stops it before anything is typed', async (_k, extra) => {
    await page.setContent(FORM.replace('EXTRA', extra));
    const { agent, modelCalls } = setup([...OFFICE, { question: 'Will you require visa sponsorship?', answer: 'No' }]);
    const res = await agent.fillPage(page, 'u1', 'Acme');
    expect(res).toMatchObject({ needsInput: true, reason: 'user_only', submitted: false, fieldsFilled: 0 });
    expect(res.questions).toHaveLength(1);
    expect(await values()).toMatchObject({ fn: '', em: '', city: '', sent: false });
    expect(modelCalls()).toHaveLength(0);
  }, 30_000);

  it('asks the model once, keeps only answers it can back up, and hands the rest to the user without submitting', async () => {
    const extra = '<label for="a">Describe a hard project *</label><textarea id="a" required></textarea><label for="b">Favourite team size *</label><input id="b" required>';
    await page.setContent(FORM.replace('EXTRA', extra));
    const { agent, modelCalls } = setup(OFFICE);
    const keys: string[] = [];
    // The stub answers with the keys it was given, so the test does not depend on how fields are marked.
    (agent as any).llm.generateJSON.mockImplementation(async (task: string, _s: string, prompt: string) => {
      if (task !== 'field_decision') return classify();
      keys.push(...new Set(prompt.match(/qa-\d+/g) ?? []));
      const key = (k: string) => `[data-qwikapply-target="${k}"]`;
      return { answers: [
        { key: key(keys[0]), answer: 'I built a payments platform.', evidence: 'Built a payments platform in Rust' },
        { key: key(keys[1]), answer: 'Ten', evidence: 'led ten people at Google' },
      ] };
    });
    const res = await agent.fillPage(page, 'u1', 'Acme');
    expect(modelCalls()).toHaveLength(1);
    expect(keys).toHaveLength(2);
    expect(await page.inputValue('#a')).toBe('I built a payments platform.');
    expect(await page.inputValue('#b')).toBe('');
    expect(res.questions?.map((q) => q.question)).toEqual(['Favourite team size']);
    expect((await values()).sent).toBe(false);
  }, 30_000);

  it('an answer that is not in the list is asked, not guessed', async () => {
    await page.setContent(FORM.replace('EXTRA', ''));
    const { agent } = setup([{ question: 'Preferred office', answer: 'Pun' }]);
    const res = await agent.fillPage(page, 'u1', 'Acme');
    expect(res.questions?.map((q) => q.question)).toEqual(['Preferred office']);
  }, 30_000);
});

describe('starting an application', () => {
  it('clicks Apply, not the sign-in or save buttons, whatever the model suggests', async () => {
    await page.setContent(`<button onclick="window.hit='signin'">Sign in to apply</button><button onclick="window.hit='save'">Save job</button>
      <button onclick="window.hit='apply'">Apply for this job</button>`);
    const { agent } = setup([], [], { scenario: 'informational', recommendedAction: 'click_apply', actionText: 'Save job' });
    const beforeSubmit = vi.fn();
    await agent.fillPage(page, 'u1', 'Acme', { depth: 99, beforeSubmit } as any);
    expect(await page.evaluate(() => (window as any).hit, undefined, false)).toBe('apply');
    expect(beforeSubmit).not.toHaveBeenCalled();
  }, 30_000);
});
