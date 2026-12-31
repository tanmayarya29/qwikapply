import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd, StartNow } from '@/components/app/public-parts';
import { shareCard, siteUrl } from '@/lib/site';

const title = 'Is it safe to auto-apply for jobs?';
const description = 'What LinkedIn’s rules say about auto-apply tools, what can go wrong with your account and your applications, and what to check before you use one.';
const PATH = '/is-auto-apply-safe';

export const metadata: Metadata = { title, description, alternates: { canonical: PATH }, openGraph: shareCard(title, description, PATH) };

const CHECKS = [
  'It applies on the company’s own career page, or you press Submit yourself.',
  'It never asks for your LinkedIn password.',
  'It stops and asks when it has no true answer, instead of making one up.',
  'It shows you every answer it sent.',
  'It sends one application per company, not one for every opening.',
  'You can set a low daily limit and pause it.',
];

export default function SafePage() {
  const site = siteUrl();
  return (
    <>
      {site && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Article', headline: title, description, url: `${site}${PATH}`, datePublished: '2026-12-25', author: { '@type': 'Organization', name: 'QwikApply', url: site } }} />}
      <article className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:pt-14 [&_a]:text-primary [&_a]:underline [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight">
        <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted-foreground">On a company’s own career page, mostly yes, as long as the answers are true and you can see them. On LinkedIn, automation is against the rules and can get your account restricted.</p>

        <div className="mt-14 max-w-prose space-y-12">
          <section className="space-y-3">
            <h2>What LinkedIn’s rules say</h2>
            <p>LinkedIn doesn’t allow bots, browser extensions or AI agents that automate activity on its site, and says accounts that use them can be restricted. Its help page on <a href="https://www.linkedin.com/help/linkedin/answer/a1341387">prohibited software</a> doesn’t make an exception for job applications.</p>
            <p>Easy Apply also has <a href="https://www.linkedin.com/help/linkedin/answer/a8068422">its own limits</a>. There is a daily cap, and sending many applications quickly pauses Easy Apply for a while.</p>
            <p>These rules cover our own extension too. It can fill in an Easy Apply form in your browser, so it stays off until you’ve read the warning and turned it on, and you press Submit. A second setting, also off until you accept its warning, lets it press Submit by itself.</p>
          </section>
          <section className="space-y-3">
            <h2>What about company career pages?</h2>
            <p>Forms on Greenhouse, Lever, Ashby and Workable don’t use your LinkedIn account, so there is no account there to lose. Some sites still ban automatic sending or check that you’re human. A tool should stop there and hand the form to you.</p>
          </section>
          <section className="space-y-3">
            <h2>The bigger risk is a wrong answer</h2>
            <p>An application goes out under your name. If a tool guesses that you have a work permit, or adds a skill you don’t have, you’re the one explaining it in the interview. A form sent with a wrong answer usually can’t be taken back.</p>
            <p>Sending hundreds of applications doesn’t fix that. Fewer applications, to jobs that fit you, give a recruiter less reason to skip yours.</p>
          </section>
          <section className="space-y-3">
            <h2>What to check before you use one</h2>
            <ul className="list-disc space-y-2 pl-5">{CHECKS.map((c) => <li key={c}>{c}</li>)}</ul>
            <p>We built QwikApply around this list. Turning on applying by itself for LinkedIn or a job site gives up the first point, so it stays off until you choose it. See <Link href="/autofill-job-applications">what it fills in and what it leaves to you</Link>.</p>
          </section>
          <p className="text-sm text-muted-foreground">LinkedIn’s help pages were read on 25 December 2026. Rules change, so check them before you decide.</p>
        </div>
      </article>
      <StartNow title="Start by approving each one" text="Nothing goes out until you’ve looked at it. You can loosen that later, up to a daily limit you set." />
    </>
  );
}
