import { describe, expect, it } from 'vitest';
import { diffBullets, pairExperience } from './resume-diff';

describe('diffBullets', () => {
  it('splits kept, removed and added bullets', () => {
    const d = diffBullets(['Built APIs', 'Ran on-call', 'Wrote docs'], ['built apis.', 'Designed REST APIs', 'Ran on-call']);
    expect(d.kept).toEqual(['built apis.', 'Ran on-call']);
    expect(d.added).toEqual(['Designed REST APIs']);
    expect(d.removed).toEqual(['Wrote docs']);
  });
  it('handles empty input', () => {
    expect(diffBullets([], [])).toEqual({ kept: [], removed: [], added: [] });
  });
});

describe('pairExperience', () => {
  it('matches roles by company and title', () => {
    const o = [{ company: 'Example Corp', title: 'Engineer' }];
    const t = [{ company: 'EXAMPLE CORP.', title: 'engineer' }, { company: 'Other', title: 'Engineer' }];
    const p = pairExperience(o, t);
    expect(p[0].original).toBe(o[0]);
    expect(p[1].original).toBeNull();
  });
});
