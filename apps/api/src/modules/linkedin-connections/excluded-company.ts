import { companyKeys } from './company-names';

/**
 * Is this one of the companies the user keeps out, such as their employer? "Globex" also covers "Globex Inc." and an address
 * at globex.com, but not another company with the word in its name.
 */
export function isExcludedCompany(list: unknown, name: string | null | undefined, email?: string): boolean {
  if (!Array.isArray(list) || !list.length) return false;
  const company = companyKeys(name);
  const domain = (email?.split('@')[1] ?? '').toLowerCase().split('.').slice(0, -1);
  return list.some((entry) => {
    const key = typeof entry === 'string' ? companyKeys(entry) : null;
    return !!key && (company?.core === key.core || domain.includes(key.key.replace(/ /g, '')));
  });
}
