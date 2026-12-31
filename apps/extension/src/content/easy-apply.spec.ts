import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { closeEasyApplyModal, detectBlocker, fillEasyApply, findSubmit, pressSubmit, readJobPage, waitForUser, type FillDeps } from './easy-apply';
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

function mountFixture(steps: Step[], opts: { strict?: boolean } = {}): Fixture {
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
        dialog.innerHTML = '<h2>Your application was sent to Acme</h2><button>Done</button>';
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

const deps = (over: Partial<FillDeps> = {}): FillDeps => ({
  url: 'https://jobs.example.test/view/1',
  sleep: async () => undefined,
  polls: 3,
  pollMs: 0,
  fetchAnswers: async (_u, fields: FieldDescriptor[]) =>
    fields.map((f) => ({ key: f.key, value: ANSWERS.find(([re]) => re.test(f.label))?.[1] ?? null, source: 'profile' })),
  getResume: async () => ({ name: 'Test_User_Resume.pdf', type: 'application/pdf', base64: btoa('%PDF-1.4 test') }),
  ...over,
});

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

describe('fillEasyApply', () => {
  /** A step that takes only digits, and says so in a note under the field, as LinkedIn does. */
  const numberStep = (value: string) => {
    mountFixture([
      { title: 'Work experience', html: '<label for="np">Notice period *</label><input type="text" id="np" aria-describedby="np-info" required><div id="np-info"><p></p><span>0/20</span></div>', button: 'Review' },
      { title: 'Review your application', html: '<p>Looks good</p>', button: 'Submit application' },
    ]);
    document.addEventListener(
      'click',
      (e) => {
        const np = document.querySelector<HTMLInputElement>('#np');
        if ((e.target as Element).id !== 'go' || !np || /^\d+$/.test(np.value)) return;
        document.querySelector('#np-info p')!.textContent = 'Invalid input';
        e.stopImmediatePropagation();
      },
      { capture: true, signal: stopListening.signal },
    );
    return deps({ fetchAnswers: async (_u, fields) => fields.map((f) => ({ key: f.key, value: value, source: 'profile' })) });
  };
  let stopListening: AbortController;
  beforeEach(() => {
    stopListening = new AbortController();
  });
  afterEach(() => stopListening.abort());

  it('drops the unit when the site takes only a number', async () => {
    const d = numberStep('30 days');
    const seenValues: string[] = [];
    document.addEventListener('change', (e) => seenValues.push((e.target as HTMLInputElement).value), { signal: stopListening.signal });
    expect(await fillEasyApply(document, d)).toEqual({ outcome: 'ready' });
    expect(seenValues).toEqual(['30 days', '30']);
  });

  it('names the field the site refused', async () => {
    const res = await fillEasyApply(document, numberStep('a month or so'));
    expect(res).toMatchObject({ outcome: 'stopped', reason: 'question_unanswered', questions: [{ label: expect.stringMatching(/notice period/i) }] });
  });

  it('fills every step, attaches the resume and stops at Submit without pressing it', async () => {
    const fx = mountFixture(steps3);
    const picked: string[] = [];
    const onChange = (e: Event) => picked.push(((e.target as HTMLInputElement).files as FileList | null)?.[0]?.name ?? '');
    document.addEventListener('change', onChange);
    const r = await fillEasyApply(document, deps()).finally(() => document.removeEventListener('change', onChange));
    expect(r).toEqual({ outcome: 'ready', resume: 'Test_User_Resume.pdf' });
    expect(fx.clicks).toEqual(['Easy Apply', 'Next', 'Next', 'Review']);
    expect(fx.submitted()).toBe(false);
    expect(findSubmit(document)?.textContent).toBe('Submit application');
    expect(picked).toContain('Test_User_Resume.pdf');
  });

  it('stops at a required question it cannot answer, and carries on once the user has answered', async () => {
    const fx = mountFixture([
      { title: 'Questions', html: UNKNOWN_Q, button: 'Review' },
      { title: 'Review', html: '', button: 'Submit application' },
    ]);
    const r = await fillEasyApply(document, deps());
    expect(r).toMatchObject({ outcome: 'stopped', reason: 'question_unanswered', questions: [{ label: 'How many years of Rust do you have?' }] });
    expect(fx.clicks).toEqual(['Easy Apply']);
    (document.getElementById('rust') as HTMLInputElement).value = '2';
    expect(await fillEasyApply(document, deps())).toEqual({ outcome: 'ready' });
    expect(fx.submitted()).toBe(false);
  });

  it('stops when no resume is available or the upload fails', async () => {
    mountFixture(steps3);
    expect(await fillEasyApply(document, deps({ getResume: async () => null }))).toMatchObject({ reason: 'resume_unavailable' });
    mountFixture(steps3);
    vi.stubGlobal('DataTransfer', undefined);
    expect(await fillEasyApply(document, deps())).toMatchObject({ reason: 'resume_upload_failed' });
  });

  it('stops when Next is blocked for a reason it cannot see, and after the maximum number of steps', async () => {
    mountFixture([{ title: 'Optional looking', html: '<label for="x">Notes</label><input type="text" id="x">', button: 'Next' }], { strict: true });
    expect(await fillEasyApply(document, deps())).toMatchObject({ outcome: 'stopped', reason: 'form_changed' });
    mountFixture(Array.from({ length: 6 }, (_, n) => ({ title: `Step ${n}`, html: `<p>${n}</p>`, button: 'Next' as const })));
    expect(await fillEasyApply(document, deps({ maxSteps: 3 }))).toMatchObject({ outcome: 'stopped', reason: 'form_changed' });
  });

  it('touches nothing when the site shows a human check, a warning or a sign-in page', async () => {
    for (const [html, reason] of [
      ["<h1>Let's do a quick security check</h1>", 'captcha'],
      ['<div role="alert">We noticed unusual activity from your account</div>', 'warning'],
      ['<input type="password">', 'login_wall'],
    ]) {
      const fx = mountFixture(steps3);
      document.body.insertAdjacentHTML('beforeend', html);
      expect(await fillEasyApply(document, deps())).toMatchObject({ outcome: 'stopped', reason });
      expect(fx.clicks).toEqual([]);
    }
  });

  it('stops when a warning appears between steps', async () => {
    const fx = mountFixture(steps3);
    let asked = 0;
    const base = deps();
    const r = await fillEasyApply(document, {
      ...base,
      fetchAnswers: async (u, f) => {
        if (asked++ === 0) document.body.insertAdjacentHTML('beforeend', '<div role="alert">You have reached the daily application limit</div>');
        return base.fetchAnswers(u, f);
      },
    });
    expect(r).toMatchObject({ outcome: 'stopped', reason: 'warning' });
    expect(fx.clicks).toEqual(['Easy Apply', 'Next']);
  });
});

/** The shape of LinkedIn's own form in December 2026: a native dialog that draws its fields late, with bare radios. */
describe('a form like LinkedIn’s', () => {
  const RADIOS = `<div><p>Preferred location*</p><p>Choose where you would like to work.</p><fieldset role="radiogroup"><div>
    ${['Pune', 'Delhi'].map((c, i) => `<div><div><input id="r${i}" type="radio" name="g" aria-label="Preferred location"><label for="r${i}"></label></div><div><p>${c}</p></div></div>`).join('')}</div></fieldset></div>`;
  const CITY = '<div><p>City*</p><div role="status"></div><div><div><input id="city" aria-autocomplete="list"></div></div></div>';
  const CV = '<fieldset role="radiogroup"><input type="radio" name="cv" aria-label="new.pdf" checked><input type="radio" name="cv" aria-label="old.pdf"></fieldset>';

  it('waits for the fields, reads the questions, keeps the resume that is picked, and stops at Submit', async () => {
    document.body.innerHTML = '<button id="open">Easy Apply</button>';
    const steps = [`${CITY}${RADIOS}`, CV, '<p>Work experience</p>', '<p>Review</p>'];
    const dialog = document.createElement('dialog');
    let step = 0;
    const draw = () => {
      dialog.innerHTML = '<button aria-label="Dismiss"></button><h2>Apply to Acme</h2>';
      setTimeout(() => {
        const last = step === steps.length - 1;
        dialog.insertAdjacentHTML('beforeend', `<div role="progressbar" aria-valuenow="${step * 25}"></div>${steps[step]}<button id="go">${last ? 'Submit application' : 'Next'}</button>`);
        if (!last) dialog.querySelector('#go')!.addEventListener('click', () => { step++; draw(); });
      }, 15);
    };
    document.getElementById('open')!.addEventListener('click', () => { dialog.setAttribute('open', ''); document.body.append(dialog); draw(); });
    const asked: FieldDescriptor[] = [];
    const cities: (HTMLInputElement | null)[] = [];
    const r = await fillEasyApply(document, deps({
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)), settleMs: 1, polls: 20, pollMs: 5,
      getResume: async () => { throw new Error('not needed'); },
      fetchAnswers: async (_u, fields) => {
        asked.push(...fields);
        const city = dialog.querySelector<HTMLInputElement>('#city');
        if (city) city.value = 'Pune, India'; // LinkedIn fills this one in late
        cities.push(city);
        return fields.map((f) => ({ key: f.key, value: 'Delhi', source: 'profile' }));
      },
    }));
    expect(r).toEqual({ outcome: 'ready', resume: 'new.pdf' });
    expect(cities[0]?.value).toBe('Pune, India');
    expect(asked).toMatchObject([
      { label: 'City', required: true },
      { label: 'Preferred location', required: true, fieldType: 'radio', options: ['Pune', 'Delhi'] },
    ]);
  });
});

