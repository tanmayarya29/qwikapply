import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

const FIELDS = [
  { label: 'Full name', value: 'Asha Verma', from: 'your resume' },
  { label: 'Years of experience', value: '4', from: 'your resume' },
  { label: 'Notice period', value: '30 days', from: 'your profile' },
  { label: 'Do you need visa sponsorship?', value: 'Yes', from: 'an answer you saved' },
];

/** What the product does, shown on a made-up application: everything known is filled, the one new question is left. */
export function FilledForm() {
  return (
    <figure className="rounded-2xl border border-border bg-background p-4 sm:p-6">
      <figcaption>
        <p className="font-semibold">Backend Engineer</p>
        <p className="text-sm text-muted-foreground">Juniper Works, a made-up example</p>
      </figcaption>
      <dl className="mt-5 space-y-3">
        {FIELDS.map((f, i) => (
          <div key={f.label} className="public-fill" style={{ animationDelay: `${300 + i * 260}ms` }}>
            <dt className="text-sm text-muted-foreground">{f.label}</dt>
            <dd className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 rounded-lg border border-border bg-card px-3 py-2">
              <span className="font-medium">{f.value}</span>
              <span className="text-xs text-success">From {f.from}</span>
            </dd>
          </div>
        ))}
        <div>
          <dt className="text-sm font-medium">Have you worked with event streams?</dt>
          <dd className="mt-1 rounded-lg border-2 border-primary bg-card px-3 py-2">
            <span className="block text-muted-foreground">Your answer</span>
            <span className="mt-3 block text-sm text-accent-foreground">New question. Answer it once and we’ll remember it.</span>
          </dd>
        </div>
      </dl>
    </figure>
  );
}

export function StartNow({ title, text }: { title: string; text: string }) {
  return (
    <section className="bg-accent text-accent-foreground">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-6 px-4 py-14 sm:px-6 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">{title}</h2>
          <p className="mt-2 max-w-xl">{text}</p>
        </div>
        <Link href="/register" className={buttonVariants({ size: 'lg' })}>Create account</Link>
      </div>
    </section>
  );
}

export function Questions({ items }: { items: { q: string; a: string }[] }) {
  return (
    <section className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-8 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_2fr]">
      <h2 className="text-2xl font-bold tracking-tight">Questions people ask first</h2>
      <div className="divide-y divide-border border-y border-border">
        {items.map((x) => (
          <details key={x.q} className="group py-4">
            <summary className="cursor-pointer font-medium">{x.q}</summary>
            <p className="mt-2 max-w-2xl text-muted-foreground">{x.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** Structured data for search engines. "<" is escaped so text can never close the script tag. */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}
