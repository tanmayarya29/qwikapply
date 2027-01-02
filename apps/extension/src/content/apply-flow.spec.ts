import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlow } from './apply-flow';
import { embeddedForm, findApplicationForm, findSend, findUserForm, humanCheckOpen, isSent, readJob } from './page';
import type { PanelView } from './panel';

const FORM = `
  <h1>Backend Engineer</h1>
  <form id="f" novalidate>
    <label for="fn">First name *</label><input id="fn" name="first_name" required>
    <label for="em">Email *</label><input id="em" name="email" type="email" required>
    <label for="visa">Will you need visa sponsorship? *</label>
    <select id="visa" name="visa" required><option value="">Choose</option><option>Yes</option><option>No</option></select>
    <label for="why">Why us? *</label><textarea id="why" name="why" required></textarea>
    <button type="button" id="send">Submit application</button>
  </form>`;

let views: PanelView[];
let api: any;
const last = () => views[views.length - 1];
const act = (label: string) => last().actions.find((a) => a.label === label);
const group = (t: string) => last().groups.find((g) => g.title === t)?.items.map((i) => i.label) ?? [];

// Ticks run only when the test says so.
let wake: (() => void)[] = [];
const tick = async (n = 1) => {
  for (let i = 0; i < n; i++) {
    const now = wake;
    wake = [];
    now.forEach((f) => f());
    for (let k = 0; k < 20; k++) await Promise.resolve();
  }
};
const settle = async () => { for (let k = 0; k < 60; k++) await Promise.resolve(); };

function flow(maySubmit = true, html = FORM, round?: any) {
  document.body.innerHTML = html;
  views = [];
  wake = [];
  const known: Record<string, string> = { first_name: 'Asha', email: 'asha@example.com', visa: 'No' };
  api = {
    start: vi.fn(async () => ({ applicationId: 'a1', maySubmit, fillOnlyReason: maySubmit ? null : 'QwikApply only fills on this site.' })),
    answers: vi.fn(async (_u: string, fields: any[]) => fields.map((f) => ({ key: f.key, value: known[f.key] ?? null, source: null, userOnly: f.key === 'visa' }))),
    resume: vi.fn(async () => null),
    claimSubmit: vi.fn(async () => ({ ok: true })),
    report: vi.fn(async () => ({ ok: true })),
    check: vi.fn(async () => ({ ok: true })),
    saveAnswers: vi.fn(async (a: unknown[]) => ({ saved: a.length })),
  };
  const openTab = vi.fn();
  const f = createFlow({ doc: document, api, render: (v) => views.push(v), openTab, round, replySeconds: 5, sleep: () => new Promise<void>((r) => wake.push(r)) });
  return { ...f, openTab };
}
const $ = <T extends HTMLElement>(s: string) => document.querySelector(s) as T;
beforeEach(() => { document.head.innerHTML = ''; document.title = ''; });

