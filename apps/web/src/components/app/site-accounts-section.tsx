'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/form';

/** The user's two consents for job sites that need an account. The logins themselves stay in the extension. */
export function SiteAccountsSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.siteAccounts, queryFn: api.siteAccounts.get });
  const set = useMutation({
    mutationFn: api.siteAccounts.set,
    onSuccess: (d) => {
      qc.setQueryData(keys.siteAccounts, d);
      toast.success('Saved.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const s = q.data;
  const off = set.isPending || !s.available;
  return (
    <Card className="space-y-4 p-4">
      {!s.available && <p role="status" className="text-sm text-warning">We have stopped this for everyone for now.</p>}
      <SwitchRow
        title="Sign in with my saved logins"
        description="When a job site asks you to sign in, the extension uses the login you saved for that exact site. It tries once and never resets a password."
        checked={s.signIn}
        disabled={off && !s.signIn}
        onCheckedChange={(signIn) => set.mutate({ signIn })}
      />
      <SwitchRow
        title="Create an account when I have none"
        description="Uses your profile email and a new random password. You read the site’s terms and press its Create account button yourself. Only on sites whose terms allow it."
        checked={s.create}
        disabled={off && !s.create}
        onCheckedChange={(create) => set.mutate({ create })}
      />
      <p className="text-sm text-muted-foreground">
        Passwords are encrypted in your browser and never reach our servers. See them in the extension under My logins.{' '}
        {!s.realSites && 'For now this works on test pages only, until the login vault has passed a security test. '}
        {s.create && !s.createHosts.length && 'No site’s terms are cleared for new accounts yet, so you create those yourself.'}
      </p>
    </Card>
  );
}
