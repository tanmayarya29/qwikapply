import type { OutreachFacts } from '../outreach/outreach-text';

export const PURPOSES = ['interest', 'referral'] as const;
export type Purpose = (typeof PURPOSES)[number];
export const MAX_FOLLOW_UPS = 2;
export const SUBJECT_LIMIT = 150;
export const BODY_LIMIT = 3000;

/** Added to every message we send, after the text the user approved. */
export const OPT_OUT = 'If you’d rather not hear from me, reply “stop” and I won’t write again.';

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The first email and its follow-ups. Every claim is on the resume or is about the posting itself. */
export function draftEmail(purpose: Purpose, f: OutreachFacts): { subject: string; body: string; followUps: string[] } {
  const sign = `Thank you${f.name ? `,\n${f.name}` : ''}`;
  const fit = f.sharedSkills.length ? ` I have worked with ${list(f.sharedSkills)}, which the ${f.fromPost ? 'post' : 'posting'} asks for.` : '';
  const role = `the ${f.jobTitle} role at ${f.company}`;
  const opening = f.fromPost
    ? `I saw your LinkedIn post about ${role}${f.applied ? ' and I’ve applied' : ''}.`
    : f.applied ? `I’ve applied for ${role}.` : `I’m interested in ${role}.`;
  const ask =
    purpose === 'referral'
      ? 'If my background looks like a fit, would you be open to referring me, or pointing me to the right person on the team?'
      : 'Is the role still open, and is there anything that would help you consider me?';
  return {
    subject: `${f.jobTitle} role at ${f.company}`.slice(0, SUBJECT_LIMIT),
    body: ['Hello,', `${opening}${fit}`, ask, ...(f.jobUrl ? [`The ${f.fromPost ? 'post' : 'posting'}: ${f.jobUrl}`] : []), sign].join('\n\n'),
    followUps: [
      ['Hello,', `I’m following up on my note about ${role}. I’m still interested and glad to answer any questions.`, sign].join('\n\n'),
      ['Hello,', `This is my last note about ${role}. If it’s been filled or isn’t a fit, no reply is needed. If it’s still open, I’d be glad to talk.`, sign].join('\n\n'),
    ],
  };
}

export const withOptOut = (text: string) => `${text.trimEnd()}\n\n${OPT_OUT}`;

/** The new part of a reply, without the quoted earlier emails. */
export function newText(text: string): string {
  const lines: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(on .{5,200}wrote:|-{2,}\s*original message\s*-{2,}|_{10,}|from:\s.+@.+)/i.test(line)) break;
    // Gmail wraps "On … wrote:" over two lines.
    if (/^\s*on .{5,200}[<@]/i.test(line)) break;
    lines.push(line);
  }
  return lines.join('\n').replace(OPT_OUT, '').trim();
}

/** Errs on the side of not writing again. */
export const asksToStop = (text: string) =>
  /\b(stop|unsubscribe|opt[ -]?out|remove (me|us|my|our)|(do not|don['’]t|please don['’]t|never) (e-?mail|contact|write|message)|no (more|further) (e-?mails?|messages?|contact))\b/i.test(newText(text));
