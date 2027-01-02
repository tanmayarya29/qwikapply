import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { GithubFigures } from '@/components/app/github-figures';
import { CreateAccount, FilledForm, JsonLd, Questions, StartNow } from '@/components/app/public-parts';
import { REPO_URL, shareCard, signupsOpen, siteUrl } from '@/lib/site';
import { ALL, PAINS, SETUP, THEN, TOP, YOURS } from './features';

const description = 'Free, open source auto apply tool for software jobs. Upload your resume once: it finds openings, fills each application and asks you only what is new.';

export const metadata: Metadata = {
  title: { absolute: 'QwikApply: auto apply to software jobs from your resume' },
  description,
  alternates: { canonical: '/' },
  openGraph: shareCard('Job applications, filled in and sent for you', description, '/'),
};

const PICTURES = [
  { src: '/shots/jobs.webp', title: 'Jobs that fit, with the reason', alt: 'A list of matched jobs, each with a score and why it fits' },
  { src: '/shots/question.webp', title: 'Only the new question is yours', alt: 'The inbox with one new question being answered' },
  { src: '/shots/applications.webp', title: 'Every application in one place', alt: 'Applications marked ready to apply, applied or interviewing' },
];

/** Paid services are described in general, with no names or figures. */
const COSTS = [
  { label: 'Price of the tool', us: 'Free', paid: 'A monthly or yearly fee' },
  { label: 'What you pay for AI', us: 'Nothing on Google’s free Gemini tier, within its limits, or your own paid key', paid: 'Usually part of the fee' },
  { label: 'Setup', us: 'You run it: Docker and the download, or Node.js and one script', paid: 'Ready-made service' },
  { label: 'Code you can read', us: 'Yes, AGPL-3.0', paid: 'Usually not published' },
  { label: 'Where your resume is kept', us: 'In a database on your computer', paid: 'With the service; see its privacy policy' },
];

const MORE: Record<string, { href: string; label: string }> = {
  'Profile and documents': { href: '/photo-signature-resizer', label: 'Resize a photo now' },
  'Finding jobs': { href: '/jobs-with-visa-sponsorship', label: 'How we check sponsorship' },
  'AI and control': { href: '/open-source-auto-apply#run', label: 'Run it yourself' },
};

const QUESTIONS = [
  { q: 'What does it cost?', a: 'The code is free under the AGPL-3.0 licence. To fill forms it uses an AI service you choose. A Google Gemini key on the free tier costs nothing within Google’s limits, and Google may use what is sent on that tier to improve its products. A paid key is billed by its provider.' },
  { q: 'Does it send applications without asking me?', a: 'Only if you choose that. You start by approving each one. You can later let it send strong matches, or everything that passes your filters, up to a daily limit you set. You can pause it at any time.' },
  { q: 'Does it apply to government jobs by itself?', a: 'No. It finds open posts and fills the official form from your saved details, one post after another. You sign in, press Next, make the declarations, pay any fee and submit.' },
  { q: 'Does it agree to terms or sign for me?', a: 'Not unless you ask. A setting called “Answer, agree and sign for me” is off to start with. With it on, it can agree to an employer’s terms and type your name where a form wants a signature, and each application lists what was agreed.' },
  { q: 'What happens with a question it can’t answer?', a: 'It stops and asks you. Your answer is saved, so the same question is filled in next time. It never makes up experience that isn’t on your resume, unless you set an option that counts your total years for any single skill.' },
  { q: 'Does it get past CAPTCHAs?', a: 'No. When a site checks that you’re human, the application waits for you. You finish it yourself, or answer the picture it sends to your Telegram.' },
  { q: 'Can it apply on LinkedIn?', a: 'The browser extension can fill in Easy Apply forms in your own browser. You check and submit them, unless you switch on a second setting that submits by itself. It is off until you turn it on, because LinkedIn doesn’t allow extensions that automate activity and may restrict accounts that use them. We never ask for your LinkedIn password.' },
  { q: 'Which job sites does it send to by itself?', a: 'By default, career pages that run on Greenhouse, Lever, Ashby and Workable. LinkedIn Easy Apply, Instahyre, Naukri and Foundit work only after you switch them on and accept the warning. For other sites it gets your answers ready and you send the form.' },
];

