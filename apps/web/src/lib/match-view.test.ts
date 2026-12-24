import { describe, expect, it } from 'vitest';
import { emptyJobsMessage } from './match-view';

describe('emptyJobsMessage', () => {
  it('names the next useful step', () => {
    expect(emptyJobsMessage({ minScore: 80, follows: 0, roles: 0 }).title).toBe('No matches at that level');
    expect(emptyJobsMessage({ minScore: 0, follows: 0, roles: 0 }).action?.href).toBe('/settings');
    expect(emptyJobsMessage({ minScore: 0, follows: 0, roles: 2 }).action).toBeUndefined();
    expect(emptyJobsMessage({ minScore: 0, follows: 3, roles: 0 }).title).toBe('No matches yet');
  });
});
