import { describe, expect, it, vi } from 'vitest';
import { runScheduled } from './scheduled-job';

function setup(lock = true, upsert = vi.fn(async (_: any) => ({}))) {
  const logger = { debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const deps: any = { prisma: { scheduledJob: { upsert } }, ephemeral: { acquireLock: vi.fn(async () => lock) }, logger };
  return { deps, upsert, logger };
}

describe('runScheduled', () => {
  it('records the start and the good end, and returns the result', async () => {
    const { deps, upsert } = setup();
    expect(await runScheduled(deps, 'x', 60, async () => 7)).toBe(7);
    expect(deps.ephemeral.acquireLock).toHaveBeenCalledWith('cron:x', 60);
    expect(upsert.mock.calls[0][0].update).toMatchObject({ ok: null, finishedAt: null, runs: { increment: 1 } });
    expect(upsert.mock.calls[1][0].update).toMatchObject({ ok: true, finishedAt: expect.any(Date), error: null });
  });
  it('records a failure instead of throwing', async () => {
    const { deps, upsert, logger } = setup();
    expect(await runScheduled(deps, 'x', 60, async () => { throw new Error('boom'); })).toBeNull();
    expect(upsert.mock.calls[1][0].update).toMatchObject({ ok: false, error: 'boom' });
    expect(logger.error).toHaveBeenCalled();
  });
  it('does nothing when another instance has the tick', async () => {
    const { deps, upsert } = setup(false);
    const fn = vi.fn();
    expect(await runScheduled(deps, 'x', 60, fn)).toBeNull();
    expect(fn).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });
  it('still runs the job when the record cannot be saved', async () => {
    const { deps } = setup(true, vi.fn(async () => { throw new Error('db'); }));
    expect(await runScheduled(deps, 'x', 60, async () => 'done')).toBe('done');
  });
});