describe('readJobPage', () => {
  it('tells Easy Apply, company site, already applied and nothing apart', () => {
    mountFixture(steps3);
    expect(readJobPage(document)).toEqual({ kind: 'ready', label: 'Easy Apply to Engineer at Acme' });
    document.body.innerHTML = '<a href="https://careers.example.test/42" aria-label="Apply on company website">Apply</a>';
    expect(readJobPage(document)).toEqual({ kind: 'external', href: 'https://careers.example.test/42' });
    document.body.innerHTML = '<main>You applied 2 days ago</main>';
    expect(readJobPage(document).kind).toBe('applied');
    document.body.innerHTML = '<main>Nothing here</main>';
    expect(readJobPage(document).kind).toBe('none');
  });
});

describe('waitForUser', () => {
  const opts = { sleep: async () => undefined, maxChecks: 20 };
  it('sees the user submit, close the form, or do nothing', async () => {
    mountFixture(steps3);
    await fillEasyApply(document, deps());
    expect(await waitForUser(document, opts)).toBe('timeout');
    findSubmit(document)!.click(); // the user
    expect(await waitForUser(document, opts)).toBe('submitted');
    document.querySelector('[role=dialog]')!.remove();
    expect(await waitForUser(document, opts)).toBe('closed');
  });
});

