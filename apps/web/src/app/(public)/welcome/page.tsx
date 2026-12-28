import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { CreateAccount, FilledForm, JsonLd, Questions, StartNow } from '@/components/app/public-parts';
import { REPO_URL, shareCard, siteUrl } from '@/lib/site';

const description = 'Open source auto apply tool for software jobs. It finds openings on company career pages, fills each application from your resume and sends it within your limits.';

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

const QUESTIONS = [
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
          <h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">Stop typing the same answers into every job application</h1>
          <p className="mt-5 max-w-xl text-lg text-muted-foreground">
            QwikApply finds software jobs that fit you, fills in the forms from your resume and saved answers, and sends them within limits you set. You only answer what’s new.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <CreateAccount size="lg" />
            <Link href="/autofill-job-applications" className={buttonVariants({ size: 'lg', variant: 'ghost' })}>See how filling works</Link>
          </div>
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
