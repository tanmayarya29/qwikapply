export interface PublishedAddress {
  email: string;
  /** The sentence around it, so the user can judge what the address is for. */
  context: string;
}

const EMAIL = /[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
/** Mailboxes meant for something else. Writing to these about a job would be misuse. */
const OTHER_PURPOSE = /accommodat|accessib|accessiblity|disabilit|privacy|dpo|gdpr|legal|security|fraud|abuse|phish|support|press|media|marketing|sales|billing|compliance|ethics|no-?reply|donotreply|webmaster|postmaster/i;
const OTHER_CONTEXT = /accommodat|accessib|disabilit|impair|special needs|privacy|personal data|data protection|fraud|scam|phish|imperson|suspicious|unsolicited|agenc(y|ies)|third.part|only (?:ever )?(?:e-?mail|contact)|(?:come|sent|contact(?:ed)?|e-?mails?) (?:you )?(?:only )?from/i;

/** Addresses the posting itself gives out for hiring. Nothing is guessed from names or domains. */
export function publishedAddresses(posting: string): PublishedAddress[] {
  const text = posting.replace(/\s+/g, ' ');
  const out = new Map<string, PublishedAddress>();
  for (const m of text.matchAll(EMAIL)) {
    // The next sentence can stand right behind it: "careers@acme.com.Our culture".
    const [box, domain] = m[0].split('@');
    const parts = domain.split('.');
    if (parts.length > 2 && /^[A-Z]/.test(parts[parts.length - 1]) && /^[a-z]{2,}$/.test(parts[parts.length - 2])) parts.pop();
    const email = `${box}@${parts.join('.')}`.toLowerCase();
    if (out.has(email) || OTHER_PURPOSE.test(email)) continue;
    const before = text.slice(0, m.index).split(/(?<=[.!?])\s+/).pop() ?? '';
    const after = text.slice(m.index + m[0].length).split(/(?<=[.!?])\s+/)[0] ?? '';
    const context = `${before.slice(-160)}${m[0]}${after.slice(0, 100)}`.trim();
    if (OTHER_CONTEXT.test(context)) continue;
    out.set(email, { email, context });
  }
  return [...out.values()];
}

const HIRING_MAILBOX = /^(careers?|jobs?|hiring|recruit(ing|ment|er|ers)?|talent|hr|join(us)?|work(withus)?|cv|resumes?|people)([._-]?(team|india|in|apac|global))?@/i;
/** The page offers it for jobs: to send a CV to, to apply through, or for questions about a role. */
const FOR_JOBS = /\b(cv|resumes?|résumés?|careers?|job (inquir|enquir|question|opportunit|application|opening)|jobs\b|apply|open (roles?|positions?)|related to the roles?|a job|hiring|join (us|our team)|vacanc)/i;
/** On careers pages the address is often there to check whether a message is genuine. */
const TO_REPORT = /grievance|complain|scam|fraud|concern|claiming|legitimate|genuine|verify|to confirm|official .{0,30}address|money|assistance|adjustment/i;

/** On a company's own site: only an address the page itself offers for jobs, best first. */
export function hiringAddresses(page: string): PublishedAddress[] {
  const text = page.replace(/\s+/g, ' ').toLowerCase();
  // The sentence before can say what the address is for: "Need an adjustment? Write to hr@…".
  const lead = (email: string) => text.slice(Math.max(0, text.indexOf(email) - 160), text.indexOf(email));
  return publishedAddresses(page)
    .filter((a) => ![TO_REPORT, OTHER_CONTEXT].some((re) => re.test(a.context) || re.test(lead(a.email))) && (FOR_JOBS.test(a.context) || HIRING_MAILBOX.test(a.email)))
    .sort((a, b) => Number(HIRING_MAILBOX.test(b.email)) - Number(HIRING_MAILBOX.test(a.email)));
}
