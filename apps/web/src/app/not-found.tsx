import type { Metadata } from 'next';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main id="main" tabIndex={-1} className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <h1 className="text-2xl font-bold tracking-tight">We can’t find that page</h1>
      <p className="mt-2 text-muted-foreground">The address may be mistyped, or the page may have moved.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link href="/" className={buttonVariants()}>Go to Home</Link>
        <Link href="/jobs" className={buttonVariants({ variant: 'outline' })}>See your jobs</Link>
      </div>
    </main>
  );
}
