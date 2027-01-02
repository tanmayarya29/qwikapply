import { describe, it, expect, vi, beforeEach } from 'vitest';
import { collectFields, extractLabel, fillText, fillSelect, applyValue, highlight, setNativeValue, readComboboxOptions } from './dom';
import { runAutofill } from './autofill';

const html = (s: string) => {
  document.body.innerHTML = s;
};
const q = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

beforeEach(() => html(''));

describe('extractLabel', () => {
  it('uses label[for], aria-label, aria-labelledby, wrapping label, nearest text, placeholder, name', () => {
    html(`
      <label for="a">First name *</label><input id="a">
      <input id="b" aria-label="Email address">
      <span id="lbl">Phone <b>number</b></span><input id="c" aria-labelledby="lbl">
      <label>City <input id="d"></label>
      <div><div>Current company</div><input id="e"></div>
      <input id="f" placeholder="LinkedIn URL">
      <input id="g" name="portfolioUrl">
      <input id=":r8:" data-testid="current_location">
    `);
    expect(extractLabel(q('#a'))).toBe('First name');
    expect(extractLabel(q('#b'))).toBe('Email address');
    expect(extractLabel(q('#c'))).toBe('Phone number');
    expect(extractLabel(q('#d'))).toBe('City');
    expect(extractLabel(q('#e'))).toBe('Current company');
    expect(extractLabel(q('#f'))).toBe('LinkedIn URL');
    expect(extractLabel(q('#g'))).toBe('portfolio Url');
    expect(extractLabel(q('[data-testid="current_location"]'))).toBe('current location');
  });

  it('does not leak select options into a wrapping label', () => {
    html(`<label>Country <select id="s"><option value="">Choose</option><option>India</option></select></label>`);
    expect(extractLabel(q('#s'))).toBe('Country');
  });
});

describe('collectFields', () => {
  it('collects text/select/checkbox/radio group, skips hidden/password/submit/disabled/prefilled', () => {
    html(`
      <form>
        <label for="fn">First name *</label><input id="fn" name="first_name" required>
        <label for="em">Email</label><input id="em" type="email" value="already@there.io">
        <label for="pw">Password</label><input id="pw" type="password">
        <input type="hidden" name="csrf" value="x">
        <input id="dis" disabled aria-label="Disabled">
        <button type="submit">Submit</button>
        <label for="co">Country</label>
        <select id="co"><option value="">Select...</option><option value="in">India</option><option value="us">United States</option></select>
        <fieldset><legend>Are you authorized to work in the US? *</legend>
          <label><input type="radio" name="auth" value="y" required> Yes</label>
          <label><input type="radio" name="auth" value="n"> No</label>
        </fieldset>
        <label><input type="checkbox" id="ack"> I acknowledge the privacy notice</label>
        <label for="cv">Resume *</label><input type="file" id="cv" required>
        <div style="display:none"><input id="hid" aria-label="Hidden"></div>
      </form>`);
    const t = collectFields(document);
    const byLabel = Object.fromEntries(t.map((x) => [x.descriptor.label, x.descriptor]));
    expect(Object.keys(byLabel).sort()).toEqual(
      ['Are you authorized to work in the US?', 'Country', 'First name', 'I acknowledge the privacy notice', 'Resume'].sort(),
    );
    expect(byLabel['First name']).toMatchObject({ key: 'first_name', fieldType: 'text', required: true });
    expect(byLabel['Country']).toMatchObject({ fieldType: 'select', options: ['India', 'United States'], required: false });
    expect(byLabel['Are you authorized to work in the US?']).toMatchObject({ fieldType: 'radio', options: ['Yes', 'No'], required: true });
    expect(byLabel['Resume'].fieldType).toBe('file');
  });

  it('traverses open shadow roots and same-origin iframes', () => {
    html(`<div id="host"></div><iframe id="fr"></iframe>`);
    const sr = q('#host').attachShadow({ mode: 'open' });
    sr.innerHTML = `<label>Shadow field <input name="sh"></label>`;
    const idoc = q<HTMLIFrameElement>('#fr').contentDocument!;
    idoc.body.innerHTML = `<label for="x">Frame field</label><input id="x">`;
    const labels = collectFields(document).map((t) => t.descriptor.label).sort();
    expect(labels).toEqual(['Frame field', 'Shadow field']);
  });

  it('skips already-seen elements on rescan and de-duplicates keys', () => {
    html(`<input aria-label="A" name="dup"><input aria-label="B" name="dup">`);
    const seen = new WeakSet<Element>();
    const first = collectFields(document, { seen });
    expect(first.map((t) => t.descriptor.key)).toEqual(['dup', 'dup__2']);
    first.forEach((t) => t.elements.forEach((e) => seen.add(e)));
    expect(collectFields(document, { seen })).toHaveLength(0);
  });
});

