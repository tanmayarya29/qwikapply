import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCheckRound } from './check-round';

let mem: Record<string, any>;
let d: any;
const task = (id: string, checkUrl: string | null) => ({ applicationId: id, jobTitle: '', company: '', url: '', platform: '', checkUrl });
beforeEach(() => {
  mem = {};
  d = {
    memory: { get: async (k: string) => ({ [k]: structuredClone(mem[k]) }), set: async (v: any) => void Object.assign(mem, structuredClone(v)), remove: async (k: string) => void delete mem[k] },
    tasks: async () => [task('a', 'https://x/a'), task('login', null), task('b', 'https://x/b')],
    openTab: vi.fn(async () => 7),
    goTo: vi.fn(async () => undefined),
    fill: vi.fn(async () => undefined),
    say: vi.fn(async () => undefined),
    sleep: async () => undefined,
  };
});

describe('the waiting checks, one after another', () => {
  it('opens only forms that wait for a check, in one tab, and ends after the last', async () => {
    const r = createCheckRound(d);
    expect(await r.start()).toEqual({ total: 2 });
    await r.loaded(7);
    expect(d.fill).toHaveBeenLastCalledWith(7, { applicationId: 'a', left: 1 });
    await r.next(7, 'a', true);
    await r.next(7, 'a', true); // told twice: the page and the tab's next page both saw it
    await r.loaded(7);
    expect(d.fill).toHaveBeenLastCalledWith(7, { applicationId: 'b', left: 0 });
    await r.next(7, 'b', false);
    expect(d.goTo.mock.calls.map((c: any) => c[1])).toEqual(['https://x/a', 'https://x/b']);
    expect(d.say).toHaveBeenCalledWith(7, 'That was the last one. 1 sent.');
    expect(await r.has(7)).toBe(false);
  });

  it('leaves other tabs alone, and stops when asked', async () => {
    const r = createCheckRound(d);
    await r.start();
    await r.loaded(8);
    await r.next(8, 'a', true);
    await r.stop(8);
    expect(d.fill).not.toHaveBeenCalled();
    expect(await r.has(7)).toBe(true);
    await r.stop(7);
    await r.next(7, 'a', true);
    expect(d.goTo).toHaveBeenCalledTimes(1);
  });

  it('says so when nothing waits', async () => {
    d.tasks = async () => [task('login', null)];
    await expect(createCheckRound(d).start()).rejects.toThrow('No checks are waiting.');
    expect(d.openTab).not.toHaveBeenCalled();
  });
});
