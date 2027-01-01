import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateWaiting } from './finish-update';

const box = () => document.getElementById('qwikapply-banner')?.shadowRoot;
const text = () => box()?.querySelector('.t')?.textContent ?? '';

describe('updateWaiting', () => {
  const sendMessage = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('chrome', { runtime: { sendMessage } });
  });
  afterEach(() => {
    box()?.querySelector<HTMLButtonElement>('.x')?.click();
    sendMessage.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('says nothing when both scripts are from the same build', async () => {
    sendMessage.mockResolvedValue({ ok: true, data: { build: 'new' } });
    expect(await updateWaiting('new')).toBe(false);
    expect(box()).toBeUndefined();
  });

  it('restarts the extension and reloads the page on one press', async () => {
    const reload = vi.fn();
    sendMessage.mockImplementation(async (m: { type: string }) => ({ ok: true, data: m.type === 'state' ? { build: 'old' } : { reloading: true } }));
    expect(await updateWaiting('new', reload)).toBe(true);
    box()!.querySelector<HTMLButtonElement>('.a')!.click();
    await vi.advanceTimersByTimeAsync(2500);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'finishUpdate' });
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads the page also when the restart cuts the answer off', async () => {
    const reload = vi.fn();
    sendMessage.mockImplementation((m: { type: string }) => (m.type === 'finishUpdate' ? new Promise(() => undefined) : Promise.resolve({ ok: true, data: m.type === 'state' ? { build: 'old' } : { auto: false } })));
    await updateWaiting('new', reload);
    box()!.querySelector<HTMLButtonElement>('.a')!.click();
    await vi.advanceTimersByTimeAsync(8000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('restarts by itself in the tab that works by itself', async () => {
    sendMessage.mockImplementation(async (m: { type: string }) => ({ ok: true, data: m.type === 'state' ? { build: 'old' } : m.type === 'autoRun?' ? { auto: true } : { reloading: true } }));
    expect(await updateWaiting('new')).toBe(true);
    expect(sendMessage).toHaveBeenCalledWith({ type: 'finishUpdate' });
    expect(box()).toBeUndefined();
  });

  it('points to the icon when the old background script does not know the message', async () => {
    const reload = vi.fn();
    sendMessage.mockImplementation(async (m: { type: string }) => (m.type === 'state' ? { ok: true, data: { build: 'old' } } : { ok: true }));
    await updateWaiting('new', reload);
    box()!.querySelector<HTMLButtonElement>('.a')!.click();
    await vi.advanceTimersByTimeAsync(2500);
    expect(text()).toContain('Click the QwikApply icon');
    expect(reload).not.toHaveBeenCalled();
  });
});
