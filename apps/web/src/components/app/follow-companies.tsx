'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { errorMessage, keys, useFollows } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';

/** Accepts a careers URL with or without the protocol. */
export function normalizeCareersUrl(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  const withProto = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withProto);
    return u.hostname.includes('.') ? u.toString() : null;
  } catch {
    return null;
  }
}

export function FollowCompanies({ showList = true }: { showList?: boolean }) {
  const qc = useQueryClient();
  const follows = useFollows();
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const add = useMutation({
    mutationFn: (careersUrl: string) => api.discovery.follow({ careersUrl }),
    onSuccess: (f) => {
      toast.success(`Following ${f.company?.name ?? 'company'}. We’ll look for roles now.`);
      setUrl('');
      qc.invalidateQueries({ queryKey: keys.follows });
    },
    onError: (e) => setProblem(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.discovery.unfollow(id),
    onSuccess: () => {
      toast('Stopped following.');
      qc.invalidateQueries({ queryKey: keys.follows });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="space-y-4">
      <form
        noValidate
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          setProblem(null);
          const n = normalizeCareersUrl(url);
          if (!n) return setProblem('Paste a careers page link, like jobs.lever.co/company');
          add.mutate(n);
        }}
      >
        <Field
          label="Company careers page"
          htmlFor="careers-url"
          error={problem ?? undefined}
          hint="Works best with Greenhouse, Lever, Ashby and Workable job boards. Other sites are followed more slowly."
        >
          <div className="flex gap-2">
            <Input id="careers-url" inputMode="url" placeholder="boards.greenhouse.io/acme" value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={!!problem} aria-describedby={`careers-url-hint${problem ? ' careers-url-error' : ''}`} />
            <Button type="submit" loading={add.isPending}>Follow</Button>
          </div>
        </Field>
      </form>

      {showList &&
        (follows.isLoading ? (
          <Skeleton className="h-16" />
        ) : follows.isError ? (
          <ErrorState message={errorMessage(follows.error)} onRetry={() => follows.refetch()} />
        ) : follows.data!.length === 0 ? (
          <p className="text-sm text-muted-foreground">You’re not following any companies yet.</p>
        ) : (
          <ul className="space-y-2">
            {follows.data!.map((f) => (
              <li key={f.id}>
                <Card className="flex items-center gap-3 p-3">
                  <Building2 className="size-5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{f.company.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {f.company._count?.jobListings ?? 0} open role{(f.company._count?.jobListings ?? 0) === 1 ? '' : 's'}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon" aria-label={`Stop following ${f.company.name}`} onClick={() => remove.mutate(f.id)} disabled={remove.isPending}>
                    <Trash2 className="size-4" />
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