describe('choices that stand together without a shared name', () => {
  const box = (type: string, text: string) => `<label class="opt"><input type="${type}"> ${text}</label>`;
  const page = (head: string) => `<div class="q">${head}<div>${['Yes', 'No', '3-5'].map((t) => box('radio', t)).join('')}</div></div><div class="q"><p>Which of these do you use?</p><div>${['AWS', 'MySQL', 'Redis'].map((t) => box('checkbox', t)).join('')}</div></div>`;
  it('are read as one question with its options, and several boxes can be ticked', () => {
    html(page('<p>Have you worked with Node.js?</p>'));
    const fields = collectFields(document, { groupChoices: true });
    expect(fields.map((f) => f.descriptor)).toEqual([
      expect.objectContaining({ label: 'Have you worked with Node.js?', fieldType: 'radio', options: ['Yes', 'No', '3-5'] }),
      expect.objectContaining({ label: 'Which of these do you use?', fieldType: 'select', options: ['AWS', 'MySQL', 'Redis'], multiple: true }),
    ]);
    expect(applyValue(fields[1], 'AWS\nOracle')).toBe(false);
    expect(document.querySelectorAll(':checked')).toHaveLength(0);
    expect(applyValue(fields[1], 'AWS\nRedis')).toBe(true);
    expect(document.querySelectorAll(':checked')).toHaveLength(2);
  });
  it('are not grouped under a made-up question, nor on other sites', () => {
    html(page('<p>Have you worked with Node.js?</p>'));
    expect(collectFields(document).some((f) => f.descriptor.multiple)).toBe(false);
  });
});

