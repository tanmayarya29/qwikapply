import { expect, it } from 'vitest';
import { nextStep, REACH_REST_KEY, REST_KEY, RUN_MS, restsAfter, restUntil } from './auto-run';

const NOW = 1_000_000_000;
const run = { tabId: 1, at: NOW, passed: 0 };

it('does one job at a time, and gives up a tab that hangs', () => {
  expect(nextStep(undefined, undefined, NOW)).toBe('start');
  expect(nextStep(run, undefined, NOW + 60_000)).toBe('wait');
  expect(nextStep(run, undefined, NOW + RUN_MS)).toBe('replace');
});

it('goes straight on after a job, and rests when there is nothing to do or someone stepped in', () => {
  expect(nextStep(undefined, restUntil('done', NOW), NOW)).toBe('start');
  for (const end of ['empty', 'closed', 'stopped'] as const) {
    expect(nextStep(undefined, restUntil(end, NOW), NOW + 59 * 60_000)).toBe('wait');
  }
  expect(nextStep(undefined, restUntil('closed', NOW), NOW + 61 * 60_000)).toBe('start');
});

it('applying and writing to people rest apart, unless someone stepped in', () => {
  expect(restsAfter('empty', false)).toEqual([REST_KEY]);
  expect(restsAfter('empty', true)).toEqual([REACH_REST_KEY]);
  expect(restsAfter('stopped', true)).toEqual([REST_KEY, REACH_REST_KEY]);
});
