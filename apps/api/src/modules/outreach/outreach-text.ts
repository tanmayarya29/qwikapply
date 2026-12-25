export const OUTREACH_KINDS = ['connection', 'referral', 'fit'] as const;
export type OutreachKind = (typeof OUTREACH_KINDS)[number];

/** LinkedIn's limit for a connection note on a free account. */
export const CONNECTION_LIMIT = 200;
export const REFERRAL_LIMIT = 1200;

export interface OutreachFacts {
  /** The user's name as they gave it. */
  name: string | null;
  jobTitle: string;
  company: string;
  /** '' when there is no page to show anyone else. */
  jobUrl: string;
  /** Skills on the resume that the posting also names, best first. */
  sharedSkills: string[];
  applied: boolean;
  /** The job came from a LinkedIn post, so the message goes to whoever wrote it. */
  fromPost?: boolean;
}

/** True of anyone, so they say nothing in a message. */
const SOFT = /^(time management|leadership|teamwork|team work|adaptability|problem[- ]solving|creativity|(interpersonal|communication|soft|people) skills?|communication|collaboration|critical thinking|attention to detail)$/i;
/** Technologies that are also ordinary words: "the rest of the team", "react to". They count only as the resume writes them. */
const ORDINARY = new Set(['rest', 'go', 'react', 'express', 'spring', 'swift', 'rust', 'ruby', 'spark', 'flask', 'chef', 'excel', 'node', 'c', 'r', 'testing', 'performance testing']);

/** Skills from the resume that the posting mentions as whole words, in resume order. */
export function sharedSkills(skills: string[], posting: string, max = 3): string[] {
  const seen = new Set<string>();
  return skills
    .map((s) => s.trim())
    .filter((s) => {
      const k = s.toLowerCase();
      if (k.length < 2 || seen.has(k) || SOFT.test(k)) return false;
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}+#])`, ORDINARY.has(k) ? 'u' : 'iu');
      if (!re.test(posting)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, max);
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] ?? '';
const signature = (f: OutreachFacts) => `Thank you${f.name ? `,\n${f.name}` : ''}`;

/** A note that is true as written: only the job, and skills found on both the resume and the posting. */
export function connectionNote(f: OutreachFacts): string {
  const sign = firstName(f.name) ? ` ${firstName(f.name)}` : '';
  const skills = f.sharedSkills.length ? ` I work with ${list(f.sharedSkills)}.` : '';
  const ask = f.fromPost ? ' Would love to connect and hear more.' : ' Would love to connect and hear about the team.';
  const options = f.fromPost
    ? [`Hi, I saw your post about the ${f.jobTitle} role at ${f.company}.${skills}${ask}${sign}`, `Hi, I saw your post about the ${f.jobTitle} role at ${f.company}.${ask}${sign}`, `Hi, I saw your post about a role at ${f.company}.${ask}${sign}`]
    : [`Hi, I’m interested in the ${f.jobTitle} role at ${f.company}.${skills}${ask}${sign}`, `Hi, I’m interested in the ${f.jobTitle} role at ${f.company}.${ask}${sign}`, `Hi, I’m interested in a role at ${f.company}.${ask}${sign}`];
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
    ...(f.jobUrl ? [`The role: ${f.jobUrl}`] : []),
    signature(f),
  ].join('\n\n');
}

/** For the recruiter, the hiring manager or whoever wrote the post. It claims a fit only when it can say why. */
export function fitMessage(f: OutreachFacts): string {
  const role = `the ${f.jobTitle} role at ${f.company}`;
  const opening = f.fromPost ? `I saw your post about ${role}${f.applied ? ' and I’ve applied' : ''}.` : f.applied ? `I’ve applied for ${role}.` : `I’m interested in ${role}.`;
  const why = f.sharedSkills.length ? ` I think I could be a good fit: I work with ${list(f.sharedSkills)}, which the ${f.fromPost ? 'post' : 'posting'} mentions.` : '';
  return [
    'Hi,',
    `${opening}${why}`,
    'Are you still looking for someone? I’m happy to send my resume or answer any questions. If someone else is handling this role, could you point me to them?',
    ...(f.jobUrl ? [`The role: ${f.jobUrl}`] : []),
    signature(f),
  ].join('\n\n');
}

export function draftFor(kind: OutreachKind, f: OutreachFacts): string {
  if (kind === 'connection') return connectionNote(f);
  return kind === 'fit' ? fitMessage(f) : referralMessage(f);
}
export const limitFor = (kind: OutreachKind) => (kind === 'connection' ? CONNECTION_LIMIT : REFERRAL_LIMIT);
