export interface PublishedAddress {
  email: string;
  /** The sentence around it, so the user can judge what the address is for. */
  context: string;
}

const EMAIL = /[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
/** Mailboxes meant for something else. Writing to these about a job would be misuse. */
const OTHER_PURPOSE = /accommodat|accessib|accessiblity|disabilit|privacy|dpo|gdpr|legal|security|fraud|abuse|phish|support|press|media|sales|billing|compliance|ethics|no-?reply|donotreply|webmaster|postmaster/i;
const OTHER_CONTEXT = /accommodat|accessib|disabilit|impair|special needs|privacy|personal data|data protection|fraud|scam|phish|imperson|suspicious|unsolicited|agenc(y|ies)|third.part|only (?:ever )?(?:e-?mail|contact)|(?:come|sent|contact(?:ed)?|e-?mails?) (?:you )?(?:only )?from/i;

/** Addresses the posting itself gives out for hiring. Nothing is guessed from names or domains. */
export function publishedAddresses(posting: string): PublishedAddress[] {
  const text = posting.replace(/\s+/g, ' ');
  const out = new Map<string, PublishedAddress>();
  for (const m of text.matchAll(EMAIL)) {
    const email = m[0].toLowerCase();
    if (out.has(email) || OTHER_PURPOSE.test(email)) continue;
    const before = text.slice(0, m.index).split(/(?<=[.!?])\s+/).pop() ?? '';
    const after = text.slice(m.index + m[0].length).split(/(?<=[.!?])\s+/)[0] ?? '';
    const context = `${before.slice(-160)}${m[0]}${after.slice(0, 100)}`.trim();
    if (OTHER_CONTEXT.test(context)) continue;
    out.set(email, { email, context });
  }
  return [...out.values()];
}