describe('filling a page', () => {
  it('fills what the profile knows, leaves the visa question to the user, and shows both', async () => {
    const f = flow();
    await f.fill();
    await settle();
    expect($<HTMLInputElement>('#fn').value).toBe('Asha');
    // Even if the server sent a value, a question only the user may answer stays empty.
    expect($<HTMLSelectElement>('#visa').value).toBe('');
    expect(group('Only you can answer these')).toEqual(['Will you need visa sponsorship?']);
    expect(group('Needs your answer')).toEqual(['Why us?']);
    expect(last().groups.find((g) => g.title === 'Filled')!.items.map((i) => [i.label, i.value])).toEqual([['First name', 'Asha'], ['Email', 'asha@example.com']]);
    expect(act('Submit for me')!.disabled).toBe(true);
    expect(api.start).toHaveBeenCalledWith(expect.objectContaining({ title: 'Backend Engineer' }));
  });

  it('offers to keep what the user typed, but not answers that are theirs alone or about this company', async () => {
    const f = flow(true, FORM.replace('<label for="why">', '<label for="np">Notice period? *</label><input id="np" name="np" required><label for="why">'));
    await f.fill();
    await settle();
    expect(last().actions.some((a) => /next time/.test(a.label))).toBe(false);
    $<HTMLInputElement>('#np').value = '30 days';
    $<HTMLTextAreaElement>('#why').value = 'I like it';
    $<HTMLSelectElement>('#visa').value = 'No';
    await tick();
    expect(api.saveAnswers).not.toHaveBeenCalled(); // only when asked
    act('Save my answer for next time')!.run();
    await settle();
    expect(api.saveAnswers).toHaveBeenCalledWith([{ key: 'np', question: 'Notice period?', answer: '30 days' }]);
    expect(act('Save my answer for next time')).toBeUndefined();
  });

  it('never offers to submit where the site is fill only', async () => {
    const f = flow(false);
    await f.fill();
    await settle();
    expect(act('Submit for me')).toBeUndefined();
    expect(last().note).toContain('only fills');
  });

  it('stops at sign-in pages, and does not take a search box for a form', async () => {
    const f = flow(true, '<form><input name="email"><input type="password" name="p"><button>Sign in</button></form>');
    await f.fill();
    expect(last().status).toMatch(/Sign in or create the account/);
    document.body.innerHTML = '<form><input name="q" aria-label="Search jobs"></form>';
    await f.fill();
    expect(last().status).toMatch(/no application form/);
    expect(api.start).not.toHaveBeenCalled();
  });

  it('offers a framed hiring-site form in its own tab, for known sites only', async () => {
    const f = flow(true, '<iframe src="https://boards.greenhouse.io/embed/job_app?for=acme&token=1"></iframe>');
    await f.fill();
    act('Open the form')!.run();
    expect(f.openTab).toHaveBeenCalledWith('https://boards.greenhouse.io/embed/job_app?for=acme&token=1');
    document.body.innerHTML = '<iframe src="https://boards.greenhouse.io.evil.com/x"></iframe>';
    expect(embeddedForm(document)).toBeNull();
  });
});

describe('sending', () => {
  async function ready() {
    const f = flow();
    const clicks = vi.fn();
    $('#send').addEventListener('click', clicks);
    await f.fill();
    await settle();
    $<HTMLSelectElement>('#visa').value = 'No';
    $<HTMLTextAreaElement>('#why').value = 'Because.';
    await tick();
    return { f, clicks };
  }

  it('presses Submit once, only after the user says so, and records it when the site confirms', async () => {
    const { clicks } = await ready();
    await tick(5);
    expect(clicks).not.toHaveBeenCalled();
    expect(act('Submit for me')!.disabled).toBe(false);
    const press = act('Submit for me')!.run;
    press();
    press(); // a double click
    await settle();
    expect(api.claimSubmit).toHaveBeenCalledTimes(1);
    expect(clicks).toHaveBeenCalledTimes(1);
    document.body.innerHTML = '<h1>Thank you for applying</h1>';
    await tick(2);
    expect(api.report).toHaveBeenCalledWith('a1', 'submitted', expect.any(String));
    expect(last().status).toMatch(/recorded/);
  });

  it('does not press anything when the server refuses the attempt', async () => {
    const { clicks } = await ready();
    api.claimSubmit.mockRejectedValue(new Error('This application was already sent, or may have been.'));
    act('Submit for me')!.run();
    await settle();
    await tick();
    expect(clicks).not.toHaveBeenCalled();
    expect(last().status).toContain('already sent');
  });

  it('checks the page again at the moment of the press', async () => {
    const { clicks } = await ready();
    const { run } = act('Submit for me')!;
    $<HTMLTextAreaElement>('#why').value = '';
    run();
    await settle();
    expect(api.claimSubmit).not.toHaveBeenCalled();
    expect(clicks).not.toHaveBeenCalled();
  });

  it('says so when the site refuses the form, and when nothing confirms it', async () => {
    await ready();
    act('Submit for me')!.run();
    await settle();
    $('#em').setAttribute('aria-invalid', 'true');
    await tick(4);
    expect(api.report).toHaveBeenLastCalledWith('a1', 'not_sent', expect.any(String));

    const b = await ready();
    act('Submit for me')!.run();
    await settle();
    await tick(8);
    expect(api.report).toHaveBeenLastCalledWith('a1', 'unconfirmed', expect.any(String));
    expect(b.clicks).toHaveBeenCalledTimes(1);
    expect(last().status).toMatch(/no confirmation/);
  });

  it('records an application the user sends on the site', async () => {
    const f = flow(false);
    await f.fill();
    await settle();
    document.body.innerHTML = '<p>Your application has been submitted.</p>';
    await tick(2);
    expect(api.report).toHaveBeenCalledWith('a1', 'submitted', expect.any(String));
  });
});

