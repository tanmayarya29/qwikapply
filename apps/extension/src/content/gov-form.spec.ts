import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isOfficialPage } from '../shared/official';
import { fileKind, fillGovForm } from './gov-form';

// Made-up form in the style of an official application page.
const FORM = `
  <form>
    <label for="n">Candidate's Name *</label><input id="n" name="cname" required>
    <label for="f">Father's Name *</label><input id="f" name="fname" value="Typed Already" required>
    <label for="p">PIN Code</label><input id="p" name="pin" maxlength="4">
    <label for="d">Date of Birth *</label><input id="d" name="dob" type="date" required>
    <label for="c">Category *</label><select id="c" name="cat" required><option value="">Select</option><option value="1">Unreserved</option><option value="3">Other Backward Classes</option></select>
    <label for="g">Gender *</label><select id="g" name="gen" required><option value="">Select</option><option>Female</option><option>Male</option></select>
    <label for="cap">Enter Captcha *</label><input id="cap" name="captcha" required>
    <label for="ph">Upload Photograph</label><input id="ph" name="ph" type="file" accept=".jpg,.jpeg">
    <label for="sg">Upload Signature</label><input id="sg" name="sg" type="file" accept="application/pdf">
    <label for="de">Handwritten declaration</label><input id="de" name="de" type="file">
    <label><input id="ok" name="ok" type="checkbox" required> I declare that the details are true</label>
    <button id="next">Save and Next</button><button type="submit" id="submit">Submit</button>
  </form>`;
const VALUES: Record<string, string> = { cname: 'Asha Example', fname: 'Ravi Example', pin: '411001', dob: '03/02/2001', cat: 'OBC', ok: 'Yes' };
const files = ['photo', 'signature', 'declaration'].map((kind) => ({ id: kind, kind, fileName: `${kind}.jpg`, mimeType: 'image/jpeg', fits: true }));

let send: any;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const run = () => fillGovForm(document, send, () => {});

beforeEach(() => {
  document.body.innerHTML = FORM;
  // jsdom has no DataTransfer; a plain list stands in for the file picker.
  (globalThis as any).DataTransfer = class { list: File[] = []; items = { add: (f: File) => this.list.push(f) }; get files() { return this.list; } };
  document.querySelectorAll('input[type=file]').forEach((el) => { let v: any = []; Object.defineProperty(el, 'files', { get: () => v, set: (x) => { v = x; }, configurable: true }); });
  send = vi.fn(async (m: any) => m.type === 'govForm'
    ? { answers: m.fields.map((f: any) => ({ key: f.key, value: VALUES[f.key] ?? null, userOnly: false })), files }
    : m.type === 'govPlan'
      ? { mode: 'deterministic', summary: 'Planned 1 fill; HITL items stay with you.', canAutoFill: true, fillActions: [], hitlGates: [{ key: 'cap', label: 'Enter Captcha', kind: 'captcha', reason: 'Complete directly on the portal.', blocking: true }], trace: [{ step: 1, thought: 'Inspect fields', action: 'inspect_form_fields', observation: 'Checked metadata', status: 'needs_human' }] }
      : { name: 'file', type: 'image/jpeg', base64: btoa('x') });
});

describe('fillGovForm', () => {
  it('fills what is saved, keeps what the user typed, and lists the rest', async () => {
    const pressed = vi.fn();
    document.querySelectorAll('button').forEach((b) => b.addEventListener('click', pressed));
    const view = await run();
    expect($<HTMLInputElement>('n').value).toBe('Asha Example');
    expect($<HTMLInputElement>('f').value).toBe('Typed Already');
    expect($<HTMLInputElement>('d').value).toBe('2001-02-03');
    expect($<HTMLSelectElement>('c').value).toBe('3');
    expect($<HTMLSelectElement>('g').value).toBe('');
    expect($<HTMLInputElement>('cap').value).toBe('');
    const left = view.groups.find((g) => g.title === 'Left for you (HITL)')!.items.map((i) => i.label);
    expect(left).toEqual(expect.arrayContaining(['Gender', 'Enter Captcha', 'PIN Code', 'Handwritten declaration', 'Upload Signature']));
    expect(view.groups.some((g) => g.title === 'Agent plan (Rules)')).toBe(true);
    expect(pressed).not.toHaveBeenCalled();
  });
  it('never shortens a value to fit, and never ticks a declaration', async () => {
    await run();
    expect($<HTMLInputElement>('p').value).toBe('');
    expect($<HTMLInputElement>('ok').checked).toBe(false);
  });
  it('attaches only the file asked for, under the site’s name, where the type is taken', async () => {
    await run();
    expect(Array.from($<HTMLInputElement>('ph').files!).map((f) => f.name)).toEqual(['photo.jpg']);
    expect($<HTMLInputElement>('sg').files).toHaveLength(0);
    expect($<HTMLInputElement>('de').files).toHaveLength(0);
    expect(send.mock.calls.filter(([m]: any) => m.type === 'govFile').map(([m]: any) => m.id)).toEqual(['photo']);
  });
  it('shows active queue actions when running auto-apply mode', async () => {
    const onNext = vi.fn();
    const onStop = vi.fn();
    const view = await fillGovForm(document, send, () => {}, {
      job: { id: 'j1', title: 'Engineer', recruiter: 'PortalA', applyUrl: 'https://ssc.gov.in/', closesAt: null, status: 'applying', feeRupees: 100 },
      onNext,
      onStop,
    });
    expect(view.status).toContain('Engineer (PortalA)');
    expect(view.actions.map((a) => a.label)).toEqual(['Fill the next page', 'Mark applied & next', 'Skip & next', 'Stop queue']);
    view.actions.find((a) => a.label === 'Mark applied & next')!.run();
    expect(onNext).toHaveBeenCalledWith('applied');
    view.actions.find((a) => a.label === 'Skip & next')!.run();
    expect(onNext).toHaveBeenCalledWith('skipped');
    view.actions.find((a) => a.label === 'Stop queue')!.run();
    expect(onStop).toHaveBeenCalled();
  });
});

it.each([
  ['Upload Photograph', 'photo'], ['Candidate signature', 'signature'], ['Left thumb impression', 'thumb'], ['Class 10 certificate', 'class10'], ['Caste certificate', 'category_certificate'],
  ['Photo ID proof', null], ['Live photo', null], ['Photograph and signature', null], ['Handwritten declaration with signature', null], ['Other document', null],
])('%s → %s', (label, kind) => expect(fileKind(label)).toBe(kind));

it('shows the button only on official sites over https', () => {
  for (const u of ['https://upsconline.nic.in/a', 'https://ibps.in/']) expect(isOfficialPage(u)).toBe(true);
  for (const u of ['http://upsconline.nic.in/', 'https://upsc.gov.in.evil.com/', 'https://fakegov.in/', undefined]) expect(isOfficialPage(u)).toBe(false);
});
