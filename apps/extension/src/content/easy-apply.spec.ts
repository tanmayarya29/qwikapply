import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runEasyApply, detectBlocker, EasyApplyDeps } from './easy-apply';
import type { FieldDescriptor } from '../shared/types';

/**
 * A local fixture that mimics a multi-step "apply" modal from generic patterns (role=dialog, a heading per step,
 * Next / Review / Submit buttons, an inline alert on invalid input, a confirmation screen). Not site code.
 */
interface Step {
  title: string;
  html: string;
  button: 'Next' | 'Review' | 'Submit application';
}
interface Fixture {
  clicks: string[];
  submitted: () => boolean;
}

function mountFixture(steps: Step[], opts: { noConfirm?: boolean; strict?: boolean } = {}): Fixture {
  const fx: Fixture = { clicks: [], submitted: () => false };
  let submitted = false;
  fx.submitted = () => submitted;
  document.body.innerHTML = `<main><h1>Engineer at Acme</h1><button id="open" aria-label="Easy Apply to Engineer at Acme"><span>Easy Apply</span></button></main>`;
  let i = 0;
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');

  const render = () => {
    const s = steps[i];
    dialog.innerHTML = `<h2>${s.title}</h2><form onsubmit="return false"><div class="body">${s.html}</div></form><div class="actions"><button type="button" aria-label="Dismiss">x</button><button type="button" id="go">${s.button}</button></div>`;
    dialog.querySelectorAll<HTMLInputElement>('input[type=file]').forEach((f) => {
      Object.defineProperty(f, 'files', { configurable: true, writable: true, value: [] });
    });
    dialog.querySelector('#go')!.addEventListener('click', () => {
      fx.clicks.push(s.button);
      if (s.button === 'Submit application') {
        submitted = true;
        if (!opts.noConfirm) dialog.innerHTML = '<h2>Your application was sent to Acme</h2><button>Done</button>';
        return;
      }
      if (opts.strict) {
        const empty = Array.from(dialog.querySelectorAll<HTMLInputElement>('input[type=text]')).some((x) => !x.value);
        if (empty) {
          if (!dialog.querySelector('[role=alert]')) dialog.insertAdjacentHTML('afterbegin', '<div role="alert">Please enter a value</div>');
          return;
        }
      }
      i++;
      render();
    });
  };
  document.getElementById('open')!.addEventListener('click', () => {
    fx.clicks.push('Easy Apply');
    document.body.appendChild(dialog);
    render();
  });
  return fx;
}

const CONTACT = `
  <label for="fn">First name *</label><input type="text" id="fn" name="fn" required>
  <label for="ln">Last name *</label><input type="text" id="ln" name="ln" required>
  <label for="em">Email address *</label><input type="email" id="em" name="em" required>`;
const RESUME = `<label for="cv">Upload resume *</label><input type="file" id="cv" name="cv" required>`;
const QUESTIONS = `
  <fieldset><legend>Are you legally authorized to work here? *</legend>
    <label><input type="radio" name="auth" value="Yes" required> Yes</label>
    <label><input type="radio" name="auth" value="No" required> No</label>
  </fieldset>`;
const UNKNOWN_Q = `<label for="rust">How many years of Rust do you have? *</label><input type="text" id="rust" name="rust" required>`;

const steps3: Step[] = [
  { title: 'Contact info', html: CONTACT, button: 'Next' },
  { title: 'Resume', html: RESUME, button: 'Next' },
  { title: 'Additional questions', html: QUESTIONS, button: 'Review' },
  { title: 'Review your application', html: '<p>Looks good</p>', button: 'Submit application' },
];

const ANSWERS: [RegExp, string][] = [
  [/first name/i, 'Test'],
  [/last name/i, 'User'],
  [/email/i, 'test.user@example.com'],
  [/authorized to work/i, 'Yes'],
];

