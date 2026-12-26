import { readSponsorship, scoreByRules } from '../shared/rules';
import type { LinkedInJobFacts } from '../shared/types';

const NAMES: Record<string, string> = { 'united kingdom': 'UK', 'united states': 'US' };
const countryName = (c: string) => NAMES[c] ?? c.replace(/\b[a-z]/g, (l) => l.toUpperCase());

/** What the user should know about visas for this job, in one sentence, or null when there is nothing to say. */
export function visaLine(facts: LinkedInJobFacts, description: string): string | null {
  const { home, countries, sponsorCountries } = facts;
  if (!home.length || countries.some((c) => c === 'worldwide' || home.includes(c))) return null;
  const says = readSponsorship(description, new Set(countries))?.says;
  if (says === 'offered') return 'The post offers a visa.';
  if (says === 'unlikely') return 'The post says no visa is offered, or that you need the right to work already.';
  const listed = countries.length ? sponsorCountries.filter((c) => countries.includes(c)) : sponsorCountries;
  if (listed.length) return `The employer may sponsor a visa: it is on the official sponsor list for ${listed.map(countryName).join(', ')}.`;
  if (says === 'relocation') return 'The post offers help with moving, but does not mention a visa.';
  return countries.length ? 'This job is abroad, and nothing shows that the employer sponsors a visa.' : null;
}

/** Abroad, and neither the post nor an official list shows that the employer sponsors a visa. */
export function needsVisa(facts: LinkedInJobFacts, description: string): boolean {
  const line = visaLine(facts, description);
  return !!line && !/offers a visa|may sponsor/.test(line);
}

/** From here on, a press on "Fill next job" fills the form right away. Below it the user decides first. */
export const GOOD_FIT = 60;

export const jobFit = (facts: LinkedInJobFacts, title: string, description: string) =>
  facts.profile && description ? scoreByRules({ title, description }, { ...facts.profile, skills: new Set(facts.profile.skills) }) : null;

/** How well the open job fits the user's resume, and its visa line. Worked out in the page: the description goes nowhere. */
export function jobVerdict(facts: LinkedInJobFacts, title: string, description: string): string {
  const fit = jobFit(facts, title, description);
  return [fit && `Fit ${fit.score}%. ${fit.reason}`, visaLine(facts, description)].filter(Boolean).join(' ');
}
