import type { Metadata } from 'next';
import Link from 'next/link';
import { FilledForm, StartNow } from '@/components/app/public-parts';
import { shareCard } from '@/lib/site';

const title = 'Autofill job applications on Greenhouse, Lever and Ashby';
const description = 'How QwikApply autofills Greenhouse, Lever, Ashby and Workable job applications from your resume and saved answers, and what it always leaves to you.';

export const metadata: Metadata = { title: { absolute: title }, description, alternates: { canonical: '/autofill-job-applications' }, openGraph: shareCard(title, description, '/autofill-job-applications') };

const PLACES = [
  { site: 'Greenhouse, Lever, Ashby, Workable', fills: 'The whole form, with your resume attached', sends: 'QwikApply, if you allow it' },
  { site: 'Other company sites', fills: 'The fields the extension recognises', sends: 'You' },
  { site: 'LinkedIn Easy Apply', fills: 'The form, in your own browser', sends: 'You, unless you turn on applying by itself' },
];

export default function AutofillPage() {
  return (
    <>
      <section className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 px-4 pb-16 pt-8 sm:px-6 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pt-14">
        <div>
          <h1 className="text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">Most application forms ask for the same twenty things in a different order. QwikApply reads the form, matches each question to something you’ve already told it, and leaves the rest for you.</p>
        </div>
        <FilledForm />
      </section>

      <section className="border-y border-border bg-background">
        <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6">
          <h2 className="text-2xl font-bold tracking-tight">What it fills, and who sends it</h2>
          <div className="mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label="What it fills, and who sends it">
            <table className="w-full min-w-xl text-left">
              <thead><tr className="border-b border-input"><th scope="col" className="py-3 pr-4 font-semibold">Where the form is</th><th scope="col" className="py-3 pr-4 font-semibold">What gets filled</th><th scope="col" className="py-3 font-semibold">Who presses Submit</th></tr></thead>
              <tbody>{PLACES.map((p) => <tr key={p.site} className="border-b border-border"><th scope="row" className="py-3 pr-4 font-medium">{p.site}</th><td className="py-3 pr-4">{p.fills}</td><td className="py-3">{p.sends}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-10 px-4 py-16 sm:px-6 md:grid-cols-2">
        <div className="max-w-prose space-y-3">
          <h2 className="text-2xl font-bold tracking-tight">Where the answers come from</h2>
          <p>Facts come from your resume and profile: your name, work history, education, links and notice period.</p>
          <p>Answers you give once are saved and used again when another company asks the same thing in different words. <Link href="/job-application-form-answers" className="text-primary underline">What to write for the common ones</Link></p>
          <p>Work permit, legal and personal questions are filled only with answers you wrote yourself, and only if you turn that on. They are stored encrypted and never sent to an AI.</p>
        </div>
        <div className="max-w-prose space-y-3">
          <h2 className="text-2xl font-bold tracking-tight">What it leaves to you</h2>
          <ul className="list-disc space-y-2 pl-5">
            <li>CAPTCHAs and other checks that you’re human</li>
            <li>Terms and signatures, unless you turn on “Answer, agree and sign for me”</li>
            <li>Any question it has no true answer for</li>
          </ul>
          <p>Those applications wait in your Inbox with everything else already filled in.</p>
        </div>
      </section>
      <StartNow title="Try it on your next application" text="You approve each application until you decide otherwise." />
    </>
  );
}
