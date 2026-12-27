import type { Metadata } from 'next';
import { ExamResizer } from '@/components/app/exam-resizer';
import { shareCard } from '@/lib/site';

const title = 'UPSC photo and signature resizer';
const description = 'Free UPSC photo resizer: 400 × 500 pixel JPG, photo 20 to 200 KB and signature 20 to 100 KB. Runs in your browser, nothing is uploaded.';
const PATH = '/photo-signature-resizer/upsc';

export const metadata: Metadata = { title, description, alternates: { canonical: PATH }, openGraph: shareCard(title, description, PATH) };

const QUESTIONS = [
  { q: 'What size is the UPSC photo?', a: '400 × 500 pixels, as a JPG of 20 to 200 KB, going by the UPSC upload instructions linked on this page.' },
  { q: 'How do I make the UPSC signature file?', a: 'Sign three times in black ink, one below the other, on white paper. Photograph it, choose UPSC signature, and download a 400 × 500 pixel file of 20 to 100 KB.' },
  { q: 'Is my photo uploaded?', a: 'No. Your browser crops and resizes it, and hidden data such as location is removed.' },
];

export default function UpscResizerPage() {
  return <ExamResizer exam="upsc" title={title} description={description} intro="Choose your picture and download a UPSC-sized JPG. It is free, needs no account, and your picture stays on your device." questions={QUESTIONS} />;
}
