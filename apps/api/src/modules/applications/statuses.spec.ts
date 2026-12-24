import { describe, it, expect } from 'vitest';
import { mapStateToStatus } from '../agents/core/state-machine';
import { skippedUpdate } from './statuses';

describe('skippedUpdate keeps status and stateMachineState coherent (finding 8)', () => {
  it('status is skipped and the state maps to skipped', () => {
    const u = skippedUpdate('rejected_by_user');
    expect(u).toEqual({ status: 'skipped', stateMachineState: 'skipped', lastError: 'rejected_by_user', nextRetryAt: null });
    expect(mapStateToStatus(u.stateMachineState)).toBe(u.status);
  });
  it('without a reason it leaves lastError alone', () => {
    expect(skippedUpdate()).toEqual({ status: 'skipped', stateMachineState: 'skipped' });
  });
});
