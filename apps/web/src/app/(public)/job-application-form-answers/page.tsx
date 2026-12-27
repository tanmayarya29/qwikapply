import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd, Questions, StartNow } from '@/components/app/public-parts';
import { shareCard, siteUrl } from '@/lib/site';

const title = 'What to write in a job application form';
const description = 'What to enter for notice period, current and expected CTC, visa sponsorship, years of experience and the other questions software job forms keep asking.';
const PATH = '/job-application-form-answers';

export const metadata: Metadata = { title, description, alternates: { canonical: PATH }, openGraph: shareCard(title, description, PATH) };

const FIELDS = [
  { field: 'Notice period', write: 'The number of days in your contract, such as 60. If you have already resigned, give your last working day.', avoid: 'A shorter period you haven’t agreed with your employer.' },
  { field: 'Current CTC', write: 'Your yearly total from your offer or latest raise letter, before tax.', avoid: 'Your monthly take-home pay, or a rounded-up figure. Employers may ask for payslips.' },
  { field: 'Expected CTC', write: 'One yearly figure you would accept, in the unit the form uses: 1800000 in rupees is 18 in lakhs.', avoid: 'Typing 18 where the form wants rupees.' },
  { field: 'Years of experience', write: 'Paid work in that skill or role, counted in full years.', avoid: 'Counting the same year twice because you used two tools.' },
  { field: 'Are you authorised to work in this country?', write: 'Yes only if you can start there today without a new permit.', avoid: 'Yes because you are willing to move.' },
  { field: 'Will you need sponsorship, now or later?', write: 'Yes if an employer would have to apply for a visa for you at any point.', avoid: 'No because your current visa still has time left on it.' },
  { field: 'Willing to relocate?', write: 'Yes if you would move for this job. Add the cities if there is room.', avoid: 'Leaving it blank. Some forms treat that as no.' },
  { field: 'How did you hear about us?', write: 'Where you found the post. If someone referred you, give their name.', avoid: 'Naming an employee who hasn’t agreed to it.' },
];

const QUESTIONS = [
  { q: 'What is my notice period if I’m a fresher?', a: 'Write 0, or “Can join immediately” if the box takes text. If you are waiting for final results, give the date you can start.' },
  { q: 'I live in India and the job is in India. Do I need sponsorship?', a: 'Not if you are an Indian citizen. The question is about the country the job is in, not where the company comes from.' },
  { q: 'The job is remote. Which country does the work permit question mean?', a: 'Usually the country you will work from, but some companies only hire where they have an office. Read the location line in the post, and ask if it doesn’t say.' },
  { q: 'Do I have to answer questions about gender, race or disability?', a: 'On most company forms they are optional and have a “prefer not to say” choice. Government forms are different: a reserved category or a disability can change your eligibility there, so follow the notice.' },
  { q: 'Can I let AI write the longer answers?', a: 'Use it for a first draft if the form allows it, then correct it until every line is true of you. Some companies ask you not to, and say so next to the question.' },
];

export default function FormAnswersPage() {
  const site = siteUrl();
  return (
    <>
      {site && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Article', headline: title, description, url: `${site}${PATH}`, image: `${site}/og.png`, datePublished: '2026-12-26', author: { '@type': 'Organization', name: 'QwikApply', url: site } }} />}
      <article className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:pt-14">
        <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted-foreground">Software job forms repeat the same few questions. Work out a true answer to each one once, keep them in one place, and use the same answer everywhere.</p>

        <h2 className="mt-14 text-2xl font-bold tracking-tight">The questions that come up most</h2>
        <p className="mt-3">For salary and joining dates, see <Link href="/expected-ctc-and-notice-period" className="text-primary underline">what to write for expected CTC and notice period</Link>.</p>
        <div className="mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label="The questions that come up most">
          <table className="w-full min-w-2xl text-left">
            <thead><tr className="border-b border-input"><th scope="col" className="py-3 pr-4 font-semibold">Question</th><th scope="col" className="py-3 pr-4 font-semibold">What to write</th><th scope="col" className="py-3 font-semibold">What to avoid</th></tr></thead>
            <tbody>{FIELDS.map((f) => <tr key={f.field} className="border-b border-border align-top"><th scope="row" className="py-3 pr-4 font-medium">{f.field}</th><td className="py-3 pr-4">{f.write}</td><td className="py-3">{f.avoid}</td></tr>)}</tbody>
          </table>
        </div>

        <div className="mt-14 grid grid-cols-1 gap-10 md:grid-cols-2">
          <div className="max-w-prose space-y-3">
            <h2 className="text-2xl font-bold tracking-tight">Applying abroad from India</h2>
            <p>For a job in the UK, the US or Europe, an Indian citizen without a permit there answers “No” to being authorised to work and “Yes” to needing sponsorship.</p>
            <p>That will rule you out at some companies. It is still the better answer, because the visa comes up before an offer is final. Spend the time on companies that can sponsor. <Link href="/jobs-with-visa-sponsorship" className="text-primary underline">How to find them</Link></p>
          </div>
          <div className="max-w-prose space-y-3">
            <h2 className="text-2xl font-bold tracking-tight">Questions that need a paragraph</h2>
            <p>For “Why do you want to work here?”, name one thing the company makes and one thing you have done that is close to it. Three or four sentences are enough.</p>
            <p>For “Describe a project you’re proud of”, say what was wrong, what you did yourself, and what changed. Use a number if you have a real one.</p>
          </div>
        </div>
      </article>
      <div className="border-t border-border"><Questions items={QUESTIONS} title="Questions about the questions" /></div>
      <StartNow title="Answer each question once" text="QwikApply saves your answers and fills them in when the next company asks the same thing in other words." />
    </>
  );
}
