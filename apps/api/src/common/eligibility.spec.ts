import { describe, expect, it } from 'vitest';
import { checkEligibility } from './eligibility';

const job = (description: string, title = 'Software Engineer') => ({ title, description });
const years = (description: string, max: number, title?: string) => checkEligibility(job(description, title), { maxYearsRequired: max });

describe('checkEligibility: years of experience', () => {
  it.each([
    ['0-1 years of experience', 1, true, 0],
    ['0 to 2 years of experience', 1, true, 0],
    ['1+ years of experience in software', 1, true, 1],
    ['1+ years of experience in software', 0, false, 1],
    ['Minimum 3 years of experience required', 1, false, 3],
    ['At least 3 years experience with Java', 2, false, 3],
    ['3-5 years of relevant experience', 2, false, 3],
    ['3-5 years of relevant experience', 3, true, 3],
    ['5 yrs experience', 3, false, 5],
    ['Two years of professional experience', 1, false, 2],
    ['two years of professional experience', 2, true, 2],
    ['3 – 5 years of hands-on experience', 1, false, 3],
    ['6 months of experience preferred', 0, true, 0],
  ])('%s (limit %i) -> eligible %s', (text, max, eligible, minYears) => {
    const r = years(text, max);
    expect(r.eligible).toBe(eligible);
    expect(r.minYears).toBe(minYears);
  });

  it('takes the LOWEST stated minimum', () => {
    const r = years('Freshers welcome. 2+ years of experience is a plus, 5 years of experience for the lead track.', 1);
    expect(r.eligible).toBe(true);
    expect(r.minYears).toBe(0);
    expect(years('Requires 2 years of experience in backend. Senior track needs 6 years of experience.', 1).minYears).toBe(2);
  });

  it.each(['freshers can apply', 'New grad role', 'Entry level position', 'No experience required', 'No prior experience needed'])(
    'treats "%s" as zero years',
    (text) => {
      const r = years(text, 0);
      expect(r.eligible).toBe(true);
      expect(r.minYears).toBe(0);
    },
  );

  it.each([
    'Founded in 2001, we have 10 years in business and counting.',
    'A company with 20+ years of history building great products.',
    'Candidates must be 18 years of age or older.',
    'We have been serving customers for over 15 years.',
    'Our team has 30 years of combined growth and excellence.',
    'The role is for 5 years, contract.',
  ])('ignores non-experience mention: %s', (text) => {
    const r = years(text, 0);
    expect(r.eligible).toBe(true);
    expect(r.minYears).toBeUndefined();
  });

  it('does not limit when maxYearsRequired is null or the text is silent', () => {
    expect(checkEligibility(job('10+ years of experience'), { maxYearsRequired: null }).eligible).toBe(true);
    expect(checkEligibility(job('We build things.'), { maxYearsRequired: 0 })).toEqual({ eligible: true });
    expect(checkEligibility({ title: null, description: null }, { maxYearsRequired: 0 })).toEqual({ eligible: true });
    expect(checkEligibility({}, {})).toEqual({ eligible: true });
  });

  it('gives a plain-English reason', () => {
    expect(years('Need 3+ years of experience', 1).reason).toBe('asks for 3+ years of experience (you set a limit of 1)');
  });

  it('treats "up to 2 years" as an open range', () => {
    expect(years('Up to 2 years of experience', 0).eligible).toBe(true);
  });
});

describe('checkEligibility: graduation years', () => {
  const grad = (text: string, mine: number[]) => checkEligibility(job(text), { graduationYears: mine });
  it.each([
    ['Class of 2025 only', [2025]],
    ['Open to 2025 graduates', [2025]],
    ['2025 batch hiring', [2025]],
    ['Batch of 2025', [2025]],
    ['Graduating in 2025', [2025]],
    ['Graduating in May 2025', [2025]],
    ['graduated in 2024', [2024]],
    ['2024/2025/2026 batch', [2024, 2025, 2026]],
    ['2024 and 2025 passouts', [2024, 2025]],
    ['2025 pass-outs', [2025]],
    ['2024-2026 batch', [2024, 2025, 2026]],
  ])('parses "%s"', (text, expected) => {
    expect(grad(text, [1999 + 1]).gradYears).toEqual(expected);
  });

  it('is eligible when the user shares a year, not eligible otherwise', () => {
    expect(grad('Batch of 2025', [2025, 2026]).eligible).toBe(true);
    expect(grad('2024/2025 batch', [2026]).eligible).toBe(false);
    expect(grad('2024/2025 batch', [2026]).reason).toContain('2024/2025');
    expect(grad('Class of 2024', [2025]).eligible).toBe(false);
  });

  it('passes jobs that state no year, and users with no list', () => {
    expect(grad('Great team, great pay.', [2025]).eligible).toBe(true);
    expect(grad('Founded in 2010, we ship fast. Join us in 2025!', [2026]).eligible).toBe(true);
    expect(checkEligibility(job('Class of 2025 only'), { graduationYears: [] }).eligible).toBe(true);
  });
});

describe('checkEligibility: titles', () => {
  it.each(['Senior Engineer', 'Sr. Developer', 'Sr Developer', 'Lead Data Scientist', 'Staff Engineer', 'Principal Engineer', 'Engineering Manager', 'Director of Engineering', 'Head of Data', 'Solutions Architect', 'VP Engineering'])(
    '%s is a senior role at a low limit',
    (title) => {
      const r = years('', 2, title);
      expect(r.eligible).toBe(false);
      expect(r.reason).toBe('Senior role');
    },
  );

  it('allows ordinary titles, and seniors when the limit is above 2 or unset', () => {
    expect(years('', 1, 'Software Engineer I').eligible).toBe(true);
    expect(years('', 1, 'Leadership Program Associate').eligible).toBe(true);
    expect(years('', 3, 'Senior Engineer').eligible).toBe(true);
    expect(checkEligibility({ title: 'Senior Engineer' }, {}).eligible).toBe(true);
  });
});
