import { matchOption } from './option-match';

/** Questions that take several choices. The answer is kept as one text with a choice per line. */

const NUMBER: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const SAYS_SEVERAL = /\b(?:select|choose|check|tick|mark|pick) (?:all|any|multiple|several|as many)\b|\ball that apply\b|\b(?:select|choose|pick) (?:one or more|at least one)\b/i;
const LIMIT = /\b(?:up to|(?:a )?max(?:imum)?(?: of)?|no more than)\s+(\d{1,2}|one|two|three|four|five)\b(?!\s*(?:years?|yrs?|months?|weeks?|days?|hours?|words?|characters?|%|percent|k\b))/i;

/** The most choices a question allows, when its text says so. */
export function choiceLimit(label: string): number | null {
  const m = LIMIT.exec(label);
  return m ? NUMBER[m[1].toLowerCase()] ?? Number(m[1]) : null;
}

/** Does the text of a list question ask for several choices? For questions stored before the form's own type was kept. */
export const asksForSeveral = (label: string): boolean => SAYS_SEVERAL.test(label) || (choiceLimit(label) ?? 0) > 1;

export const splitChoices = (answer: string): string[] => [...new Set(answer.split('\n').map((s) => s.trim()).filter(Boolean))];
export const joinChoices = (choices: string[]): string => choices.join('\n');

/** The form's own choices for a saved answer. Several fit only a question that takes several, and only when each one does. */
export function matchChoices(answer: string, options: string[], multiple = false): string | null {
  const parts = splitChoices(answer);
  if (parts.length < 2) return matchOption(answer, options);
  if (!multiple) return null;
  const found = parts.map((p) => matchOption(p, options));
  return found.every((o): o is string => o !== null) && new Set(found).size === parts.length ? joinChoices(found as string[]) : null;
}
