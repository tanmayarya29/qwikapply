import { afterEach, expect, it, vi } from 'vitest';
import { banner } from './banner';

afterEach(() => vi.useRealTimers());

it('moves into an open dialog, where it can be pressed, and back out when the dialog goes', () => {
  vi.useFakeTimers();
  const run = vi.fn();
  banner('Hello', { label: 'Go', run });
  const host = document.getElementById('qwikapply-banner')!;
  expect(host.parentNode).toBe(document.documentElement);
  const dialog = document.createElement('dialog');
  dialog.setAttribute('open', '');
  const seen = vi.fn();
  dialog.addEventListener('click', seen);
  document.body.append(dialog);
  vi.advanceTimersByTime(400);
  expect(host.parentNode).toBe(dialog);
  host.shadowRoot!.querySelector<HTMLButtonElement>('.a')!.click();
  expect(run).toHaveBeenCalledOnce();
  expect(seen).not.toHaveBeenCalled();
  dialog.remove();
  vi.advanceTimersByTime(400);
  expect(host.parentNode).toBe(document.documentElement);
  host.shadowRoot!.querySelector<HTMLButtonElement>('.x')!.click();
  vi.advanceTimersByTime(400);
  expect(document.getElementById('qwikapply-banner')).toBeNull();
});
