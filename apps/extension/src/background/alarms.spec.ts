import { expect, it, vi } from 'vitest';
import { keepAlarm } from './alarms';

it('starts a timer once, and leaves it alone each time the script wakes', async () => {
  const set = new Map<string, { periodInMinutes: number }>();
  const alarms = { get: vi.fn(async (n: string) => set.get(n)), create: vi.fn(async (n: string, i: { periodInMinutes: number }) => void set.set(n, i)) };
  await keepAlarm(alarms, 'auto', 5);
  await keepAlarm(alarms, 'auto', 5);
  expect(alarms.create).toHaveBeenCalledTimes(1);
  await keepAlarm(alarms, 'auto', 10); // a new version waits longer
  expect(alarms.create).toHaveBeenCalledTimes(2);
});
