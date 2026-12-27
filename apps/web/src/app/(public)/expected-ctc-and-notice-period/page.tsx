import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd, Questions, StartNow } from '@/components/app/public-parts';
import { shareCard, siteUrl } from '@/lib/site';

const title = 'What to write for expected CTC and notice period';
const description = 'How to fill the current CTC, expected CTC and notice period boxes in a job application: number formats, serving notice, buyout and what to write as a fresher.';
const PATH = '/expected-ctc-and-notice-period';

export const metadata: Metadata = { title, description, alternates: { canonical: PATH }, openGraph: shareCard(title, description, PATH) };

const EXAMPLES = [
  { box: 'Expected CTC (LPA), numbers only', write: '18' },
  { box: 'Expected annual salary in INR', write: '1800000' },
  { box: 'Expected salary, free text', write: '18 LPA, open to discussion for the role and benefits' },
  { box: 'Notice period (days)', write: '60' },
  { box: 'Notice period, free text while serving notice', write: 'Serving notice, last working day 15 March' },
];

const QUESTIONS = [
  { q: 'What should a fresher write for expected CTC?', a: 'Use the range for the role from the job post or from salary sites, and write “negotiable” if the box takes text. Current CTC is 0.' },
  { q: 'Can I write “negotiable” only?', a: 'Only where the box takes text, and a range is usually more useful to the recruiter. A number box needs a number.' },
  { q: 'Should I add variable pay and stock to current CTC?', a: 'Follow the label. If it asks for fixed pay, give fixed pay. If it asks for total CTC, give the total and be ready to show the split.' },
  { q: 'Can I write a shorter notice period than my contract?', a: 'Write what your contract says. Mention a buyout or early release only if your employer allows it.' },
];

export default function CtcPage() {
  const site = siteUrl();
  return (
    <>
      {site && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Article', headline: title, description, url: `${site}${PATH}`, image: `${site}/og.png`, datePublished: '2026-12-28', author: { '@type': 'Organization', name: 'QwikApply', url: site } }} />}
      <article className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:pt-14 [&_a]:text-primary [&_a]:underline [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight">
        <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted-foreground">Read the label first: it tells you the unit and whether words are allowed. Give your real current pay and your real notice period, and an expected figure you would accept.</p>
        <div className="mt-10 overflow-x-auto" tabIndex={0} role="region" aria-label="Examples for each kind of box">
          <table className="w-full min-w-xl text-left">
            <thead><tr className="border-b border-input"><th scope="col" className="py-3 pr-4 font-semibold">The box says</th><th scope="col" className="py-3 font-semibold">Write it like this</th></tr></thead>
            <tbody>{EXAMPLES.map((e) => <tr key={e.box} className="border-b border-border"><th scope="row" className="py-3 pr-4 font-medium">{e.box}</th><td className="py-3">{e.write}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">The figures and dates are made-up examples.</p>
        <div className="mt-14 max-w-prose space-y-12">
          <section className="space-y-3">
            <h2>Current CTC</h2>
            <p>Use the figure on your latest offer or salary letter. An employer can ask for payslips before it makes an offer, so a rounded-up number can cost you the job.</p>
          </section>
          <section className="space-y-3">
            <h2>Expected CTC</h2>
            <p>Decide three numbers before you apply: the lowest you would take, what the role pays elsewhere and what you will write. Write the last one, and keep it the same across forms for the same kind of role.</p>
          </section>
          <section className="space-y-3">
            <h2>Notice period</h2>
            <p>Count what your contract says. If you have already resigned, give your last working day. If you can join sooner through a buyout your employer allows, say so in the notes box.</p>
          </section>
          <p>For the other common boxes, see <Link href="/job-application-form-answers">what to write in a job application form</Link>.</p>
        </div>
      </article>
      <div className="border-t border-border"><Questions items={QUESTIONS} title="Questions about pay and notice" /></div>
      <StartNow title="Answer it once" text="QwikApply saves your notice period and pay answers and fills them in on the next form." />
    </>
  );
}
