export const OUTREACH_KINDS = ['connection', 'referral'] as const;
export type OutreachKind = (typeof OUTREACH_KINDS)[number];

/** LinkedIn's limit for a connection note on a free account. */
export const CONNECTION_LIMIT = 200;
export const REFERRAL_LIMIT = 1200;

export interface OutreachFacts {
  /** The user's name as they gave it. */
  name: string | null;
  jobTitle: string;
  company: string;
  jobUrl: string;
  /** Skills on the resume that the posting also names, best first. */
  sharedSkills: string[];
  applied: boolean;
}

/** Skills from the resume that the posting mentions as whole words, in resume order. */
export function sharedSkills(skills: string[], posting: string, max = 3): string[] {
  const text = posting.toLowerCase();
  const seen = new Set<string>();
  return skills
    .map((s) => s.trim())
    .filter((s) => {
      const k = s.toLowerCase();
      if (k.length < 2 || seen.has(k)) return false;
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}+#])`, 'u');
      if (!re.test(text)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, max);
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] ?? '';

/** A note that is true as written: only the job, and skills found on both the resume and the posting. */
export function connectionNote(f: OutreachFacts): string {
  const sign = firstName(f.name) ? ` ${firstName(f.name)}` : '';
  const skills = f.sharedSkills.length ? ` I work with ${list(f.sharedSkills)}.` : '';
  const role = (title: string) => `Hi, I’m interested in the ${title} role at ${f.company}.`;
  const ask = ' Would love to connect and hear about the team.';
  const options = [
    `${role(f.jobTitle)}${skills}${ask}${sign}`,
    `${role(f.jobTitle)}${ask}${sign}`,
    `Hi, I’m interested in a role at ${f.company}.${ask}${sign}`,
  ];
  return options.find((o) => o.length <= CONNECTION_LIMIT) ?? `Hi, I’m interested in a role on your team.${ask}${sign}`;
}

/** Someone the user is connected to. otherCompany: their company's name when it is only similar to the job's. */
export interface Recipient {
  name: string;
  otherCompany: string | null;
}

export function referralMessage(f: OutreachFacts, to?: Recipient): string {
  const opening = f.applied
    ? `I’ve applied for the ${f.jobTitle} role at ${f.company}`
    : `I’m planning to apply for the ${f.jobTitle} role at ${f.company}`;
  return [
    to ? `Hi ${firstName(to.name)},` : 'Hi,',
    `${opening}${to?.otherCompany ? `. I saw that you’re at ${to.otherCompany}, so I thought you might know the team.` : ' and saw that you work there.'}${f.sharedSkills.length ? ` My experience with ${list(f.sharedSkills)} lines up with what the posting asks for.` : ''}`,
    'If you think it’s a fair fit, would you be open to referring me? I’m happy to send my resume and a few lines you can use. If not, no problem at all, and any advice about the team would help.',
    `The role: ${f.jobUrl}`,
    `Thank you${f.name ? `,\n${f.name}` : ''}`,
  ].join('\n\n');
}

export const draftFor = (kind: OutreachKind, f: OutreachFacts) => (kind === 'connection' ? connectionNote(f) : referralMessage(f));
export const limitFor = (kind: OutreachKind) => (kind === 'connection' ? CONNECTION_LIMIT : REFERRAL_LIMIT);
