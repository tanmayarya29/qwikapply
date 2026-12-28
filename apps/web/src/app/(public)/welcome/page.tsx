import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { CreateAccount, FilledForm, JsonLd, Questions, StartNow } from '@/components/app/public-parts';
import { REPO_URL, shareCard, signupsOpen, siteUrl } from '@/lib/site';

const description = 'Free, open source auto apply tool for software jobs. Upload your resume once: it finds openings, fills each application and asks you only what is new.';

export const metadata: Metadata = {
  title: { absolute: 'QwikApply: auto apply to software jobs, filled from your resume' },
  description,
  alternates: { canonical: '/' },
  openGraph: shareCard('Job applications, filled in and sent for you', description, '/'),
};

const PICTURES = [
  { src: '/shots/jobs.webp', title: 'Jobs that fit, with the reason', alt: 'A list of matched jobs, each with a score and why it fits' },
  { src: '/shots/question.webp', title: 'Only the new question is yours', alt: 'The inbox with one new question being answered' },
  { src: '/shots/applications.webp', title: 'Every application in one place', alt: 'Applications marked ready to apply, applied or interviewing' },
];

/** The same job search, both ways. */
const JOURNEY = [
  { step: 'Finding openings', hand: 'Open each company’s career page and search', here: 'New jobs from company career pages, matched to your resume' },
  { step: 'Filling the form', hand: 'Type your name, history and links again', here: 'Filled from your resume and profile' },
  { step: 'Repeated questions', hand: 'Write notice period, pay and location every time', here: 'Answered once, reused after that' },
  { step: 'Sending', hand: 'One form at a time', here: 'You approve, or set a daily limit and let strong matches go' },
  { step: 'Keeping track', hand: 'A spreadsheet you remember to update', here: 'Every application and its status in one list' },
];

const PRICES_CHECKED = '28 December 2026';

/** Prices are the ones each company published on PRICES_CHECKED. Check them again before changing the date. */
const COSTS = [
  { label: 'Price of the tool', us: 'Free', lazy: '$99, $149 or $999 a year', simplify: 'Autofill free. Sending for you needs Simplify+, $39.99 a month' },
  { label: 'What you pay for AI', us: 'Nothing on Google’s free Gemini tier, within its limits, or your own paid key', lazy: 'Included in the price', simplify: 'Included in the price' },
  { label: 'Setup', us: 'You run it: Node.js, Docker and one script', lazy: 'Ready-made service', simplify: 'Ready-made service' },
  { label: 'Code you can read', us: 'Yes, AGPL-3.0', lazy: 'Not published', simplify: 'Not published' },
  { label: 'Where your resume is kept', us: 'In a database on your computer', lazy: 'See their privacy policy', simplify: 'See their privacy policy' },
];

const QUESTIONS = [
  { q: 'What does it cost?', a: 'The code is free under the AGPL-3.0 licence. To fill forms it uses an AI service you choose. A Google Gemini key on the free tier costs nothing within Google’s limits, and Google may use what is sent on that tier to improve its products. A paid key is billed by its provider.' },
  { q: 'Does it send applications without asking me?', a: 'Only if you choose that. You start by approving each one. You can later let it send strong matches, or everything that passes your filters, up to a daily limit you set. You can pause it at any time.' },
  { q: 'What happens with a question it can’t answer?', a: 'It stops and asks you. Your answer is saved, so the same question is filled in next time. It never makes up experience that isn’t on your resume.' },
  { q: 'Does it get past CAPTCHAs?', a: 'No. When a site checks that you’re human, the application waits in your Inbox and you finish it yourself.' },
  { q: 'Can it apply on LinkedIn?', a: 'The browser extension can fill in Easy Apply forms in your own browser. You check the form and press Submit. It is off until you turn it on, because LinkedIn doesn’t allow extensions that automate activity and may restrict accounts that use them. We never ask for your LinkedIn password.' },
  { q: 'Which job sites does it send to by itself?', a: 'Career pages that run on Greenhouse, Lever, Ashby and Workable. For other sites it gets your answers ready and you send the form.' },
];

