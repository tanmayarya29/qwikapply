import { expect, it } from 'vitest';
import { PENDING_MS, afterLoad } from './after-submit';

const p = (pressed: boolean) => ({ applicationId: 'a', pressed, at: 1000 });

it('reads the page that follows the form', () => {
  expect(afterLoad(undefined, { sent: true }, 2000)).toEqual({ report: null, forget: false });
  expect(afterLoad(p(true), { sent: true }, 2000)).toEqual({ report: 'submitted', forget: true });
  expect(afterLoad(p(false), { sent: true }, 2000)).toEqual({ report: 'submitted', forget: true });
  // Pressed for the user and nothing confirms it: never claimed as sent.
  expect(afterLoad(p(true), { sent: false }, 2000)).toEqual({ report: 'unconfirmed', forget: true });
  expect(afterLoad(p(true), null, 2000)).toEqual({ report: 'unconfirmed', forget: true });
  // The user moved to the next page of a long form.
  expect(afterLoad(p(false), { sent: false }, 2000)).toEqual({ report: null, forget: false });
  expect(afterLoad(p(false), null, 2000)).toEqual({ report: null, forget: true });
  expect(afterLoad(p(false), { sent: true }, 1001 + PENDING_MS)).toEqual({ report: null, forget: true });
});