describe('reading the page', () => {
  it('takes the job from structured data, else from the title', () => {
    document.head.innerHTML = '<script type="application/ld+json">{"@type":"JobPosting","title":"SRE","hiringOrganization":{"name":"Acme"}}</script>';
    expect(readJob(document)).toEqual({ title: 'SRE', company: 'Acme' });
    document.head.innerHTML = '<title>Job Application for Data Engineer at Fernhill Labs</title>';
    document.body.innerHTML = '<h1>Data Engineer</h1>';
    expect(readJob(document)).toEqual({ title: 'Data Engineer', company: 'Fernhill Labs' });
  });

  it('finds the send button only when it is the last step and unambiguous', () => {
    const f = (b: string) => { document.body.innerHTML = `<form><input name="email"><input name="a"><input name="b">${b}</form>`; return findSend(findApplicationForm(document)!); };
    expect(f('<button>Submit application</button>')).not.toBeNull();
    expect(f('<button>Apply</button>')).not.toBeNull();
    expect(f('<button>Apply with LinkedIn</button>')).toBeNull();
    expect(f('<button>Next</button><button>Submit</button>')).toBeNull();
    expect(f('<button>Submit</button><button>Submit application</button>')).toBeNull();
    expect(f('<button disabled>Submit</button>')).toBeNull();
  });

  it('nothing counts as sent while the form is open', () => {
    document.body.innerHTML = `<p>Once your application is submitted we reply in a week.</p>${FORM}`;
    expect(isSent(document)).toBe(false);
  });

  it('sees a tick-box human check, not an invisible badge', () => {
    const box = { width: 304, height: 78, bottom: 100, right: 400, top: 0, left: 0, x: 0, y: 0, toJSON: () => '' };
    const f = (src: string) => { document.body.innerHTML = `<iframe src="${src}"></iframe>`; $('iframe').getBoundingClientRect = () => box as DOMRect; return humanCheckOpen(document); };
    expect(f('https://www.google.com/recaptcha/api2/anchor?k=1&size=normal')).toBe(true);
    expect(f('https://www.google.com/recaptcha/api2/anchor?k=1&size=invisible')).toBe(false);
    expect(f('https://www.google.com/recaptcha/api2/bframe?k=1')).toBe(false); // hidden puzzles are small or off screen
  });

  it('detects Rippling-style React forms with generated ids, placeholder/data-testid/email type, and nested resume dropzones', () => {
    document.body.innerHTML = `<form>
      <div><div>First name</div><input id=":r1:" placeholder="First name"></div>
      <div><input id=":r2:" type="email"></div>
      <div><input id=":r3:" data-testid="input-location"></div>
    </form>`;
    expect(findApplicationForm(document)).not.toBeNull();

    document.body.innerHTML = `<form>
      <section><span>Resume</span><div><div><div><div><input type="file" id=":r9:"></div></div></div></div></section>
    </form>`;
    expect(findApplicationForm(document)).not.toBeNull();
  });

  it('recognizes embedded Rippling ATS iframes', () => {
    document.body.innerHTML = '<iframe src="https://ats.rippling.com/acme/jobs/123/apply"></iframe>';
    expect(embeddedForm(document)).toBe('https://ats.rippling.com/acme/jobs/123/apply');
    document.body.innerHTML = '<iframe src="https://acme.myworkdayjobs.com/en-US/careers/job/123"></iframe>';
    expect(embeddedForm(document)).toBe('https://acme.myworkdayjobs.com/en-US/careers/job/123');
    document.body.innerHTML = '<iframe src="https://acme.bamboohr.com/careers/42"></iframe>';
    expect(embeddedForm(document)).toBe('https://acme.bamboohr.com/careers/42');
  });

  it('findUserForm catches multi-step and custom forms while ignoring standalone search boxes', () => {
    document.body.innerHTML = '<form><input type="search" placeholder="Search jobs"></form>';
    expect(findUserForm(document)).toBeNull();
    document.body.innerHTML = '<form><input id="years" placeholder="Years of Go"><input id="city" placeholder="City"></form>';
    expect(findApplicationForm(document)).toBeNull();
    expect(findUserForm(document)).not.toBeNull();
  });
});

