import type { Metadata } from 'next';
import Link from 'next/link';
import { Questions, StartNow } from '@/components/app/public-parts';
import { shareCard } from '@/lib/site';

const title = 'Software jobs with visa sponsorship';
const description = 'How to tell if an employer can sponsor a work visa in the UK, the Netherlands, the US or Canada, and how QwikApply filters software jobs by sponsorship.';

export const metadata: Metadata = { title, description, alternates: { canonical: '/jobs-with-visa-sponsorship' }, openGraph: shareCard(title, description, '/jobs-with-visa-sponsorship') };

const LISTS = [
  { place: 'United Kingdom', list: 'Register of licensed sponsors', url: 'https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers', updated: 'Most working days', means: 'The employer holds a licence to sponsor workers.' },
  { place: 'Netherlands', list: 'IND public register of recognised sponsors', url: 'https://ind.nl/en/public-register-recognised-sponsors', updated: 'Monthly', means: 'The employer may apply for permits for skilled migrants.' },
  { place: 'United States', list: 'Labor Condition Application filings', url: 'https://www.dol.gov/agencies/eta/foreign-labor/performance', updated: 'Every three months', means: 'The employer has recently filed to hire on a visa such as the H-1B.' },
  { place: 'Canada', list: 'Employers with a positive LMIA', url: 'https://open.canada.ca/data/en/dataset/90fed587-1364-4f33-a9ee-208181dc0b97', updated: 'Every three months', means: 'The employer was recently cleared to hire from abroad.' },
];

const QUESTIONS = [
  { q: 'How do I find companies that sponsor visas for software engineers?', a: 'Start from the official list for the country you want, then look at the career pages of the software companies on it. That is quicker than reading posts one by one, because many posts never mention visas.' },
  { q: 'Can I apply from India?', a: 'Yes, if the company sponsors for that role. Say early that you need sponsorship, and answer the form’s question about it truthfully. A wrong answer usually comes out at the offer stage.' },
  { q: 'Does an employer on the list have to sponsor me?', a: 'No. The list says the employer can sponsor, or has done so. Each company decides role by role.' },
  { q: 'What if the post says “must have the right to work”?', a: 'Read it as no sponsorship unless the company tells you otherwise. Ask the recruiter before you spend an evening on the application.' },
];

export default function SponsorshipPage() {
  return (
    <>
      <article className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:pt-14">
        <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted-foreground">Many job posts never say whether the company sponsors visas. QwikApply looks in two places: what the post itself says, and the official lists governments publish.</p>

        <h2 className="mt-14 text-2xl font-bold tracking-tight">The official lists</h2>
        <div className="mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label="The official lists">
          <table className="w-full min-w-2xl text-left">
            <thead><tr className="border-b border-input"><th scope="col" className="py-3 pr-4 font-semibold">Country</th><th scope="col" className="py-3 pr-4 font-semibold">List</th><th scope="col" className="py-3 pr-4 font-semibold">What being on it means</th><th scope="col" className="py-3 font-semibold">Updated</th></tr></thead>
            <tbody>{LISTS.map((l) => <tr key={l.place} className="border-b border-border"><th scope="row" className="py-3 pr-4 font-medium">{l.place}</th><td className="py-3 pr-4"><a href={l.url} className="text-primary underline">{l.list}</a></td><td className="py-3 pr-4">{l.means}</td><td className="py-3">{l.updated}</td></tr>)}</tbody>
          </table>
        </div>

        <h2 className="mt-14 text-2xl font-bold tracking-tight">How to check a company yourself</h2>
        <ol className="mt-4 max-w-prose list-decimal space-y-2 pl-5">
          <li>Read the post for “visa sponsorship”, “relocation” or “right to work”. What the post says counts most.</li>
          <li>Find the company’s legal name, usually at the bottom of its website. The lists use that name, not the brand.</li>
          <li>Search the official list for the country where the job is.</li>
          <li>Ask the recruiter whether this role is open to someone who needs a visa.</li>
        </ol>
        <p className="mt-4 max-w-prose">Then answer the form’s own visa questions the same way every time. <Link href="/job-application-form-answers" className="text-primary underline">What to write in the form</Link></p>

        <div className="mt-14 grid grid-cols-1 gap-10 md:grid-cols-2">
          <div className="max-w-prose space-y-3">
            <h2 className="text-2xl font-bold tracking-tight">A sponsor isn’t always sponsoring</h2>
            <p>When a post says the company sponsors visas, we show that the job offers it. When only the employer is on a list, we say it may sponsor. A company that can sponsor may still choose not to for a given role, and two firms can share a name, so ask before you count on it.</p>
            <p>If a post says there is no sponsorship, that wins over any list.</p>
          </div>
          <div className="max-w-prose space-y-3">
            <h2 className="text-2xl font-bold tracking-tight">Filter once, then apply</h2>
            <p>Set where you can already work. Then turn on “Jobs abroad, only with visa sponsorship” and other jobs abroad stay off your list, and out of automatic applications.</p>
            <p>This is information, not immigration advice. Check the visa rules for your own case before you accept an offer.</p>
          </div>
        </div>
      </article>
      <div className="border-t border-border"><Questions items={QUESTIONS} title="Questions about sponsorship" /></div>
      <StartNow title="See which jobs could sponsor you" text="Upload your resume, set your country, and turn the filter on." />
    </>
  );
}