describe('pressSubmit', () => {
  const form = (after: string) => {
    document.body.innerHTML = '<div role="dialog"><h2>Review</h2><button id="s">Submit application</button></div>';
    let presses = 0;
    document.getElementById('s')!.addEventListener('click', () => {
      presses++;
      document.body.innerHTML = after;
    });
    return () => presses;
  };
  const quick = { sleep: async () => undefined, maxChecks: 3 };
  it('says submitted only when the site does, and presses once', async () => {
    const presses = form('<div role="dialog"><h2>Application sent</h2><button>Done</button></div>');
    expect(await pressSubmit(document, quick)).toBe('submitted');
    expect(presses()).toBe(1);
    form('<main><p>Applied 2 seconds ago</p></main>');
    expect(await pressSubmit(document, quick)).toBe('submitted');
    form('<main><p>Engineer at Acme</p></main>');
    expect(await pressSubmit(document, quick)).toBe('unconfirmed');
  });
  it('stops at a human check', async () => {
    form('<div role="dialog"><h2>Quick security check</h2><button>Start</button></div>');
    expect(await pressSubmit(document, quick)).toBe('captcha');
  });
  it('waits briefly for a delayed Submit button and treats a cleanly closed modal as submitted', async () => {
    document.body.innerHTML = '<div role="dialog"><h2>Review</h2></div>';
    let ticks = 0;
    const delayed = {
      maxChecks: 10,
      sleep: async () => {
        ticks++;
        if (ticks === 2) {
          const dlg = document.querySelector('[role="dialog"]')!;
          const b = document.createElement('button');
          b.textContent = 'Submit application';
          b.onclick = () => {
            document.body.innerHTML = '<main><p>Engineer at Acme</p></main>';
          };
          dlg.appendChild(b);
        }
      },
    };
    expect(await pressSubmit(document, delayed)).toBe('submitted');
  });
});

