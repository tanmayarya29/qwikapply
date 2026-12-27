import type { Metadata } from 'next';
import { ExamResizer } from '@/components/app/exam-resizer';
import { shareCard } from '@/lib/site';

const title = 'IBPS photo and signature resizer';
const description = 'Free IBPS resizer: photo 200 × 230 (20 to 50 KB), signature 140 × 60 (10 to 20 KB), thumb print and declaration. Nothing is uploaded.';
const PATH = '/photo-signature-resizer/ibps';

export const metadata: Metadata = { title, description, alternates: { canonical: PATH }, openGraph: shareCard(title, description, PATH) };

const QUESTIONS = [
  { q: 'What size is the IBPS photo?', a: '200 × 230 pixels, as a JPG of 20 to 50 KB, going by the notification linked on this page.' },
  { q: 'What size is the IBPS signature?', a: '140 × 60 pixels and 10 to 20 KB. Use black ink on white paper, and not capital letters.' },
  { q: 'Do I need a thumb print and a declaration?', a: 'The notification linked on this page asks for a left thumb print and a handwritten declaration too. Pick each one in the list above the preview.' },
  { q: 'Is my photo uploaded?', a: 'No. Your browser does the work and the file goes straight to your downloads.' },
];

export default function IbpsResizerPage() {
  return <ExamResizer exam="ibps" title={title} description={description} intro="Make the IBPS photo, signature, left thumb print and handwritten declaration at the sizes the notification asks for. Free, with no account." questions={QUESTIONS} />;
}
