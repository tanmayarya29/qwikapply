import { describe, it, expect } from 'vitest';
import { rateSiteId } from './rate-limiter.service';

describe('rateSiteId', () => {
  it('paces multi-tenant ATSs per employer board', () => {
    expect(rateSiteId('greenhouse', 'Rubrik')).toBe('greenhouse:rubrik');
    expect(rateSiteId('lever', 'palantir')).toBe('lever:palantir');
    expect(rateSiteId('workable', 'HuggingFace')).toBe('workable:huggingface');
    expect(rateSiteId('smartrecruiters', 'BoschGroup')).toBe('smartrecruiters:boschgroup');
  });
  it('falls back to the platform when no board is known or the platform is single-tenant', () => {
    expect(rateSiteId('greenhouse', null)).toBe('greenhouse');
    expect(rateSiteId('linkedin', 'x')).toBe('linkedin');
    expect(rateSiteId('custom', 'acme')).toBe('custom');
  });
});