describe('detectBlocker', () => {
  it('ignores a hidden captcha frame and a job description that mentions security checks', () => {
    document.body.innerHTML = '<iframe src="https://x.test/recaptcha/bframe" style="display:none"></iframe><p>You will build security verification and detect unusual activity.</p>';
    expect(detectBlocker(document)).toBeNull();
  });
  it('sees a visible captcha frame', () => {
    document.body.innerHTML = '<iframe src="https://x.test/recaptcha/bframe"></iframe>';
    expect(detectBlocker(document)).toBe('captcha');
  });
  const form = (inside: string) => {
    document.body.innerHTML = `<div role="dialog"><h2>Apply to Acme</h2>${inside}<button>Back</button><button>Next</button></div>`;
  };
  it('reads on when the form says how many entries it takes', () => {
    form('<h3>Education</h3><p>You have reached the limit of 3 responses</p>');
    expect(detectBlocker(document)).toBeNull();
    form('<div role="status">You have reached the limit of 3 responses</div>');
    expect(detectBlocker(document)).toBeNull();
  });
  it('reads on when the user\'s own work or a question mentions suspicious activity or automated tools', () => {
    form('<p>Built alerts for suspicious activity.</p><label>Have you used automated tools for security verification?</label>');
    expect(detectBlocker(document)).toBeNull();
  });
  it('still stops at a warning, inside the form or over it', () => {
    form('<p>You have reached the Easy Apply application limit for today.</p>');
    expect(detectBlocker(document)).toBe('warning');
    form('<div role="alert">We noticed unusual activity on your account.</div>');
    expect(detectBlocker(document)).toBe('warning');
    form('');
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><h2>Notice</h2><p>We detected automated activity.</p><button>Continue</button></div>');
    expect(detectBlocker(document)).toBe('warning');
    document.body.innerHTML = '<div role="dialog"><p>You have reached the limit of 100 invitations this week.</p><button>Got it</button></div>';
    expect(detectBlocker(document)).toBe('warning');
  });
});

describe('closeEasyApplyModal', () => {
  const fastSleep = async () => undefined;

  it('closes a sent confirmation notice', async () => {
    document.body.innerHTML = '<div role="dialog"><h2>Your application was sent</h2><button id="done">Done</button></div>';
    document.getElementById('done')!.onclick = () => {
      document.body.innerHTML = '';
    };
    expect(await closeEasyApplyModal(document, fastSleep)).toBe(true);
    expect(document.body.innerHTML).toBe('');
  });

  it('dismisses an open form and clicks Discard when prompted to save draft', async () => {
    document.body.innerHTML = '<div role="dialog"><h2>Apply to Acme</h2><button aria-label="Dismiss"></button></div>';
    document.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.onclick = () => {
      document.body.innerHTML = '<div role="dialog"><h2>Save this application?</h2><button id="discard">Discard</button><button>Save</button></div>';
      document.getElementById('discard')!.onclick = () => {
        document.body.innerHTML = '';
      };
    };
    expect(await closeEasyApplyModal(document, fastSleep)).toBe(true);
    expect(document.body.innerHTML).toBe('');
  });

  it('clicks Discard when LinkedIn stacks "Save this application?" on top of the open Easy Apply dialog', async () => {
    document.body.innerHTML = '<div role="dialog" id="apply"><h2>Apply to iMerit</h2><button aria-label="Dismiss"></button></div>';
    document.querySelector<HTMLButtonElement>('[aria-label="Dismiss"]')!.onclick = () => {
      const prompt = document.createElement('div');
      prompt.setAttribute('role', 'alertdialog');
      prompt.innerHTML = '<h2>Save this application?</h2><p>Your application will be discarded.</p><button id="discard">Discard</button><button>Save</button>';
      prompt.querySelector<HTMLButtonElement>('#discard')!.onclick = () => {
        document.body.innerHTML = '';
      };
      document.body.append(prompt);
    };
    expect(await closeEasyApplyModal(document, fastSleep)).toBe(true);
    expect(document.body.innerHTML).toBe('');
  });

  it('clicks Discard immediately if "Save this application?" is already stacked open', async () => {
    document.body.innerHTML = `
      <div role="dialog"><h2>Apply to iMerit</h2><button aria-label="Dismiss"></button></div>
      <div role="alertdialog"><h2>Save this application?</h2><p>Your application will be discarded.</p><button id="discard">Discard</button><button>Save</button></div>`;
    document.getElementById('discard')!.onclick = () => {
      document.body.innerHTML = '';
    };
    expect(await closeEasyApplyModal(document, fastSleep)).toBe(true);
    expect(document.body.innerHTML).toBe('');
  });

  it('never touches a blocker/captcha dialog', async () => {
    document.body.innerHTML = '<div role="dialog"><h1>Quick security check</h1><button aria-label="Dismiss"></button></div>';
    expect(await closeEasyApplyModal(document, fastSleep)).toBe(false);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });
});
