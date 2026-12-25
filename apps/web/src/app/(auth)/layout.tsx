import type { Metadata } from 'next';

export const metadata: Metadata = { robots: { index: false } };

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" tabIndex={-1} className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-8 text-center">
        <div className="text-3xl font-bold tracking-tight text-primary">QwikApply</div>
        <p className="mt-2 text-sm text-muted-foreground">Follow the companies you like. We find the jobs and apply for you.</p>
      </div>
      {children}
    </main>
  );
}
