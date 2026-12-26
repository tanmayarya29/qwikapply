import type { DoneBy, SubmittedAnswer } from '@/lib/application-view';

const BY: Record<DoneBy, string> = { agreed: 'Agreed for you', signed: 'Signed for you', written: 'Written for you' };

/** What was actually sent to the company, as a question/answer list. */
export function SubmittedAnswers({ rows }: { rows: SubmittedAnswer[] }) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">We didn’t keep a copy of the answers for this application.</p>;
  }
  return (
    <dl className="divide-y divide-border rounded-lg border border-border text-sm">
      {rows.map((r, i) => (
        <div key={i} className="grid gap-1 p-3 sm:grid-cols-[2fr_3fr] sm:gap-3">
          <dt className="font-medium">{r.label}</dt>
          <dd className="whitespace-pre-line break-words text-muted-foreground">{r.value || '(left blank)'}
            {r.by && <span className="mt-1 block text-xs font-medium text-foreground">{BY[r.by]}</span>}
            {r.text && <details className="mt-1 text-xs"><summary className="cursor-pointer">Read the terms</summary>{r.text}</details>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
