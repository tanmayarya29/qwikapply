import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd, Questions, StartNow } from '@/components/app/public-parts';
import { REPO_URL, shareCard, siteUrl } from '@/lib/site';

const title = 'Open source auto apply tool you can run yourself';
const description = 'QwikApply is a self-hosted, open source job application tool. Run it on your own computer with your own AI, and keep your resume and answers in your own database.';
const PATH = '/open-source-auto-apply';

export const metadata: Metadata = { title, description, alternates: { canonical: PATH }, openGraph: shareCard(title, description, PATH) };

const QUESTIONS = [
  { q: 'Is QwikApply free?', a: 'The code is free to use under the AGPL-3.0 licence. If you add a paid AI key, that provider charges you for what you use.' },
  { q: 'Where is my data when I run it myself?', a: 'Your resume, profile and answers are kept in the database on your own computer or server. Text the AI needs to read or write is sent to the AI service you choose.' },
  { q: 'What do I need to run it?', a: 'Docker, if you use the download from the latest release. To build it from the code you also need Node.js 22 or newer.' },
  { q: 'Can my account get restricted?', a: 'Yes, on some sites. LinkedIn, Naukri, Instahyre and Indeed ban automation. LinkedIn features stay off until you turn them on. Check the terms of each site before you use it there.' },
];

export default function OpenSourcePage() {
  const site = siteUrl();
  return (
    <>
      {site && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'SoftwareSourceCode', name: 'QwikApply', description, url: `${site}${PATH}`, codeRepository: REPO_URL, programmingLanguage: 'TypeScript', license: 'https://www.gnu.org/licenses/agpl-3.0.html' }} />}
      <article className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:pt-14 [&_a]:text-primary [&_a]:underline [&_h2]:text-2xl [&_h2]:font-bold [&_h2]:tracking-tight">
        <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted-foreground">Most auto apply tools are closed services that hold your resume. QwikApply’s code is <a href={REPO_URL}>public on GitHub</a>, so you can read what it does and run it on your own machine.</p>
        <div className="mt-14 max-w-prose space-y-12">
          <section id="run" className="scroll-mt-6 space-y-3">
            <h2>Run it on your computer</h2>
            <p>With only Docker installed, <a href={`${REPO_URL}/releases/latest`}>download the latest release</a>. Unzip the file named <code>qwikapply-docker</code>, run <code>./start.sh</code> inside it and add your AI key to the <code>.env</code> file it creates. The Chrome extension is on the same page.</p>
            <p>Or build it from the code, with Node.js 22 or newer and Docker:</p>
            <pre className="overflow-x-auto rounded-xl border border-border bg-background p-4 text-sm"><code>{`git clone ${REPO_URL}\ncd qwikapply\n./scripts/run-local.sh`}</code></pre>
            <p>The script prints the address to open. Run it again after an update, and stop it with <code>./scripts/run-local.sh stop</code>. To use your own AI key, add it to the <code>.env</code> file it creates.</p>
          </section>
          <section className="space-y-3">
            <h2>What it does</h2>
            <p>It finds software jobs on company career pages, matches them to your resume and fills in the forms. It can send on Greenhouse, Lever, Ashby and Workable once you allow it. See <Link href="/autofill-job-applications">what it fills and what it leaves to you</Link>.</p>
          </section>
          <section className="space-y-3">
            <h2>Read this before you start</h2>
            <p>An application goes out under your name, and some sites ban automation. Start by approving each application, and read <Link href="/is-auto-apply-safe">whether auto apply is safe</Link>.</p>
          </section>
        </div>
      </article>
      <div className="border-t border-border"><Questions items={QUESTIONS} title="Questions about running it yourself" /></div>
      <StartNow title="Read the code first" text="Everything QwikApply does with your resume is in the public repository." />
    </>
  );
}
