import { describe, expect, it } from 'vitest';
import {
  applyingNowText, canRemove, canResume, canRetry, maybeSent, descriptionBlocks, platformLabel,
  searchApplications, shortLocation, sortApplications, submittedAnswers,
} from './application-view';

const mk = (company: string, title: string, createdAt: string) => ({ job: { title, company: { name: company } }, createdAt });

describe('search and sort', () => {
  const items = [mk('Zed', 'Backend Engineer', '2026-01-02'), mk('acme', 'Designer', '2026-01-03'), mk('Beta', 'Engineer', '2026-01-01')];
  it('matches company or role, case-insensitively, all words', () => {
    expect(searchApplications(items, 'ACME').map((a) => a.job.company.name)).toEqual(['acme']);
    expect(searchApplications(items, 'engineer').length).toBe(2);
    expect(searchApplications(items, 'zed engineer').length).toBe(1);
    expect(searchApplications(items, '   ')).toBe(items);
    expect(searchApplications(items, 'nope')).toEqual([]);
  });
  it('sorts newest, oldest and company A-Z without mutating', () => {
    expect(sortApplications(items, 'newest').map((a) => a.createdAt)).toEqual(['2026-01-03', '2026-01-02', '2026-01-01']);
    expect(sortApplications(items, 'oldest').map((a) => a.createdAt)).toEqual(['2026-01-01', '2026-01-02', '2026-01-03']);
    expect(sortApplications(items, 'company').map((a) => a.job.company.name)).toEqual(['acme', 'Beta', 'Zed']);
    expect(items[0].job.company.name).toBe('Zed');
  });
});

describe('action visibility', () => {
  const base = { status: 'failed', lastError: 'timeout', submitAttemptedAt: null, openInboxItems: 0 };
  it('offers Retry on a failed run with a fixable reason', () => expect(canRetry(base)).toBe(true));
  it('never offers Retry after a submit attempt', () => expect(canRetry({ ...base, submitAttemptedAt: '2026-01-01' })).toBe(false));
  it.each(['Job no longer open', 'rejected_by_user', '404 not found'])('hides Retry for terminal reason %s', (lastError) => {
    expect(canRetry({ ...base, lastError })).toBe(false);
  });
  it('hides Retry unless failed', () => expect(canRetry({ ...base, status: 'needs_input' })).toBe(false));
  it('offers Resume only when needs_input, answered and no submit attempt', () => {
    const n = { ...base, status: 'needs_input', lastError: 'human_input' };
    expect(canResume(n)).toBe(true);
    expect(canResume({ ...n, openInboxItems: 1 })).toBe(false);
    expect(canResume({ ...n, submitAttemptedAt: '2026-01-01' })).toBe(false);
    expect(canResume({ ...n, lastError: 'requires_extension' })).toBe(false);
    expect(canResume(base)).toBe(false);
  });
  it('blocks Remove while a run is live', () => {
    expect(canRemove({ status: 'applying' })).toBe(false);
    expect(canRemove({ status: 'queued' })).toBe(false);
    expect(canRemove({ status: 'failed' })).toBe(true);
  });
});

describe('submittedAnswers', () => {
  const entry = (status: string, metadata: unknown) => ({ id: status, applicationId: 'a', status, details: null, automated: true, metadata, createdAt: '2026-01-01' }) as never;
  it('reads question/answer rows from the SUBMITTED entry', () => {
    const rows = submittedAnswers({ timeline: [entry('FILLING', null), entry('SUBMITTED', { submittedAnswers: [{ label: 'Phone', value: '555', required: true }, { label: '', value: 'x' }, { label: 'Why us?', value: 'Fit' }] })] });
    expect(rows).toEqual([{ label: 'Phone', value: '555' }, { label: 'Why us?', value: 'Fit' }]);
  });
  it('says what the app agreed to, signed and wrote', () => {
    const rows = submittedAnswers({ timeline: [entry('SUBMITTED', { submittedAnswers: [{ label: 'Terms', value: 'Ticked', by: 'agreed', text: 'Be kind.' }, { label: 'Why us?', value: 'Fit', by: 'someone' }] })] });
    expect(rows).toEqual([{ label: 'Terms', value: 'Ticked', by: 'agreed', text: 'Be kind.' }, { label: 'Why us?', value: 'Fit' }]);
  });
  it('is empty when nothing was recorded', () => {
    expect(submittedAnswers({ timeline: [entry('SUBMITTED', null)] })).toEqual([]);
    expect(submittedAnswers({ timeline: undefined })).toEqual([]);
  });
});

describe('descriptionBlocks', () => {
  it('splits paragraphs and groups bullet lines', () => {
    expect(descriptionBlocks('About us\nWe build.\n\n- Go\n- SQL\n* Rust\n\nApply now')).toEqual([
      { kind: 'p', text: 'About us\nWe build.' },
      { kind: 'ul', items: ['Go', 'SQL', 'Rust'] },
      { kind: 'p', text: 'Apply now' },
    ]);
  });
  it('strips HTML instead of keeping tags', () => {
    const b = descriptionBlocks('<p>Hello <script>alert(1)</script>&amp; welcome</p><ul><li>One</li><li>Two</li></ul>');
    expect(JSON.stringify(b)).not.toContain('<');
    expect(b).toContainEqual({ kind: 'ul', items: ['One', 'Two'] });
    expect(descriptionBlocks(null)).toEqual([]);
  });
});

describe('labels', () => {
  it('names platforms and the applying pill', () => {
    expect(platformLabel('greenhouse')).toBe('Greenhouse');
    for (const p of ['generic', 'custom', ' Direct ', null]) expect(platformLabel(p)).toBe('Company site');
    expect(platformLabel('job_alert')).toBe('Job alert email');
    expect(platformLabel('foo')).toBe('Foo');
    expect(applyingNowText('Acme', 'Filling the form')).toBe('Applying now: Acme — Filling the form');
    expect(applyingNowText('Acme', undefined)).toBe('Applying now: Acme');
  });
});

describe('shortLocation', () => {
  it('keeps ordinary places and cuts long lists', () => {
    expect(shortLocation('Bengaluru, India')).toBe('Bengaluru, India');
    const many = Array.from({ length: 150 }, (_, i) => `Country ${i}`).join(', ');
    expect(shortLocation(many)).toBe('Country 0, Country 1, Country 2, Country 3, Country 4 and 145 more');
    expect(shortLocation('x'.repeat(300)).length).toBeLessThanOrEqual(60);
  });
});

describe('maybeSent', () => {
  it('is true when a pressed Submit was neither confirmed nor refused', () => {
    const app = { status: 'needs_input', lastError: 'submit_unconfirmed', submitAttemptedAt: '2026-01-01T00:00:00Z' };
    expect(maybeSent(app)).toBe(true);
    expect(maybeSent({ ...app, lastError: 'requires_extension' })).toBe(true);
    expect(maybeSent({ ...app, lastError: 'submit_rejected' })).toBe(false);
    expect(maybeSent({ ...app, submitAttemptedAt: null })).toBe(false);
    expect(maybeSent({ ...app, status: 'submitted' })).toBe(false);
  });
});
