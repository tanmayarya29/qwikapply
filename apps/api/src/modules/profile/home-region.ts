/** "Which state or province do you live in?" with only American and Canadian choices, asked of someone who lives elsewhere. Pure, no I/O. */
import { countriesIn } from '../matching/places';
import { isChoice, normalizeQuestion, type ResolverField } from './answer-resolver';

const REGIONS = new Set(
  ('alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine '
    + 'maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma oregon pennsylvania tennessee texas utah vermont virginia '
    + 'washington wisconsin wyoming alberta manitoba ontario quebec saskatchewan yukon newfoundland nunavut').split(' ')
    .concat(['new hampshire', 'new jersey', 'new mexico', 'new york', 'north carolina', 'north dakota', 'rhode island', 'south carolina', 'south dakota', 'west virginia', 'british columbia', 'new brunswick', 'nova scotia', 'prince edward island']),
);
const LIVES = /\b(?:state|province)\b.*\b(?:reside|residence|live|living|located|based)\b|\b(?:reside|residence|live|living|located|based|current)\b.*\b(?:state|province)\b|^(?:u s )?states?(?: or)?(?: (?:canadian )?province)?$/;
const OUTSIDE = /^(?:n a|not applicable|none|other)\b|\bnot in (?:the )?(?:us|u s|usa|united states|canada|above|north america)\b|\b(?:outside|do not reside|dont reside|international)\b/;

/** The form's choice for living elsewhere; null when it has none, so nothing on it is true; undefined for any other question. */
export function homeRegion(f: ResolverField, country: string | null | undefined): string | null | undefined {
  const home = countriesIn(country ?? '');
  if (!isChoice(f) || !home.size || home.has('united states') || home.has('canada') || !LIVES.test(normalizeQuestion(f.label))) return undefined;
  const plain = f.options!.map((o) => ({ o, t: normalizeQuestion(o.replace(/^\s*\((?:US|USA|CAN|CA)\)\s*/i, '').replace(/[’']/g, '')) }));
  const regions = plain.filter(({ t }) => REGIONS.has(t)).length;
  if (regions < 8 || regions < f.options!.length * 0.6) return undefined;
  const outside = plain.filter(({ t }) => OUTSIDE.test(t));
  return outside.length === 1 ? outside[0].o : null;
}
