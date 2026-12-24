import { describe, it, expect, beforeEach, vi } from 'vitest';
import { cascadePosition, closeWorkTab, openWorkTab } from './work-window';

function fakeChrome(local: Record<string, unknown> = {}) {
  let nextWin = 100;
  const live = new Set<number>();
  const c = {
    storage: { local: { get: vi.fn(async (k: string) => ({ [k]: local[k] })), set: vi.fn(async (o: Record<string, unknown>) => void Object.assign(local, o)) } },
    windows: {
      create: vi.fn(async () => { const id = nextWin++; live.add(id); return { id, tabs: [{ id: id + 1000 }] }; }),
      remove: vi.fn(async (id: number) => { live.delete(id); }),
      getAll: vi.fn(async () => [...live].map((id) => ({ id }))),
    },
    tabs: { create: vi.fn(async () => ({ id: 7 })), remove: vi.fn(async () => undefined) },
  };
  (globalThis as any).chrome = c;
  return c;
}

describe('work windows', () => {
  let c: ReturnType<typeof fakeChrome>;
  beforeEach(() => { c = fakeChrome(); });

  it('cascades by 40px', () => {
    expect(cascadePosition(0)).toEqual({ left: 40, top: 40 });
    expect(cascadePosition(2)).toEqual({ left: 120, top: 120 });
  });
  it('opens an unfocused normal window, cascading the next one, and returns the window id', async () => {
    const a = await openWorkTab('https://example.test/a');
    const b = await openWorkTab('https://example.test/b');
    expect(a).toEqual({ tabId: 1100, windowId: 100 });
    expect(b.windowId).toBe(101);
    expect(c.windows.create.mock.calls[0][0]).toMatchObject({ url: 'https://example.test/a', focused: false, type: 'normal', state: 'normal', width: 1024, height: 768, left: 40, top: 40 });
    expect(c.windows.create.mock.calls[1][0]).toMatchObject({ left: 80, top: 80 });
    expect(c.tabs.create).not.toHaveBeenCalled();
  });
  it('with the setting off, opens a background tab and closing removes only the tab', async () => {
    c = fakeChrome({ workWindows: false });
    const t = await openWorkTab('https://example.test/a');
    expect(t).toEqual({ tabId: 7 });
    expect(c.tabs.create).toHaveBeenCalledWith({ url: 'https://example.test/a', active: false });
    await closeWorkTab(t.tabId, t.windowId);
    expect(c.tabs.remove).toHaveBeenCalledWith(7);
    expect(c.windows.remove).not.toHaveBeenCalled();
  });
  it('closing a work tab removes its window, and a freed slot is reused', async () => {
    const a = await openWorkTab('https://example.test/a');
    await closeWorkTab(a.tabId, a.windowId);
    expect(c.windows.remove).toHaveBeenCalledWith(100);
    expect(c.tabs.remove).not.toHaveBeenCalled();
    await openWorkTab('https://example.test/b');
    expect(c.windows.create.mock.calls[1][0]).toMatchObject({ left: 40, top: 40 });
  });
  it('falls back to a background tab when windows cannot be created', async () => {
    c.windows.create.mockRejectedValueOnce(new Error('no'));
    expect(await openWorkTab('https://example.test/a')).toEqual({ tabId: 7 });
  });
});
