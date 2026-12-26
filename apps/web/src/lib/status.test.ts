import { describe, expect, it } from 'vitest';
import { applicationSkipReason, groupByStage, skipReason, plainFailureReason, scoreTone, stageOf, plainTimeline, timelineText } from './status';

describe('stageOf', () => {
  it.each([
    ['matched', 'queued'],
    ['queued', 'queued'],
    ['applying', 'in_progress'],
    ['needs_input', 'needs_you'],
    ['submitted', 'applied'],
    ['applied', 'applied'],
    ['interviewing', 'interviewing'],
    ['interview_scheduled', 'interviewing'],
    ['offered', 'offer'],
    ['offer', 'offer'],
    ['rejected', 'closed'],
    ['withdrawn', 'closed'],
    ['skipped', 'closed'],
    ['failed', 'failed'],
  ])('%s -> %s', (status, stage) => {
    expect(stageOf(status)).toBe(stage);
  });

  it('falls back to queued for unknown statuses', () => {
    expect(stageOf('something_new')).toBe('queued');
  });
});

describe('groupByStage', () => {
  it('buckets every stage, including empty ones', () => {
    const g = groupByStage([{ status: 'matched' }, { status: 'failed' }, { status: 'applying' }]);
    expect(g.queued).toHaveLength(1);
    expect(g.failed).toHaveLength(1);
    expect(g.in_progress).toHaveLength(1);
    expect(g.offer).toEqual([]);
  });
});

describe('plain language', () => {
  it('never leaks technical detail in failure reasons', () => {
    const r = plainFailureReason('Error: selector #submit-btn not found in frame 3 (FORM_FILLING)');
    expect(r).not.toMatch(/selector|FORM_FILLING|#submit/);
  });
  it('explains captcha and login in plain words', () => {
    expect(plainFailureReason('CAPTCHA detected')).toMatch(/human/);
    expect(plainFailureReason('login required')).toMatch(/sign in/);
  });
  it('maps timeline rows to sentences', () => {
    expect(timelineText({ status: 'SUBMITTED', details: 'Application submitted via greenhouse' })).toBe('Application sent');
    expect(timelineText({ status: 'NAVIGATING', details: 'Planned 12 fields on lever; opening https://x' })).not.toMatch(/Planned|lever/);
  });
  it('scores to tones', () => {
    expect(scoreTone(90)).toBe('great');
    expect(scoreTone(65)).toBe('good');
    expect(scoreTone(null)).toBe('fair');
  });
});

describe('resume and screenshot timeline entries', () => {
  const t = (status: string, details: string | null) => ({ id: status, applicationId: 'a', status, details, metadata: null, automated: true, createdAt: '2026-01-01T00:00:00Z' });
  it('shows which resume was sent and whether a screenshot exists', async () => {
    const { resumeSentLine, hasScreenshots, timelineText } = await import('./status');
    const app = { timeline: [t('SCREENSHOT', 'x'), t('RESUME', 'Resume sent: your original file')] };
    expect(resumeSentLine(app)).toBe('Resume sent: your original file');
    expect(hasScreenshots(app)).toBe(true);
    expect(resumeSentLine({ timeline: [] })).toBeNull();
    expect(hasScreenshots({ timeline: [] })).toBe(false);
    expect(timelineText({ status: 'SCREENSHOT', details: 'anything' })).toBe('Saved a screenshot of where it stopped');
  });
});

describe('not_eligible skips', () => {
  it('turns eligibility notes into plain reasons', () => {
    expect(skipReason('not_eligible: asks for 3+ years of experience')).toBe('Skipped: asks for 3+ years of experience');
    expect(skipReason('not_eligible: class of 2025 batch')).toBe('Skipped: meant for a different graduation year');
    expect(skipReason('not_eligible')).toMatch(/^Skipped: /);
    expect(skipReason('timeout')).toBeNull();
  });
  it('reads lastError, then the timeline, only for skipped applications', () => {
    expect(applicationSkipReason({ status: 'skipped', lastError: 'not_eligible: 5 years', timeline: [] })).toBe('Skipped: asks for 5+ years of experience');
    expect(applicationSkipReason({ status: 'skipped', lastError: null, timeline: [{ details: 'not_eligible: 2 yrs' }] as never })).toBe('Skipped: asks for 2+ years of experience');
    expect(applicationSkipReason({ status: 'failed', lastError: 'not_eligible', timeline: [] })).toBeNull();
    // What the API really writes: the error field says only not_eligible, the detail is in the SKIPPED note.
    expect(applicationSkipReason({ status: 'skipped', lastError: 'not_eligible', timeline: [{ status: 'SKIPPED', details: 'Skipped: asks for 3+ years of experience (you set a limit of 1)' }] as never })).toBe('Skipped: asks for 3+ years of experience');
    expect(applicationSkipReason({ status: 'skipped', lastError: 'not_eligible', timeline: [{ status: 'SKIPPED', details: 'Skipped: is for the 2023 graduating batch (you chose 2025, 2026)' }] as never })).toBe('Skipped: meant for a different graduation year');
    expect(applicationSkipReason({ status: 'skipped', lastError: 'skipped_by_user', timeline: [{ status: 'SKIPPED', details: 'Skipped: you skipped this' }] as never })).toBeNull();
  });
  it('says which terms made it leave a job alone', () => {
    expect(applicationSkipReason({ status: 'skipped', lastError: 'terms_binding', timeline: [] })).toMatch(/bind you beyond the application/);
    expect(applicationSkipReason({ status: 'skipped', lastError: 'terms_untrue', timeline: [] })).toMatch(/without help/);
    expect(timelineText({ status: 'SKIPPED', details: 'The form asks you to accept terms: “NDA”. Nothing was sent.' })).toContain('“NDA”');
  });
  it('never shows the raw note', () => {
    expect(plainFailureReason('not_eligible: asks for 3+ years')).toBe('Skipped: asks for 3+ years of experience');
    expect(timelineText({ status: 'SKIPPED', details: 'not_eligible' })).toMatch(/^Skipped: /);
    expect(timelineText({ status: 'SKIPPED', details: null })).toBe('Skipped');
  });
});

describe('plainTimeline', () => {
  const at = '2026-12-24T10:00:00Z';
  const row = (status: string, details: string) => ({ id: status, applicationId: 'a', status, details, automated: false, metadata: null, createdAt: at });
  it('shows what the user did in our words, and ends with how the job was found', () => {
    const t = plainTimeline({ timeline: [row('OUTREACH', 'You asked for a referral')], createdAt: at, matchScore: 82, matchSource: 'ai' });
    expect(t.map((e) => e.text)).toEqual(['You asked for a referral', 'Found as a match for you, scored 82 by AI']);
  });
  it('does not repeat how it was found', () => {
    expect(plainTimeline({ timeline: [row('MATCHED', 'x')], createdAt: at, matchScore: 82, matchSource: 'ai' })).toHaveLength(1);
  });
});
