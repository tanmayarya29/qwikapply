'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { breaksRule, errorMessage, keys } from '@/lib/queries';

/** Retry / Resume / Remove (with undo) shared by the cards and the detail sheet. */
export function useApplicationActions() {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: keys.applications });
    qc.invalidateQueries({ queryKey: keys.jobs });
    qc.invalidateQueries({ queryKey: keys.stats });
    qc.invalidateQueries({ queryKey: keys.inbox });
  };

  // jobs/:id/apply is the one entry point that enforces the retry policy and the "submit already attempted" guard.
  const run = useMutation({
    mutationFn: ({ id, anyway }: { id: string; kind: 'retry' | 'resume'; company: string; anyway?: boolean }) => api.jobs.apply(id, anyway),
    onSuccess: (_d, v) => {
      toast.success(v.kind === 'retry' ? `Trying ${v.company} again.` : `Picking up ${v.company} where it left off.`);
      refresh();
    },
    onError: (e, v) => {
      if (breaksRule(e)) toast.warning(errorMessage(e), { duration: 15_000, action: { label: 'Apply anyway', onClick: () => run.mutate({ ...v, anyway: true }) } });
      else toast.error(errorMessage(e));
      refresh();
    },
  });

  const archive = useMutation({
    mutationFn: ({ ids, archived }: { ids: string[]; archived: boolean }) => api.applications.archive(ids, archived),
    onSuccess: (res, v) => {
      refresh();
      if (!v.archived) { toast.success('Restored.'); return; }
      const done = res.results.filter((r) => r.success).map((r) => r.id);
      const failed = res.results.length - done.length;
      if (failed > 0) toast.error(`${failed} could not be removed (still in progress or already gone).`);
      if (done.length > 0) {
        toast(done.length === 1 ? 'Application removed.' : `${done.length} applications removed.`, {
          duration: 8000,
          action: { label: 'Undo', onClick: () => archive.mutate({ ids: done, archived: false }) },
        });
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return { run, archive };
}
