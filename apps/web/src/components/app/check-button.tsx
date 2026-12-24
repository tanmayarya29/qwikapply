'use client';
import { useMutation } from '@tanstack/react-query';
import { CircleAlert, CircleCheck } from 'lucide-react';
import type { ConnectionCheck } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { Button } from '@/components/ui/button';

/** Tries a connected account now and says in one line whether it works. */
export function CheckButton({ label, check }: { label: string; check: () => Promise<ConnectionCheck> }) {
  const run = useMutation({ mutationFn: check });
  const result = run.isError ? { working: false, message: errorMessage(run.error) } : run.data;
  const Icon = result?.working ? CircleCheck : CircleAlert;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button variant="outline" size="sm" onClick={() => run.mutate()} loading={run.isPending}>{label}</Button>
      <p role="status" className="text-sm">
        {result && !run.isPending && (
          <span className={result.working ? 'inline-flex items-center gap-1.5 text-success' : 'inline-flex items-center gap-1.5 text-danger'}>
            <Icon className="size-4 shrink-0" aria-hidden />{result.message}
          </span>
        )}
      </p>
    </div>
  );
}
