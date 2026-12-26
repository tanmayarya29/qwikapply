import { expect, it } from 'vitest';
import { isExcludedCompany } from './excluded-company';

it('keeps out the company under each form of its name, and its addresses', () => {
  for (const name of ['Visa', 'visa ', 'Visa Inc.', 'VISA']) expect(isExcludedCompany(['visa'], name)).toBe(true);
  expect(isExcludedCompany(['Visa'], 'A Staffing Agency', 'asha@careers.visa.com')).toBe(true);
  for (const name of ['Visa Help Desk', 'Provisa', 'Acme']) expect(isExcludedCompany(['visa'], name, 'jobs@provisa.com')).toBe(false);
  expect(isExcludedCompany(['', '  '], 'Acme', 'jobs@acme.com')).toBe(false);
  expect(isExcludedCompany(null, 'Visa')).toBe(false);
});
