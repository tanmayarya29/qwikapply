import { expect, it } from 'vitest';
import { isExcludedCompany } from './excluded-company';

it('keeps out the company under each form of its name, and its addresses', () => {
  for (const name of ['Globex', 'globex ', 'Globex Inc.', 'GLOBEX']) expect(isExcludedCompany(['globex'], name)).toBe(true);
  expect(isExcludedCompany(['Globex'], 'A Staffing Agency', 'asha@careers.globex.com')).toBe(true);
  for (const name of ['Globex Help Desk', 'Proglobex', 'Acme']) expect(isExcludedCompany(['globex'], name, 'jobs@proglobex.com')).toBe(false);
  expect(isExcludedCompany(['', '  '], 'Acme', 'jobs@acme.com')).toBe(false);
  expect(isExcludedCompany(null, 'Globex')).toBe(false);
});
