import Link from 'next/link';
import { CreateAccount } from '@/components/app/public-parts';
import { buttonVariants } from '@/components/ui/button';
import { REPO_URL, signupsOpen } from '@/lib/site';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-card">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <Link href="/" className="text-xl font-bold tracking-tight text-primary">QwikApply</Link>
        <nav aria-label="Account" className="flex items-center gap-2">
          <Link href="/login" className={buttonVariants({ variant: 'ghost' })}>Sign in</Link>
          {signupsOpen() && <CreateAccount variant="outline" />}
        </nav>
      </header>
      <main id="main" tabIndex={-1}>{children}</main>
      <footer className="border-t border-border">
        <nav aria-label="More pages" className="mx-auto flex w-full max-w-6xl flex-wrap gap-x-6 gap-y-3 px-4 py-8 text-sm text-muted-foreground sm:px-6">
          <Link href="/autofill-job-applications" className="hover:text-foreground">Fill in job applications</Link>
          <Link href="/is-auto-apply-safe" className="hover:text-foreground">Is auto-apply safe?</Link>
          <Link href="/job-application-form-answers" className="hover:text-foreground">What to write in job forms</Link>
          <Link href="/jobs-with-visa-sponsorship" className="hover:text-foreground">Jobs with visa sponsorship</Link>
          <Link href="/photo-signature-resizer" className="hover:text-foreground">Photo and signature resizer</Link>
          <Link href="/photo-signature-resizer/upsc" className="hover:text-foreground">UPSC photo resizer</Link>
          <Link href="/photo-signature-resizer/ibps" className="hover:text-foreground">IBPS photo resizer</Link>
          <Link href="/expected-ctc-and-notice-period" className="hover:text-foreground">Expected CTC and notice period</Link>
          <Link href="/open-source-auto-apply" className="hover:text-foreground">Open source auto apply</Link>
          <a href={REPO_URL} className="hover:text-foreground">GitHub</a>
          <Link href="/terms" className="hover:text-foreground">Terms</Link>
          <Link href="/privacy" className="hover:text-foreground">Privacy Policy</Link>
        </nav>
        <div className="mx-auto w-full max-w-6xl px-4 pb-8 sm:px-6">
          <a href="https://www.opensourcealternatives.to" className="inline-block">
            {/* eslint-disable-next-line @next/next/no-img-element -- the directory checks for its own badge file */}
            <img src="https://www.opensourcealternatives.to/badge-osa.svg" alt="As seen on Open Source Alternatives" height={28} className="h-7 w-auto" />
          </a>
        </div>
      </footer>
    </div>
  );
}
