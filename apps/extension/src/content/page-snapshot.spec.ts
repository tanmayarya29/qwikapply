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
});
