import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { robots: { index: false } };

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10">
      <Link href="/" className="text-xl font-bold tracking-tight text-primary">
        QwikApply
      </Link>
      <main id="main" tabIndex={-1} className="mt-6 space-y-4 text-sm leading-6 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mt-6 [&_h2]:text-lg [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
        <p role="note" className="rounded-lg bg-warning-bg px-3 py-2 text-warning">
          Placeholder text. This page still needs legal review before launch.
        </p>
        {children}
      </main>
      <nav aria-label="Legal" className="mt-10 flex gap-4 border-t border-border pt-4 text-sm">
        <Link href="/terms" className="text-primary underline">
          Terms
        </Link>
        <Link href="/privacy" className="text-primary underline">
          Privacy Policy
        </Link>
      </nav>
    </div>
  );
}
