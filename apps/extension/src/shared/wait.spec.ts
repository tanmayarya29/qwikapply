// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { looks, wait } from './wait';

const hide = (hidden: boolean) => Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  hide(false);
});

it('looks longer for what LinkedIn draws in a tab nobody looks at', () => {
  hide(false);
  expect(looks(20)).toBe(20);
  hide(true);
  expect(looks(20)).toBe(160);
});

describe('wait', () => {
  it('asks the background script in a tab nobody looks at, and goes on when it answers', async () => {
    vi.useFakeTimers(); // stands for timers that Chrome holds back
    const sendMessage = vi.fn(async () => ({ ok: true, data: { ok: true } }));
    vi.stubGlobal('chrome', { runtime: { id: 'x', sendMessage } });
    hide(true);
    await wait(500);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'wait', ms: 500 });
  });
  it('keeps its own time when an older background script answers with nothing', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('chrome', { runtime: { id: 'x', sendMessage: vi.fn(async () => ({ ok: true })) } });
    hide(true);
    const over = vi.fn();
    void wait(500).then(over);
    await vi.advanceTimersByTimeAsync(400);
    expect(over).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(over).toHaveBeenCalled();
  });
  it('uses its own timer where the user looks, and when nobody answers', async () => {
    const sendMessage = vi.fn(async () => Promise.reject(new Error('gone')));
    vi.stubGlobal('chrome', { runtime: { id: 'x', sendMessage } });
    await wait(5);
    expect(sendMessage).not.toHaveBeenCalled();
    hide(true);
    await wait(5);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});
