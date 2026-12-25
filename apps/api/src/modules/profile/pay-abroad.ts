/** A pay question on a job in another country: the figure means nothing without that country's currency. Pure, no I/O. */
import { countriesIn } from '../matching/places';
import { WORLDWIDE } from '../../common/remote-reach';

const EURO = ['ireland', 'germany', 'netherlands', 'france', 'spain', 'portugal', 'italy', 'austria', 'belgium', 'finland', 'greece', 'luxembourg', 'estonia', 'latvia', 'lithuania', 'slovakia', 'slovenia', 'cyprus', 'malta', 'croatia'];
const CURRENCY: Record<string, string> = {
  'united states': 'USD', 'united kingdom': 'GBP', canada: 'CAD', australia: 'AUD', 'new zealand': 'NZD', singapore: 'SGD', india: 'INR',
  switzerland: 'CHF', sweden: 'SEK', norway: 'NOK', denmark: 'DKK', poland: 'PLN', japan: 'JPY', brazil: 'BRL', mexico: 'MXN',
  'united arab emirates': 'AED', 'saudi arabia': 'SAR', qatar: 'QAR', malaysia: 'MYR', israel: 'ILS',
  ...Object.fromEntries(EURO.map((c) => [c, 'EUR'])),
};

const title = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

export interface PayPlace { text: string; currency: string | null }

/** Where the job is, in words added to the question, or null when the job is at home or its place is not known. */
export function payPlace(job: { jobLocation?: string | null; jobCountries?: string[] }, homeCountry: string | null | undefined): PayPlace | null {
  const home = countriesIn(homeCountry ?? '');
  const named = [...countriesIn(job.jobLocation ?? '')];
  const countries = (named.length ? named : job.jobCountries ?? []).filter((c) => c !== WORLDWIDE);
  if (!home.size || !countries.length || countries.some((c) => home.has(c))) return null;
  const codes = new Set(countries.map((c) => CURRENCY[c] ?? ''));
  const currency = codes.size === 1 ? [...codes][0] || null : null;
  const where = countries.slice(0, 3).sort().map(title).join(', ');
  return { currency, text: currency ? `(job in ${where}: amount in ${currency})` : `(job in ${where}: say the currency)` };
}

/** The end of a question we added the place to. */
export const PAY_PLACE_RE = /\(job in [^()]+: (?:amount in ([A-Z]{3})|say the currency)\)\s*$/;
