'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/form';

const STEPS = [
  'In Chrome, press the QwikApply icon, then “My logins”.',
  'Set a passphrase the first time. We can’t recover it, so keep it somewhere safe.',
  'Bring in your logins from Chrome, or add one by hand.',
  'Turn on “Sign in with my saved logins” below.',
];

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
      <div className="space-y-2 text-sm">
        <h3 className="font-semibold">Add a login</h3>
        <ol className="list-decimal space-y-1 pl-5">{STEPS.map((x) => <li key={x}>{x}</li>)}</ol>
        <p className="text-muted-foreground">Works for job sites, such as a company’s careers site.</p>
      </div>
      <SwitchRow
        title="Sign in with my saved logins"
        description="When a job site asks you to sign in, the extension uses the login you saved for that exact site. It tries once and never resets a password. If the site emails a code, it is read from your connected Gmail and entered on that site only."
        checked={s.signIn}
        disabled={off && !s.signIn}
        onCheckedChange={(signIn) => set.mutate({ signIn })}
      />
      <SwitchRow
        title="Create an account when I have none"
        description="Uses your profile email and a new random password. You read the site’s terms and press its Create account button yourself."
        checked={s.create}
        disabled={off && !s.create}
        onCheckedChange={(create) => set.mutate({ create })}
      />
      <p className="text-sm text-muted-foreground">
        Passwords are encrypted in your browser and never reach our servers.{' '}
        {!s.realSites && 'For now this works on test pages only, until the login vault has passed a security test. '}
        {s.anySite && 'You chose not to have us check each site’s terms first. LinkedIn, Instahyre, Indeed and Naukri rule out tools like this and could block your account there. '}
        {s.create && !s.anySite && !s.createHosts.length && 'No site’s terms are cleared for new accounts yet, so you create those yourself.'}
      </p>
    </Card>
  );
}
