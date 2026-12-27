import Link from 'next/link';
import { GovPhoto } from '@/components/app/gov-photo';
import { JsonLd, Questions } from '@/components/app/public-parts';
import { PRESETS } from '@/lib/gov-image';
import { siteUrl } from '@/lib/site';

interface Props {
  exam: 'upsc' | 'ibps';
  title: string;
  description: string;
  intro: string;
  questions: { q: string; a: string }[];
}

/** One recruiter's sizes, the tool already set to them, and what its instructions ask for. */
export function ExamResizer({ exam, title, description, intro, questions }: Props) {
  const site = siteUrl();
  const files = PRESETS.filter((p) => p.id.startsWith(`${exam}-`));
  const path = `/photo-signature-resizer/${exam}`;
  return (
    <>
      {site && <JsonLd data={{ '@context': 'https://schema.org', '@graph': [
        { '@type': 'WebApplication', name: title, url: `${site}${path}`, description, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', offers: { '@type': 'Offer', price: 0, priceCurrency: 'INR' } },
        { '@type': 'BreadcrumbList', itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Photo and signature resizer', item: `${site}/photo-signature-resizer` },
          { '@type': 'ListItem', position: 2, name: title, item: `${site}${path}` },
        ] },
      ] }} />}
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:pt-14">
        <p className="mb-3 text-sm"><Link href="/photo-signature-resizer" className="text-primary underline">All photo and signature sizes</Link></p>
        <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mb-8 mt-5 max-w-2xl text-lg text-muted-foreground">{intro}</p>
        <GovPhoto saves={false} start={files[0].id} />

        <h2 className="mt-14 text-2xl font-bold tracking-tight">Size and rules for each file</h2>
        <div className="mt-6 grid gap-8 md:grid-cols-2">
          {files.map((p) => (
            <section key={p.id} className="space-y-2">
              <h3 className="font-semibold">{p.label}</h3>
              <p>JPG, {p.width} × {p.height} pixels, {p.minKb} to {p.maxKb} KB{p.dpi ? `, ${p.dpi} dpi` : ''}.</p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{p.tips.map((t) => <li key={t}>{t}</li>)}</ul>
            </section>
          ))}
        </div>
        {files[0].source && <p className="mt-8 max-w-prose text-sm text-muted-foreground">Read on 24 December 2026 from the <a href={files[0].source.url} className="text-primary underline">{files[0].source.label}</a>. Your own notice always wins. QwikApply isn’t connected to UPSC, IBPS or any government body.</p>}
      </div>
      <div className="border-t border-border"><Questions items={questions} title="Questions about the files" /></div>
    </>
  );
}
