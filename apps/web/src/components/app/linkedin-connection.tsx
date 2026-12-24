'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, optionalApi } from '@/lib/api';
import { keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Badge, Card } from '@/components/ui/card';
import { ConnectionsUpload, useConnectionsSummary } from './connections-upload';
import { Section } from './optional-sections';

function Part({ title, state, on, children }: { title: string; state: string | null; on: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {state && <Badge tone={on ? 'success' : 'neutral'}>{state}</Badge>}
      </div>
      {children}
    </div>
  );
}

const link = 'text-primary underline';

/** What is set up for LinkedIn, and the next step for each part. We never ask for a LinkedIn password. */
export function LinkedInConnection() {
  const people = useConnectionsSummary();
  const devices = useQuery({ queryKey: ['optional', 'extension'], queryFn: optionalApi.extension.devices, retry: false });
  const easyApply = useQuery({ queryKey: keys.easyApply, queryFn: api.easyApply.get });
  const linked = devices.data ?? [];
  const seen = linked.map((d) => d.lastSeenAt).filter(Boolean).sort().pop();
  const uploaded = !!people.data?.people;
  return (
    <Section id="linkedin" title="LinkedIn" description="You stay signed in to LinkedIn in your own browser. We never ask for your LinkedIn password.">
      <Card className="divide-y divide-border">
        <Part title="People you know" on={uploaded} state={people.data ? (uploaded ? 'Uploaded' : 'Not uploaded') : null}>
          <ConnectionsUpload />
        </Part>
        <Part title="Browser extension" on={!!linked.length} state={devices.data ? (linked.length ? 'Linked' : 'Not linked') : null}>
          <p className="text-sm">
            {linked.length
              ? `Fills forms on LinkedIn in your browser.${seen ? ` Last used ${timeAgo(seen)}.` : ' Not used yet.'}`
              : <><a href="#extension" className={link}>Link the browser extension</a> to fill forms on LinkedIn.</>}
          </p>
        </Part>
        <Part title="Easy Apply" on={!!easyApply.data?.enabled} state={easyApply.data ? (easyApply.data.enabled ? 'On' : 'Off') : null}>
          <p className="text-sm">
            {easyApply.data?.enabled ? 'Open a job on LinkedIn and choose “Fill this Easy Apply form” in the extension. You press Submit. ' : 'Off until you read the warning and turn it on. '}
            <Link href="/linkedin?tab=easy-apply" className={link}>{easyApply.data?.enabled ? 'Change the limits' : 'Turn on Easy Apply'}</Link>
          </p>
        </Part>
      </Card>
    </Section>
  );
}
