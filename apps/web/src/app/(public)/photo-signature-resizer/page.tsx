import type { Metadata } from 'next';
import Link from 'next/link';
import { GovPhoto } from '@/components/app/gov-photo';
import { JsonLd, Questions } from '@/components/app/public-parts';
import { PRESETS } from '@/lib/gov-image';
import { shareCard, siteUrl } from '@/lib/site';

const title = 'Photo and signature resizer for UPSC and IBPS forms';
const description = 'Crop and resize your photo, signature or thumb print to the exact pixels and KB a government job form asks for. Free, and your picture stays on your device.';
const PATH = '/photo-signature-resizer';

export const metadata: Metadata = { title, description, alternates: { canonical: PATH }, openGraph: shareCard(title, description, PATH) };

const KNOWN = PRESETS.filter((p) => p.source);

const QUESTIONS = [
  { q: 'Is my photo uploaded anywhere?', a: 'No. Your browser does the work, and the finished file goes straight to your downloads. Hidden data in the picture, such as where it was taken, is removed.' },
  { q: 'Can I use it for SSC, RRB or a state exam?', a: 'Yes. Choose “Another form” and type the width, height and KB limits from your notice. We only list ready-made sizes where we have read the official instructions.' },
  { q: 'My photo is too small in KB. What happens?', a: 'Some forms refuse files below a minimum size. The tool adds empty space inside the file to reach it. The picture itself doesn’t change.' },
  { q: 'Will it remove the background or improve my face?', a: 'No. It only crops and resizes. Take the photo on the background your notice asks for.' },
];

export default function ResizerPage() {
  const site = siteUrl();
  return (
    <>
      {site && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'WebApplication', name: title, url: `${site}${PATH}`, description, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', offers: { '@type': 'Offer', price: 0, priceCurrency: 'INR' } }} />}
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-8 sm:px-6 lg:pt-14">
        <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mb-8 mt-5 max-w-2xl text-lg text-muted-foreground">Pick the form, add your picture and download a file inside the limits. No account needed, and nothing is uploaded.</p>
        <GovPhoto saves={false} />
        <p className="mt-6">Ready-made pages: <Link href="/photo-signature-resizer/upsc" className="text-primary underline">UPSC photo and signature</Link> and <Link href="/photo-signature-resizer/ibps" className="text-primary underline">IBPS photo, signature, thumb print and declaration</Link>.</p>

        <h2 className="mt-14 text-2xl font-bold tracking-tight">Sizes the forms ask for</h2>
        <div className="mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label="Sizes the forms ask for">
          <table className="w-full min-w-xl text-left">
            <thead><tr className="border-b border-input"><th scope="col" className="py-3 pr-4 font-semibold">File</th><th scope="col" className="py-3 pr-4 font-semibold">Pixels we make</th><th scope="col" className="py-3 pr-4 font-semibold">File size (JPG)</th><th scope="col" className="py-3 font-semibold">Official source</th></tr></thead>
            <tbody>{KNOWN.map((p) => <tr key={p.id} className="border-b border-border"><th scope="row" className="py-3 pr-4 font-medium">{p.label}</th><td className="py-3 pr-4">{p.width} × {p.height}</td><td className="py-3 pr-4">{p.minKb} to {p.maxKb} KB</td><td className="py-3"><a href={p.source!.url} className="text-primary underline">{p.source!.label}</a></td></tr>)}</tbody>
          </table>
        </div>
        <p className="mt-4 max-w-prose text-sm text-muted-foreground">Read on 24 December 2026. Your own notice always wins. QwikApply isn’t connected to UPSC, IBPS or any government body.</p>
      </div>
      <div className="border-t border-border"><Questions items={QUESTIONS} title="Questions about the files" /></div>
    </>
  );
}