describe('value setting', () => {
  it('fills text via native setter and fires input/change', () => {
    html(`<input id="t">`);
    const el = q<HTMLInputElement>('#t');
    const events: string[] = [];
    ['input', 'change'].forEach((e) => el.addEventListener(e, () => events.push(e)));
    // React tracks value via the instance property; emulate by overriding it.
    const spy = vi.spyOn(Object.getPrototypeOf(el), 'value', 'set');
    expect(fillText(el, 'Ada')).toBe(true);
    expect(el.value).toBe('Ada');
    expect(events).toEqual(['input', 'change']);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('selects by option text or value, rejects unknown', () => {
    html(`<select id="s"><option value="">-</option><option value="in">India</option></select>`);
    const el = q<HTMLSelectElement>('#s');
    expect(fillSelect(el, 'Brazil')).toBe(false);
    expect(fillSelect(el, 'India')).toBe(true);
    expect(el.value).toBe('in');
  });

  it('radio and checkbox are toggled by click; checkbox is never un-checked', () => {
    html(`<label><input type="radio" name="r" value="y"> Yes</label><label><input type="radio" name="r" value="n"> No</label><label><input type="checkbox" id="c"> ok</label>`);
    const [radio, , cb] = [q('input[value=y]'), q('input[value=n]'), q<HTMLInputElement>('#c')];
    const t = collectFields(document);
    const rt = t.find((x) => x.descriptor.fieldType === 'radio')!;
    expect(applyValue(rt, 'Yes')).toBe(true);
    expect((radio as HTMLInputElement).checked).toBe(true);
    const ct = t.find((x) => x.descriptor.fieldType === 'checkbox')!;
    expect(applyValue(ct, 'false')).toBe(false);
    expect(cb.checked).toBe(false);
    expect(applyValue(ct, 'true')).toBe(true);
    expect(cb.checked).toBe(true);
  });

  it('setNativeValue works for textarea', () => {
    html(`<textarea id="x"></textarea>`);
    setNativeValue(q<HTMLTextAreaElement>('#x'), 'hi');
    expect(q<HTMLTextAreaElement>('#x').value).toBe('hi');
  });
});

describe('runAutofill', () => {
  it('fills answers, marks needs-input amber and files blue, never clicks submit', async () => {
    html(`
      <form>
        <label for="fn">First name</label><input id="fn" name="fn">
        <label for="why">Why us? *</label><textarea id="why" name="why" required></textarea>
        <label for="cv">Resume *</label><input type="file" id="cv" required>
        <button id="submit" type="submit">Submit application</button>
        <button id="next" type="button">Next</button>
      </form>`);
    const clicked = vi.fn();
    document.querySelectorAll('button').forEach((b) => b.addEventListener('click', clicked));
    const fetchAnswers = vi.fn(async (_u: string, fields: any[]) =>
      fields.map((f) => ({ key: f.key, value: f.key === 'fn' ? 'Ada' : null, source: f.key === 'fn' ? 'profile' : null })),
    );
    const s = await runAutofill(document, { seen: new WeakSet(), fetchAnswers, url: 'https://x.io/apply' });
    expect(s).toMatchObject({ filled: 1, unanswered: [{ key: 'why' }] });
    expect(q<HTMLInputElement>('#fn').value).toBe('Ada');
    expect(q('#fn').getAttribute('data-qwikapply')).toBe('filled');
    expect(q('#why').getAttribute('data-qwikapply')).toBe('needs');
    expect(q('#cv').getAttribute('data-qwikapply')).toBe('file');
    // file inputs are not sent to the API
    expect(fetchAnswers.mock.calls[0][1].map((f: any) => f.key)).toEqual(['fn', 'why']);
    expect(clicked).not.toHaveBeenCalled();
  });

  it('highlight marks every radio of a group', () => {
    html(`<input type="radio" name="r" value="a"><input type="radio" name="r" value="b">`);
    const t = collectFields(document)[0];
    highlight(t, 'filled');
    expect(document.querySelectorAll('[data-qwikapply="filled"]')).toHaveLength(2);
  });
});

describe('ARIA comboboxes (react-select style)', () => {
  function mount() {
    document.body.innerHTML = `
      <div class="select__container"><label id="yrs-label" for="yrs">Years of experience*</label>
        <div class="select__control"><div class="select__single-value"></div>
          <input id="yrs" role="combobox" aria-required="true" aria-labelledby="yrs-label" type="text"></div>
        <div class="select__menu"></div></div>`;
    const input = document.getElementById('yrs') as HTMLInputElement;
    const menu = document.querySelector('.select__menu')!;
    const shown = document.querySelector('.select__single-value')!;
    const render = () => {
      menu.innerHTML = '';
      for (const l of ['6 years or more', 'Less than 6 years']) {
        const o = document.createElement('div');
        o.setAttribute('role', 'option');
        o.textContent = l;
        o.addEventListener('click', () => { shown.textContent = l; input.value = ''; menu.innerHTML = ''; });
        menu.appendChild(o);
      }
    };
    input.addEventListener('click', render);
    input.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Escape') menu.innerHTML = ''; });
    return { input, shown };
  }

  it('is collected as a select and reads its options', async () => {
    const { input } = mount();
    const [t] = collectFields(document);
    expect(t.descriptor.fieldType).toBe('select');
    expect(await readComboboxOptions(input)).toEqual(['6 years or more', 'Less than 6 years']);
    expect(document.querySelectorAll('[role="option"]').length).toBe(0); // menu closed again
  });

  it('clicks the matching option instead of typing the answer', async () => {
    const { input, shown } = mount();
    const [t] = collectFields(document);
    expect(await applyValue(t, '6 years or more')).toBe(true);
    expect(shown.textContent).toBe('6 years or more');
    expect(input.value).toBe('');
    expect(collectFields(document)).toHaveLength(0); // now counts as answered
  });

  it('leaves the field empty when no option matches', async () => {
    const { input, shown } = mount();
    const [t] = collectFields(document);
    expect(await applyValue(t, '8')).toBe(false);
    expect(shown.textContent).toBe('');
    expect(input.value).toBe('');
  });

  it('reads and selects options from a single portal listbox attached to document.body', async () => {
    document.body.innerHTML = '<div class="field"><input role="combobox" aria-label="Country"></div>';
    const input = q<HTMLInputElement>('input');
    const portal = document.createElement('div');
    portal.setAttribute('role', 'listbox');
    document.body.appendChild(portal);
    input.addEventListener('click', () => {
      portal.innerHTML = '<div role="option">India</div><div role="option">Germany</div>';
      portal.querySelectorAll('[role="option"]').forEach((opt) => {
        opt.addEventListener('click', () => {
          input.value = opt.textContent ?? '';
          portal.innerHTML = '';
        });
      });
    });
    input.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Escape') portal.innerHTML = '';
    });
    expect(await readComboboxOptions(input)).toEqual(['India', 'Germany']);
    const [t] = collectFields(document);
    expect(await applyValue(t, 'India')).toBe(true);
    expect(input.value).toBe('India');
  });
});
