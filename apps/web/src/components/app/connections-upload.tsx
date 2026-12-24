'use client';
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { NoConnectionsError, connectionsFrom } from '@/lib/linkedin-export';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/card';
import { ConfirmDialog } from './confirm-dialog';

export const useConnectionsSummary = () => useQuery({ queryKey: keys.linkedInConnections, queryFn: api.linkedInConnections.summary });

const EXPORT_URL = 'https://www.linkedin.com/mypreferences/d/download-my-data';

/** Upload, replace or delete the connections file from LinkedIn's own data download. */
export function ConnectionsUpload() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState(false);
  const q = useConnectionsSummary();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.linkedInConnections });
  const upload = useMutation({
    mutationFn: async (file: File) => api.linkedInConnections.upload(await connectionsFrom(file)),
    onSuccess: (d) => { toast.success(`${d.people.toLocaleString()} ${d.people === 1 ? 'person' : 'people'} added.`); void refresh(); },
    onError: (e) => toast.error(e instanceof NoConnectionsError ? e.message : errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: api.linkedInConnections.remove,
    onSuccess: () => { setConfirm(false); toast('Your connections were deleted.'); void refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-16" />;
  if (q.isError) return <p role="alert" className="text-sm text-danger">{errorMessage(q.error)}</p>;
  const { people, uploadedAt } = q.data!;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {people
          ? `${people.toLocaleString()} people, uploaded ${new Date(uploadedAt!).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}. Upload a new file now and then to keep it current.`
          : 'Upload your connections once to see who you know at each job’s company.'}
      </p>
      {!people && (
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>
            <a className="text-primary underline" href={EXPORT_URL} target="_blank" rel="noopener noreferrer">
              Open LinkedIn’s data download<span className="sr-only"> (opens in a new tab)</span>
            </a>{' '}
            and ask for a file with your connections.
          </li>
          <li>LinkedIn emails you when it’s ready. Download it.</li>
          <li>Upload it here, still zipped if you like. We only take the connections out of it, without email addresses.</li>
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          type="file"
          accept=".zip,.csv"
          className="sr-only"
          tabIndex={-1}
          aria-label="LinkedIn connections file"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload.mutate(f); }}
        />
        <Button variant={people ? 'outline' : 'primary'} onClick={() => input.current?.click()} loading={upload.isPending}>
          <Upload className="size-4" aria-hidden />{people ? 'Upload a new file' : 'Upload the file'}
        </Button>
        {!!people && <Button variant="outline" onClick={() => setConfirm(true)}>Delete</Button>}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete your LinkedIn connections?"
        description="We’ll remove everyone in the list and the notes on who you asked. Nothing changes on LinkedIn."
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </div>
  );
}