export default function WelcomePage() {
  const url = siteUrl();
  return (
    <>
      {url && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'WebApplication', name: 'QwikApply', url, description, applicationCategory: 'BusinessApplication', operatingSystem: 'Any', license: 'https://www.gnu.org/licenses/agpl-3.0.html', sameAs: [REPO_URL], screenshot: `${url}/shots/jobs.webp`, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' } }} />}
      <section className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 px-4 pb-16 pt-8 sm:px-6 lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:pt-16">
        <div>
          <h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
            <span className="mb-4 block text-sm font-semibold tracking-normal text-muted-foreground">Auto apply for software jobs</span>{' '}
            Stop filling the same job form again and again.
          </h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            Set up once: your resume, your answers, your documents. QwikApply then finds jobs that fit, fills the forms and applies within the limits you set. Open source and free to run on your own computer.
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

      <section aria-labelledby="pains" className="border-y border-border bg-background">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
          <h2 id="pains" className="max-w-2xl text-3xl font-bold tracking-tight">Why applying wears you out</h2>
          <ul className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {PAINS.map(({ icon: Icon, pain, today, fix }) => (
              <li key={pain} className="flex flex-col rounded-2xl border border-border p-6">
                <span className="inline-flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground"><Icon aria-hidden="true" className="size-5" /></span>
                <h3 className="mt-4 text-lg font-semibold">{pain}</h3>
                <p className="mt-2 text-muted-foreground">{today}</p>
                <p className="mt-auto pt-4"><span className="block text-xs font-semibold uppercase tracking-wide text-primary">With QwikApply</span>{fix}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="setup" className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
        <h2 id="setup" className="text-3xl font-bold tracking-tight">Set it up once, then it applies</h2>
        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="rounded-2xl border border-border bg-background p-6">
            <h3 className="font-semibold">You do this once</h3>
            <ol className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
              {SETUP.map((step, i) => (
                <li key={step.title} className="flex gap-3">
                  <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground">{i + 1}</span>
                  <div><h4 className="font-medium">{step.title}</h4><p className="mt-1 text-sm text-muted-foreground">{step.text}</p></div>
                </li>
              ))}
            </ol>
            <p className="mt-6 text-sm"><a href={`${REPO_URL}/releases/latest`} className="text-primary underline">Download the latest release</a> · <Link href="/open-source-auto-apply#run" className="text-primary underline">Setup steps</Link></p>
          </div>
          <div className="rounded-2xl border border-primary/40 bg-background p-6">
            <h3 className="font-semibold text-primary">It does this every day</h3>
            <ul className="mt-5 space-y-3">
              {THEN.map((line) => <li key={line} className="flex gap-3"><Check aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" /><span>{line}</span></li>)}
            </ul>
          </div>
        </div>
      </section>

      <section aria-labelledby="top" className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
        <h2 id="top" className="text-3xl font-bold tracking-tight">What does the heavy lifting</h2>
        <ul className="mt-8 grid grid-cols-1 gap-x-8 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
          {TOP.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground"><Icon aria-hidden="true" className="size-5" /></span>
              <h3 className="mt-4 font-semibold">{title}</h3>
              <p className="mt-2 text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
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

      <GithubFigures />

      <section aria-labelledby="all" className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
        <h2 id="all" className="text-3xl font-bold tracking-tight">Every feature</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">The full list, taken from the code.</p>
        <div className="mt-8 gap-4 md:columns-2 lg:columns-3">
          {ALL.map(({ icon: Icon, title, items, note }) => (
            <div key={title} className="mb-4 break-inside-avoid rounded-2xl border border-border bg-background p-6">
              <h3 className="flex items-center gap-3 font-semibold"><Icon aria-hidden="true" className="size-5 text-primary" />{title}</h3>
              <ul className="mt-4 space-y-2 text-sm">
                {items.map((item) => <li key={item} className="flex gap-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" /><span>{item}</span></li>)}
              </ul>
              {note && <p className="mt-3 text-sm text-warning">{note}</p>}
              {MORE[title] && <p className="mt-4 text-sm"><Link href={MORE[title].href} className="text-primary underline">{MORE[title].label}</Link></p>}
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="cost" className="mx-auto w-full max-w-6xl px-4 pt-16 sm:px-6">
        <h2 id="cost" className="text-3xl font-bold tracking-tight">What it costs, next to paid tools</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">Paid services are quicker to start. QwikApply asks for a one-time setup and charges nothing for the tool.</p>
        <div className="mt-8 overflow-x-auto rounded-2xl border border-border">
          <table className="w-full text-left text-sm max-md:block [&_tbody]:max-md:block">
            <thead className="bg-background max-md:sr-only">
              <tr><th scope="col" className="p-4"><span className="sr-only">Compared</span></th><th scope="col" className="p-4 font-semibold text-primary">QwikApply</th><th scope="col" className="p-4 font-semibold">Paid auto apply services</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COSTS.map((r) => (
                <tr key={r.label} className="max-md:block max-md:p-4"><th scope="row" className="p-4 align-top font-medium max-md:block max-md:p-0 max-md:text-base">{r.label}</th><td data-label="QwikApply" className="p-4 align-top max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-foreground max-md:before:content-[attr(data-label)]">{r.us}</td><td data-label="Paid auto apply services" className="p-4 align-top text-muted-foreground max-md:block max-md:p-0 max-md:pt-2 max-md:before:block max-md:before:text-xs max-md:before:font-semibold max-md:before:text-foreground max-md:before:content-[attr(data-label)]">{r.paid}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="yours" className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
        <h2 id="yours" className="text-3xl font-bold tracking-tight">What still needs you</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">An application has your name on it, and you can see every answer that was sent. <Link href="/is-auto-apply-safe" className="text-primary underline">Is auto-apply safe?</Link></p>
        <ul className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {YOURS.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <Icon aria-hidden="true" className="size-5 text-primary" />
              <h3 className="mt-3 font-semibold">{title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <div className="border-t border-border"><Questions items={QUESTIONS} /></div>
      <StartNow title="Fill in your last long form" text="Upload your resume and check what we found. You decide when the first application goes out." />
    </>
  );
}