describe('a round of waiting checks', () => {
  const DONE = FORM.replace(/<label for="visa">[\s\S]*<\/textarea>/, '<label for="ph">Phone</label><input id="ph" name="phone" type="tel"><label for="cv">Resume</label><input id="cv" type="file" name="resume">');
  const CHECK = '<iframe id="c" src="https://www.google.com/recaptcha/api2/anchor?k=1"></iframe>';
  const round = () => ({ applicationId: 'a1', left: 2, skip: vi.fn(async () => undefined), stop: vi.fn(async () => undefined) });
  const openCheck = () => {
    const c = $('#c');
    c.getBoundingClientRect = () => ({ width: 300, height: 74, bottom: 100, right: 300, top: 1, left: 1 }) as DOMRect;
    c.getClientRects = () => [{}] as any;
    Object.defineProperty(c, 'offsetParent', { value: document.body });
  };
  const run = async (f: { fill: () => Promise<unknown> }) => { void f.fill(); await settle(); };

  it('waits for the user to do the check, then sends the complete form by itself, once', async () => {
    const f = flow(true, DONE.replace('</form>', `<textarea name="g-recaptcha-response" hidden></textarea></form>${CHECK}`), round());
    openCheck();
    const clicked = vi.fn();
    $('#send').addEventListener('click', clicked);
    await run(f);
    await tick(8);
    expect(last().status).toMatch(/Please do it yourself. QwikApply then sends the form/);
    expect(clicked).not.toHaveBeenCalled();
    $<HTMLTextAreaElement>('[name="g-recaptcha-response"]').value = 'done by the user';
    await tick(20);
    expect(api.claimSubmit).toHaveBeenCalledTimes(1);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(api.check.mock.calls.map((c: any[]) => [c[1].vendor, c[1].state])).toEqual([['recaptcha', 'shown'], ['recaptcha', 'closed']]);
  });

  it('leaves Submit to the user when a question was open', async () => {
    const f = flow(true, DONE.replace('<button', '<label for="np">Notice period? *</label><input id="np" name="np" required><button'), round());
    await run(f);
    await tick(2);
    $<HTMLInputElement>('#np').value = '30 days';
    await tick(8);
    expect(api.claimSubmit).not.toHaveBeenCalled();
    expect(act('Submit for me')!.disabled).toBe(false);
  });

  it('goes on without a job whose form is gone, or that is not the one that waited', async () => {
    const gone = round();
    await run(flow(true, '<p>No longer open</p>', gone));
    await tick(20);
    expect(gone.skip).toHaveBeenCalledTimes(1);
    const other = { ...round(), applicationId: 'a2' };
    await run(flow(true, DONE, other));
    await tick(5);
    expect(other.skip).toHaveBeenCalledTimes(1);
    expect(api.claimSubmit).not.toHaveBeenCalled();
  });

  it('a check left open after Submit can be skipped, and nothing counts as sent', async () => {
    const r = round();
    const f = flow(true, DONE, r);
    $('#send').addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', CHECK);
      openCheck();
    });
    await run(f);
    await tick(8);
    expect(last().status).toMatch(/asks for a human check/);
    act('Skip this one (2 more)')!.run();
    await settle();
    await tick(3);
    expect(api.report).toHaveBeenCalledWith('a1', 'not_sent', expect.any(String));
    expect(api.report).toHaveBeenCalledTimes(1);
    expect(api.check).toHaveBeenLastCalledWith('a1', expect.objectContaining({ state: 'left' }));
    expect(r.skip).toHaveBeenCalledTimes(1);
  });
});