export default function WelcomePage() {
  const url = siteUrl();
  return (
    <>
      {url && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'WebApplication', name: 'QwikApply', url, description, applicationCategory: 'BusinessApplication', operatingSystem: 'Any', license: 'https://www.gnu.org/licenses/agpl-3.0.html', sameAs: [REPO_URL] }} />}
      <section className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 px-4 pb-16 pt-8 sm:px-6 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pt-16">
        <div>
          <h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">Upload your resume once. Stop retyping it on every job form.</h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            QwikApply finds software jobs that fit you, fills in the applications and asks you only what’s new. It is open source and free to run on your own computer.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <CreateAccount size="lg" />
            <a href={REPO_URL} className={buttonVariants({ size: 'lg', variant: 'ghost' })}>See the code on GitHub</a>
          </div>
          <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground">
            <li>No subscription</li>
            <li>You approve before it sends</li>
            <li>Greenhouse, Lever, Ashby, Workable</li>
          </ul>
          {!signupsOpen() && <p className="mt-3 text-sm text-muted-foreground">Sign-up on this website isn’t open yet.</p>}
        </div>
        <FilledForm />
      </section>

      <section className="border-y border-border bg-background">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="max-w-2xl text-3xl font-bold tracking-tight">From your resume to a sent application</h2>
          <ol className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-3">
            <li>
              <h3 className="font-semibold">Upload your resume</h3>
              <p className="mt-2 text-muted-foreground">We read your details, work history and skills. You check them and choose the roles and places you want.</p>
            </li>
            <li>
              <h3 className="font-semibold">See jobs that fit</h3>
              <p className="mt-2 text-muted-foreground">Jobs come straight from company career pages and are matched to your resume. Closed jobs drop off the list.</p>
            </li>
            <li>
              <h3 className="font-semibold">Approve, or let it send</h3>
              <p className="mt-2 text-muted-foreground">Check every application at first. Once you trust it, set a daily limit and let the good matches go out.</p>
            </li>
          </ol>
        </div>
      </section>

      <section aria-labelledby="journey" className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
        <h2 id="journey" className="text-3xl font-bold tracking-tight">The same job search, with less typing</h2>
        <div className="mt-8 overflow-x-auto rounded-2xl border border-border">
          <table className="w-full text-left text-sm max-md:block [&_tbody]:max-md:block">
            <thead className="bg-background max-md:sr-only">
              <tr><th scope="col" className="p-4"><span className="sr-only">Step</span></th><th scope="col" className="p-4 font-semibold">By hand</th><th scope="col" className="p-4 font-semibold text-primary">With QwikApply</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {JOURNEY.map((r) => (
                <tr key={r.step} className="max-md:block max-md:p-4"><th scope="row" className="p-4 align-top font-medium max-md:block max-md:p-0 max-md:text-base">{r.step}</th><td data-label="By hand" className="p-4 align-top text-muted-foreground max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-foreground max-md:before:content-[attr(data-label)]">{r.hand}</td><td data-label="With QwikApply" className="p-4 align-top max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-foreground max-md:before:content-[attr(data-label)]">{r.here}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
        <h2 className="text-3xl font-bold tracking-tight">What it looks like</h2>
        <p className="mt-3 text-muted-foreground">The real app, with made-up companies and a made-up user.</p>
        <Image src="/shots/home.webp" alt="The QwikApply home page: applications sent, what needs you and the top matches" width={1600} height={1000} sizes="(min-width: 72rem) 70rem, 100vw" className="mt-8 h-auto w-full rounded-2xl border border-border" />
        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-3">
          {PICTURES.map((p) => (
            <figure key={p.src}>
              <a href={p.src}><Image src={p.src} alt={p.alt} width={1600} height={1000} sizes="(min-width: 48rem) 23rem, 100vw" className="h-auto w-full rounded-xl border border-border" /></a>
              <figcaption className="mt-2 text-sm text-muted-foreground">{p.title}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section aria-labelledby="cost" className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
        <h2 id="cost" className="text-3xl font-bold tracking-tight">What it costs, next to paid tools</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">Paid services are quicker to start. QwikApply asks for a one-time setup and charges nothing for the tool.</p>
        <div className="mt-8 overflow-x-auto rounded-2xl border border-border">
          <table className="w-full text-left text-sm max-md:block [&_tbody]:max-md:block">
            <thead className="bg-background max-md:sr-only">
              <tr><th scope="col" className="p-4"><span className="sr-only">Compared</span></th><th scope="col" className="p-4 font-semibold text-primary">QwikApply</th><th scope="col" className="p-4 font-semibold">LazyApply</th><th scope="col" className="p-4 font-semibold">Simplify</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COSTS.map((r) => (
                <tr key={r.label} className="max-md:block max-md:p-4"><th scope="row" className="p-4 align-top font-medium max-md:block max-md:p-0 max-md:text-base">{r.label}</th><td data-label="QwikApply" className="p-4 align-top max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-foreground max-md:before:content-[attr(data-label)]">{r.us}</td><td data-label="LazyApply" className="p-4 align-top text-muted-foreground max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-foreground max-md:before:content-[attr(data-label)]">{r.lazy}</td><td data-label="Simplify" className="p-4 align-top text-muted-foreground max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-foreground max-md:before:content-[attr(data-label)]">{r.simplify}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Prices in US dollars from <a href="https://lazyapply.com/#pricing" className="underline">LazyApply</a> and <a href="https://help.simplify.jobs/articles/5623502-whats-included-in-simplify-features-and-pricing" className="underline">Simplify</a> on {PRICES_CHECKED}; check them before you decide. Names belong to their owners, who are not connected with QwikApply.
        </p>
      </section>

      <section className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-10 px-4 py-16 sm:px-6 lg:grid-cols-2 lg:gap-16">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">You stay in charge of what goes out</h2>
          <p className="mt-4 max-w-prose text-muted-foreground">
            An application has your name on it. So signatures, contracts and human checks always come to you, and you can see every answer that was sent. <Link href="/is-auto-apply-safe" className="text-primary underline">Is auto-apply safe?</Link>
          </p>
        </div>
        <ul className="space-y-5">
          <li><h3 className="font-semibold">Open source</h3><p className="text-muted-foreground">The code is public, and you can run it on your own computer or server with your own AI. <Link href="/open-source-auto-apply" className="text-primary underline">Run it yourself</Link></p></li>
          <li><h3 className="font-semibold">A referral before you apply</h3><p className="text-muted-foreground">Add your LinkedIn connections file and each job shows who you know there, with a message ready to send.</p></li>
          <li><h3 className="font-semibold">Jobs abroad that can sponsor you</h3><p className="text-muted-foreground">Keep only jobs whose post offers a visa, or whose employer is on an official sponsor list. <Link href="/jobs-with-visa-sponsorship" className="text-primary underline">How we check</Link></p></li>
          <li><h3 className="font-semibold">Government jobs in India</h3><p className="text-muted-foreground">Keep your details and photo ready in the sizes the forms ask for, and open the official site to apply. <Link href="/photo-signature-resizer" className="text-primary underline">Resize a photo now</Link></p></li>
        </ul>
      </section>

      <div className="border-t border-border"><Questions items={QUESTIONS} /></div>
      <StartNow title="Fill in your last long form" text="Upload your resume and check what we found. You decide when the first application goes out." />
    </>
  );
}
