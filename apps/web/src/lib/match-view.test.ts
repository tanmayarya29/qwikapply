import { describe, expect, it } from 'vitest';
import { emptyJobsMessage, freshnessLine } from './match-view';

describe('emptyJobsMessage', () => {
  it('names the next useful step', () => {
    expect(emptyJobsMessage({ minScore: 80, follows: 0, roles: 0 }).title).toBe('No matches at that level');
    expect(emptyJobsMessage({ minScore: 0, follows: 0, roles: 0 }).action?.href).toBe('/settings');
    expect(emptyJobsMessage({ minScore: 0, follows: 0, roles: 2 }).action).toBeUndefined();
    expect(emptyJobsMessage({ minScore: 0, follows: 3, roles: 0 }).title).toBe('No matches yet');
  });
});

describe('emptyJobsMessage with a date filter', () => {
  it('points at the date, not at the setup', () => {
    expect(emptyJobsMessage({ minScore: 80, posted: 'day', follows: 0, roles: 0 }).title).toBe('No new matches in the last 24 hours');
  });
});

describe('emptyJobsMessage with a place filter', () => {
  it('says what to change', () => {
    expect(emptyJobsMessage({ minScore: 0, where: 'visa_likely', follows: 1, roles: 1 }).description).toMatch(/only with visa sponsorship/);
    expect(emptyJobsMessage({ minScore: 0, where: 'remote', follows: 1, roles: 1 }).title).toMatch(/open to your country/);
  });
});

describe('freshnessLine', () => {
  it('says what is new and how current it is', () => {
    const lastCheckedAt = new Date(Date.now() - 5 * 60_000).toISOString();
    expect(freshnessLine({ lastCheckedAt, checking: false, newToday: 4 })).toBe('4 posted in the last 24 hours. Company sites checked 5 min ago.');
    expect(freshnessLine({ lastCheckedAt: null, checking: true, newToday: 0 })).toBe('Checking company sites now.');
    expect(freshnessLine({ lastCheckedAt: null, checking: false, newToday: 0 })).toBe('Scored against your resume.');
    expect(freshnessLine(undefined)).toBe('Scored against your resume.');
  });
});