function deps(over: Partial<EasyApplyDeps> = {}): EasyApplyDeps & { events: string[] } {
  const events: string[] = [];
  return {
    events,
    mayAutoSubmit: true,
    url: 'https://jobs.example.test/view/1',
    sleep: async () => undefined,
    pace: async () => undefined,
    polls: 3,
    pollMs: 0,
    fetchAnswers: async (_u, fields: FieldDescriptor[]) =>
      fields.map((f) => ({ key: f.key, value: ANSWERS.find(([re]) => re.test(f.label))?.[1] ?? null, source: 'profile' })),
    getResume: async () => ({ name: 'Test_User_Resume.pdf', type: 'application/pdf', base64: btoa('%PDF-1.4 test') }),
    beforeSubmit: async () => {
      events.push('beforeSubmit');
      return true;
    },
    ...over,
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.stubGlobal(
    'DataTransfer',
    class {
      private f: File[] = [];
      items = { add: (f: File) => this.f.push(f) };
      get files() {
        return this.f as unknown as FileList;
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('runEasyApply: eligibility', () => {
  const page = (desc: string) => {
    const fx = mountFixture(steps3);
    document.body.insertAdjacentHTML('beforeend', `<section class="jobs-description__content"><h3>About the job</h3><p>${desc} ${'We build great software together. '.repeat(5)}</p></section>`);
    return fx;
  };
  const limits = { title: 'Software Engineer', maxYearsRequired: 1, graduationYears: [2025] };

  it('skips (outcome skipped + plain reason) before touching the page when the description asks for too many years', async () => {
    const fx = page('Minimum 3 years of experience required.');
    const r = await runEasyApply(document, deps({ eligibility: limits }));
    expect(r).toEqual({ outcome: 'skipped', reason: 'asks for 3+ years of experience (you set a limit of 1)' });
    expect(fx.clicks).toEqual([]); // Easy Apply was never clicked, nothing filled
  });
  it('skips another graduating batch and a senior title', async () => {
    page('Open to the 2023 batch only.');
    expect(await runEasyApply(document, deps({ eligibility: limits }))).toMatchObject({ outcome: 'skipped', reason: expect.stringContaining('2023') });
    page('Great role.');
    expect(await runEasyApply(document, deps({ eligibility: { ...limits, title: 'Senior Engineer' } }))).toEqual({ outcome: 'skipped', reason: 'Senior role' });
  });
  it('goes on when the job is open to the user, states nothing, or no limits are set', async () => {
    page('0-1 years of experience. Class of 2025 welcome.');
    expect((await runEasyApply(document, deps({ eligibility: limits }))).outcome).toBe('submitted');
    page('Minimum 9 years of experience.');
    expect((await runEasyApply(document, deps())).outcome).toBe('submitted');
    page('Minimum 9 years of experience.');
    expect((await runEasyApply(document, deps({ eligibility: { maxYearsRequired: null, graduationYears: [] } }))).outcome).toBe('submitted');
    mountFixture(steps3); // no readable description at all: fail open
    expect((await runEasyApply(document, deps({ eligibility: limits }))).outcome).toBe('submitted');
  });
  it('fails open when reading the page throws', async () => {
    mountFixture(steps3);
    const r = await runEasyApply(document, deps({ eligibility: limits, readDescription: () => { throw new Error('boom'); } }));
    expect(r.outcome).toBe('submitted');
  });
  it('a login wall still wins over the eligibility check', async () => {
    page('Minimum 3 years of experience required.');
    document.body.insertAdjacentHTML('beforeend', '<input type="password">');
    expect(await runEasyApply(document, deps({ eligibility: limits }))).toMatchObject({ outcome: 'needs_input', reason: 'login_wall' });
  });
});

describe('runEasyApply', () => {
  it('walks Next / Review / Submit, attaches the resume, records the attempt BEFORE the submit click', async () => {
    const fx = mountFixture(steps3);
    const d = deps();
    const origBefore = d.beforeSubmit;
    d.beforeSubmit = async () => {
      expect(fx.submitted()).toBe(false); // marker is recorded while the form is not yet submitted
      return origBefore();
    };
    const r = await runEasyApply(document, d);
    expect(r).toEqual({ outcome: 'submitted' });
    expect(fx.clicks).toEqual(['Easy Apply', 'Next', 'Next', 'Review', 'Submit application']);
    expect(d.events).toEqual(['beforeSubmit']);
    expect((document.getElementById('fn') ?? null)).toBeNull(); // modal replaced by confirmation
  });

  it('attaches the resume to the file input as a File', async () => {
    mountFixture([{ title: 'Resume', html: RESUME, button: 'Next' }, { title: 'Review', html: '<p>ok</p>', button: 'Submit application' }]);
    const picked: string[] = [];
    const onChange = (e: Event) => picked.push(((e.target as HTMLInputElement).files as any)?.[0]?.name);
    document.addEventListener('change', onChange);
    const r = await runEasyApply(document, deps()).finally(() => document.removeEventListener('change', onChange));
    expect(r.outcome).toBe('submitted');
    expect(picked).toEqual(['Test_User_Resume.pdf']);
  });

  it('stops with the unanswered required question and never submits', async () => {
    const fx = mountFixture([
      { title: 'Contact', html: CONTACT, button: 'Next' },
      { title: 'Questions', html: UNKNOWN_Q, button: 'Review' },
      { title: 'Review', html: '', button: 'Submit application' },
    ]);
    const d = deps();
    const r = await runEasyApply(document, d);
    expect(r).toMatchObject({ outcome: 'needs_input', reason: 'question_unanswered' });
    if (r.outcome === 'needs_input') expect(r.questions.map((q) => q.label)).toEqual(['How many years of Rust do you have?']);
    expect(d.events).toEqual([]);
    expect(fx.submitted()).toBe(false);
    expect(fx.clicks).not.toContain('Submit application');
  });

  it('does not submit when the server refuses the submit attempt', async () => {
    const fx = mountFixture(steps3);
    const r = await runEasyApply(document, deps({ beforeSubmit: async () => false }));
    expect(r).toMatchObject({ outcome: 'needs_input', reason: 'submit_refused' });
    expect(fx.submitted()).toBe(false);
  });

  it('does not submit when beforeSubmit throws (e.g. the second call is refused)', async () => {
    const fx = mountFixture(steps3);
    const r = await runEasyApply(document, deps({ beforeSubmit: async () => { throw new Error('already attempted'); } }));
    expect(r).toMatchObject({ outcome: 'needs_input', reason: 'submit_refused' });
    expect(fx.submitted()).toBe(false);
  });

  it('does not submit when the task may not be auto-submitted', async () => {
    const fx = mountFixture(steps3);
    const d = deps({ mayAutoSubmit: false });
    const r = await runEasyApply(document, d);
    expect(r).toMatchObject({ outcome: 'needs_input', reason: 'submit_not_allowed' });
    expect(d.events).toEqual([]);
    expect(fx.submitted()).toBe(false);
  });

  it('hands off when no resume is available or the upload fails', async () => {
    mountFixture(steps3);
    expect(await runEasyApply(document, deps({ getResume: async () => null }))).toMatchObject({ outcome: 'needs_input', reason: 'resume_unavailable' });
    mountFixture(steps3);
    vi.stubGlobal('DataTransfer', undefined);
    expect(await runEasyApply(document, deps())).toMatchObject({ outcome: 'needs_input', reason: 'resume_upload_failed' });
  });

  it('reports an unconfirmed submit as failed (the server turns it into submit_unconfirmed)', async () => {
    mountFixture(steps3, { noConfirm: true });
    const r = await runEasyApply(document, deps());
    expect(r).toEqual({ outcome: 'failed', reason: 'no_confirmation' });
  });

  it('stops with no_progress when Next is blocked by a validation error it cannot attribute', async () => {
    mountFixture([{ title: 'Optional looking', html: '<label for="x">Notes</label><input type="text" id="x">', button: 'Next' }], { strict: true });
    const r = await runEasyApply(document, deps());
    expect(r).toMatchObject({ outcome: 'needs_input', reason: 'no_progress' });
  });

  it('reports external when the job has only a regular Apply button', async () => {
    document.body.innerHTML = '<main><a href="https://careers.example.test/apply/42" aria-label="Apply on company website">Apply</a></main>';
    const r = await runEasyApply(document, deps());
    expect(r).toEqual({ outcome: 'external', url: 'https://careers.example.test/apply/42' });
  });

  it('reports already applied, and fails cleanly when there is nothing to click', async () => {
    document.body.innerHTML = '<main><span>You applied 2 days ago</span></main>';
    expect(await runEasyApply(document, deps())).toEqual({ outcome: 'submitted', alreadyApplied: true });
    document.body.innerHTML = '<main><p>Nothing here</p></main>';
    expect(await runEasyApply(document, deps())).toEqual({ outcome: 'failed', reason: 'no_apply_button' });
  });

  it('hands off on a captcha or login wall without clicking anything', async () => {
    const fx = mountFixture(steps3);
    document.body.insertAdjacentHTML('beforeend', '<p>Let\'s do a quick security check</p>');
    expect(await runEasyApply(document, deps())).toMatchObject({ outcome: 'needs_input', reason: 'captcha' });
    expect(fx.clicks).toEqual([]);
    document.body.innerHTML = '<form><input type="password"></form>';
    expect(await runEasyApply(document, deps())).toMatchObject({ outcome: 'needs_input', reason: 'login_wall' });
  });

  it('gives up after the maximum number of steps', async () => {
    const loop: Step[] = Array.from({ length: 6 }, (_, n) => ({ title: `Step ${n}`, html: `<p>${n}</p>`, button: 'Next' as const }));
    mountFixture(loop);
    expect(await runEasyApply(document, deps({ maxSteps: 3 }))).toMatchObject({ outcome: 'needs_input', reason: 'max_steps' });
  });
});

describe('detectBlocker', () => {
  it('ignores a hidden captcha frame', () => {
    document.body.innerHTML = '<iframe src="https://x.test/recaptcha/bframe" style="display:none"></iframe>';
    expect(detectBlocker(document)).toBeNull();
  });
});
