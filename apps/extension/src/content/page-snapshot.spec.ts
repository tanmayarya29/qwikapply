import { describe, expect, it } from 'vitest';
import { buildPageSnapshot, safeSnapshotUrl } from './page-snapshot';

describe('page-snapshot', () => {
  it('strips query parameters and hashes from URLs', () => {
    expect(safeSnapshotUrl('https://jobs.lever.co/acme/123?token=secret#apply')).toBe('https://jobs.lever.co/acme/123');
  });

  it('captures headings, buttons, alerts, and fields without leaking values', () => {
    document.body.innerHTML = `
      <div role="dialog">
        <h2>Apply to Acme</h2>
        <label for="email">Email*</label>
        <input id="email" type="email" value="me@secret.example" required />
        <label for="note">Note</label>
        <textarea id="note">private draft text</textarea>
        <button>Next</button>
      </div>
      <div role="alert">Please check your entries</div>`;
    const snap = buildPageSnapshot(document, 'https://www.linkedin.com/jobs/view/42?trk=foo');
    expect(snap.url).toBe('https://www.linkedin.com/jobs/view/42');
    expect(snap.hasModal).toBe(true);
    expect(snap.headings).toContain('Apply to Acme');
    expect(snap.buttons).toContain('Next');
    expect(snap.alerts).toContain('Please check your entries');
    expect(JSON.stringify(snap)).not.toContain('me@secret.example');
    expect(JSON.stringify(snap)).not.toContain('private draft text');
    expect(snap.fields?.find((f) => f.label.includes('Email'))).toMatchObject({ fieldType: 'email', required: true, hasValue: true });
  });

  it('omits password/sensitive inputs from fields while setting hasPasswordInput, and reads submit input value', () => {
    document.body.innerHTML = `
      <form>
        <label for="u">Username</label><input id="u" type="text" value="alice" />
        <label for="pw">Password</label><input id="pw" type="password" value="s3cr3t!" />
        <label for="otp">Code</label><input id="otp" type="text" autocomplete="one-time-code" value="123456" />
        <input type="submit" value="Sign In" />
      </form>`;
    const snap = buildPageSnapshot(document, 'https://example.com/login');
    expect(snap.hasPasswordInput).toBe(true);
    expect(snap.fields?.some((f) => f.fieldType === 'password')).toBe(false);
    expect(snap.fields?.some((f) => f.label === 'Code')).toBe(false);
    expect(snap.buttons).toContain('Sign In');
    expect(JSON.stringify(snap)).not.toContain('s3cr3t!');
    expect(JSON.stringify(snap)).not.toContain('123456');
  });
});
