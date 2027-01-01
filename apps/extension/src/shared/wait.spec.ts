// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { wait } from './wait';

const hide = (hidden: boolean) => Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  hide(false);
});

describe('wait', () => {
  it('asks the background script in a tab nobody looks at, and goes on when it answers', async () => {
    vi.useFakeTimers(); // stands for timers that Chrome holds back
    const sendMessage = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('chrome', { runtime: { id: 'x', sendMessage } });
    hide(true);
    await wait(500);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'wait', ms: 500 });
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
