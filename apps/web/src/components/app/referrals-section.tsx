'use client';
import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { Section } from './optional-sections';

export function ReferralsSection() {
  const q = useQuery({ queryKey: ['referrals'], queryFn: api.referrals, retry: false });
  if (q.isError && q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 501)) return null;
  if (q.isError) return null;
  if (q.isLoading) return <Skeleton className="h-28" />;
  const r = q.data!;
  async function copy() {
    try { await navigator.clipboard.writeText(r.link); toast.success('Link copied.'); }
    catch { toast.error('Couldn’t copy. Select the link and copy it instead.'); }
  }
  return (
    <Section title="Invite friends" description="Share your link. We’ll count who signs up.">
      <Card className="space-y-3 p-4">
        <div className="flex gap-2">
          <Input readOnly aria-label="Your invite link" value={r.link} onFocus={(e) => e.currentTarget.select()} />
          <Button variant="outline" onClick={copy}><Copy className="size-4" aria-hidden />Copy</Button>
        </div>
        <p className="text-sm text-muted-foreground">
          <strong className="tabular-nums text-foreground">{r.invited}</strong> invited · <strong className="tabular-nums text-foreground">{r.joined}</strong> joined
        </p>
      </Card>
    </Section>
  );
}
