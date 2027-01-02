/** Tells what an employer's email about an application says. Pure and local: no email text goes to an AI service. */

export type ReplyKind = 'offer' | 'rejection' | 'assessment' | 'assessment_done' | 'interview' | 'received';

const REJECTION = /\b(?:not (?:be )?(?:moving|move|progress\w*|proceed\w*|going|continu\w*) (?:forward|ahead|further|with)\b(?! until)|(?:decided|chosen|chose) (?:not )?to (?:not )?(?:proceed|move forward|pursue|go) (?:with )?(?:other|another|forward|further)|(?:pursue|proceed with|move forward with|moving forward with|selected|focus on) (?:other|another) (?:candidates?|applicants?)|regret to inform|position has (?:now |already )?been filled|(?:not|n['’]t) (?:been )?selected|unable to (?:offer you|move forward|proceed)|no longer (?:under consideration|being considered))/i;
const OFFER = /\b(?:offer of employment|pleased to (?:extend|offer)(?: you)?|extend (?:you )?an offer|your offer letter)\b/i;
const TEST_SITE = /\b(?:hackerrank|codility|codesignal|hackerearth|testgorilla|mettl|coderbyte|glider\.ai)\b/i;
const ASSESSMENT = /\b(?:complete|take|taking|invit\w+|start|begin|finish|attempt)\b[^.!?\n]{0,70}\b(?:assessment|coding (?:challenge|test|exercise)|take[- ]home|online test|technical test)\b/i;
const TEST = String.raw`(?:assessment|coding (?:challenge|test|exercise)|take[- ]home|online test|technical test)`;
const TEST_DONE = new RegExp(String.raw`\b${TEST} (?:is |was |has been )?(?:completed|submitted|received)\b|\byou(?:['’]ve| have)? (?:successfully )?(?:completed|finished|submitted)\b[^.!?\n]{0,70}\b${TEST}\b`, 'i');
const NOT_DONE = /\b(?:once|when|after|until|unless|not|n['’]t|yet|before)\b/i;
const INTERVIEW = new RegExp(
  [
    String.raw`\binterview (?:invitation|invite|confirmation|confirmed|scheduled|reminder)\b`,
    String.raw`\b(?:invitation|invited?|inviting) (?:you )?(?:to|for) (?:an? |the |your )?(?:\w+ ){0,3}(?:interview|call|screen|chat|conversation)\b`,
    String.raw`\b(?:schedule|book|set up|arrange|pick|choose|select)\b[^.!?\n]{0,50}\b(?:interview|call|time ?slots?|a time|time that works|phone screen)\b`,
    String.raw`\b(?:share|send|let (?:me|us) know|provide|what is|what['’]?s)\b[^.!?\n]{0,40}\byour (?:availability|available times?)\b`,
    String.raw`\b(?:would|['’]d) (?:like|love) to (?:speak|talk|chat|meet|connect)\b`,
    String.raw`\bcalendly\.com/`,
  ].join('|'),
  'i',
);
const RECEIVED = /\b(?:thank(?:s| you) for (?:applying|your application|submitting your application|your interest in)|(?:we(?:['’]ve| have)? )?received your application|application (?:was |has been )?(?:received|submitted)|your application (?:to|for|has been received))\b/i;
/** What may happen later to some applicants, which nearly every receipt mentions. */
const PERHAPS = /\b(?:if (?:you|your|we|there|selected|shortlisted|it)|should (?:you|your|we)|may|might|in case|once we|only (?:those|candidates)|in the event|next steps? (?:may|could|typically|usually)|typically|our (?:interview|hiring) process)\b/i;

/** Null when it says none of these clearly. */
export function replyKind(subject: string, text: string): ReplyKind | null {
  // What was quoted below belongs to an earlier email.
  const own = text.split(/\n(?:>|On .{5,120} wrote:|-{2,} ?Original Message)/)[0].slice(0, 6_000);
  const sentences = `${subject}.\n${own}`.split(/(?<=[.!?])\s+|\n{2,}/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const plain = sentences.filter((s) => !PERHAPS.test(s));
  const says = (re: RegExp) => plain.some((s) => re.test(s));
  if (sentences.some((s) => REJECTION.test(s) && !/\bif\b/i.test(s))) return 'rejection';
  if (says(OFFER)) return 'offer';
  if (plain.some((s) => TEST_DONE.test(s) && !NOT_DONE.test(s))) return 'assessment_done';
  if (says(ASSESSMENT) || (says(TEST_SITE) && says(/\b(?:invit\w+|assessment|test|challenge)\b/i))) return 'assessment';
  if (says(INTERVIEW)) return 'interview';
  return sentences.some((s) => RECEIVED.test(s)) ? 'received' : null;
}

const SUFFIX = /[,.]?\s+(?:inc|llc|ltd|limited|pvt|private|gmbh|corp|corporation|co|plc|technologies|labs?)\.?$/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether a text names this company, as a word of its own and written the same way: many companies are named like ordinary words. */
export function namesCompany(text: string, company: string): boolean {
  let name = company.trim();
  for (let i = 0; i < 3 && SUFFIX.test(name); i++) name = name.replace(SUFFIX, '').trim();
  return name.length >= 2 && new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, 'u').test(text);
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();

/** The one application an email is about: by company, and by job title when there are several at that company. */
export function applicationFor<T extends { company: string; title: string }>(mail: { from: string; subject: string; text: string }, applications: T[]): { company: string; application: T | null } | null {
  const sender = mail.from.replace(/<[^>]*>/, ' ');
  // A test site writes in its own name, and may name the employer only in the text.
  const where = `${sender}\n${mail.subject}${TEST_SITE.test(mail.from) ? `\n${mail.text}` : ''}`;
  const at = applications.filter((a) => namesCompany(where, a.company));
  if (!at.length) return null;
  // The longest name wins: "Scale AI" over "Scale".
  const company = at.reduce((best, a) => (a.company.length > best.length ? a.company : best), '');
  const there = at.filter((a) => a.company === company);
  if (there.length === 1) return { company, application: there[0] };
  const text = ` ${words(`${mail.subject}\n${mail.text}`)} `;
  const titled = there.filter((a) => text.includes(` ${words(a.title)} `));
  const longest = Math.max(0, ...titled.map((a) => words(a.title).length));
  const best = titled.filter((a) => words(a.title).length === longest);
  return { company, application: best.length === 1 ? best[0] : null };
}
