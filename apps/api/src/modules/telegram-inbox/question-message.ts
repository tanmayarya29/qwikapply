import type { TelegramButton } from '../telegram/telegram.service';
import type { InboxQuestion } from '../inbox/inbox.types';

export interface AskedGroup {
  id: string;
  question: InboxQuestion;
  jobs: { company: string }[];
}

/** Longer lists, such as every country, are answered by typing and then choosing among the matches. */
export const MOST_BUTTONS = 12;
const LONG_OPTION = 32;
const YES_NO = ['Yes', 'No'];

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

export const choicesOf = (q: InboxQuestion): string[] | null => (q.options?.length ? q.options : q.fieldType === 'checkbox' ? YES_NO : null);

function whoAsks(jobs: { company: string }[]): string {
  const names = [...new Set(jobs.map((j) => j.company))];
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
}

/** The choices a mask stands for; the mask travels in the buttons, so nothing about a half-given answer is kept. */
export const chosenIn = (mask: number, choices: string[]): number[] => choices.map((_, i) => i).filter((i) => mask & (1 << i));

/** One question as a message: a button per choice, or a typed reply. `only` narrows a long list to what the user typed. */
export function questionMessage(g: AskedGroup, left: number, only?: number[], mask = 0): { text: string; buttons: TelegramButton[][] } {
  const q = g.question;
  const choices = choicesOf(q);
  const shown = choices && (only ?? (choices.length <= MOST_BUTTONS ? choices.map((_, i) => i) : []));
  const several = !!q.multiple && !!choices && choices.length <= MOST_BUTTONS;
  const press = (i: number) => (several ? `m:${g.id}:${(mask ^ (1 << i)).toString(36)}` : `q:${g.id}:${i}`);
  const tick = (i: number) => (several && mask & (1 << i) ? '✓ ' : '');
  const long = !!choices && !!shown?.some((i) => choices[i].length > LONG_OPTION);
  const buttons: TelegramButton[][] = [];
  if (choices && shown?.length) {
    if (long) for (let i = 0; i < shown.length; i += 4) buttons.push(shown.slice(i, i + 4).map((o) => ({ text: `${tick(o)}${o + 1}`, data: press(o) })));
    else for (const o of shown) buttons.push([{ text: `${tick(o)}${choices[o]}`, data: press(o) }]);
  }
  if (several && mask) buttons.push([{ text: 'Save these', data: `k:${g.id}:${mask.toString(36)}` }]);
  if (q.draft && !choices) buttons.push([{ text: 'Use this draft', data: `d:${g.id}` }]);
  buttons.push([{ text: 'Skip for now', data: `s:${g.id}` }]);
  const how = !choices ? (q.draft ? 'Use the draft, or send your own answer as a message.' : 'Send your answer as a message.') : several ? `Choose ${q.max ? `up to ${q.max}` : 'all that apply'}, then press Save these.` : shown?.length ? null : q.multiple ? 'Type your choices, with a comma between them.' : 'There are many choices. Type yours, such as a country’s name.';
  const text = [
    `${whoAsks(g.jobs) || 'Your applications'} ${new Set(g.jobs.map((j) => j.company)).size > 1 ? 'ask' : 'asks'}:`,
    cut(q.label.trim(), 1200),
    q.description ? cut(q.description, 700) : null,
    q.links?.length ? q.links.slice(0, 3).map((l) => cut(l.url, 300)).join('\n') : null,
    long ? shown!.map((o) => `${o + 1}. ${cut(choices![o], 250)}`).join('\n') : null,
    q.draft && !choices ? `A draft from your resume. Check it first:\n\n${cut(q.draft, 1500)}` : null,
    how,
    left > 1 ? `${left - 1} more after this one.` : null,
  ].filter(Boolean).join('\n\n');
  return { text, buttons };
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The choices a typed text can mean: the exact one alone, else those that begin with it, else those that contain it. */
export function matchTyped(typed: string, choices: string[]): number[] {
  const t = plain(typed);
  if (!t) return [];
  const all = choices.map((c, i) => ({ i, c: plain(c) }));
  const pick = (test: (c: string) => boolean) => all.filter((x) => test(x.c)).map((x) => x.i);
  const exact = pick((c) => c === t);
  if (exact.length === 1) return exact;
  const starts = pick((c) => c.startsWith(t));
  return starts.length ? starts : pick((c) => ` ${c} `.includes(` ${t} `) || (t.length > 3 && c.includes(t)));
}
