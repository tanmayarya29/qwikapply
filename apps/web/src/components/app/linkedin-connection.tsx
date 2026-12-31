'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, type ExtensionDevice, optionalApi } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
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

/** Everything the user does to connect, in order. The page notices by itself when it worked. */
function ConnectSteps() {
  return (
    <div className="space-y-2 text-sm">
      <ol className="list-decimal space-y-1 pl-5">
        <li>In Chrome, press the QwikApply icon. If you don’t see it, press the puzzle piece next to the address bar first.</li>
        <li>If it says “Finish update”, press that and open QwikApply again.</li>
        <li>Press “Connect LinkedIn”, then “Allow” when Chrome asks.</li>
        <li>LinkedIn opens. Sign in there if it asks you to.</li>
      </ol>
      <p className="text-muted-foreground">
        No “Connect LinkedIn” button? Type <code className="select-all rounded bg-muted px-1">chrome://extensions</code> in the address bar, press the round arrow on QwikApply, and start again.
      </p>
    </div>
  );
}

/** The browser that saw LinkedIn last speaks for the account. */
function signInView(devices: ExtensionDevice[]) {
  const last = devices.filter((d) => d.linkedinState).sort((a, b) => (b.linkedinCheckedAt ?? '').localeCompare(a.linkedinCheckedAt ?? ''))[0];
  if (!devices.length) return { state: 'Needs the extension', on: false, text: <><a href="#extension" className={link}>Link the browser extension</a> first. Then choose “Connect LinkedIn” in it.</> };
  if (!last) return { state: 'Not connected', on: false, text: <ConnectSteps /> };
  if (last.linkedinState === 'signed_in') return { state: 'Connected', on: true, text: `You’re signed in, last seen ${timeAgo(last.linkedinCheckedAt!)}. With Easy Apply on, you get a button on LinkedIn jobs to fill the form.` };
  if (last.linkedinState === 'signed_out') return { state: 'Signed out', on: false, text: <>You’re signed out of LinkedIn in your browser. <a href="https://www.linkedin.com/login" target="_blank" rel="noopener noreferrer" className={link}>Sign in on LinkedIn<span className="sr-only"> (opens in a new tab)</span></a></> };
  return { state: 'Open LinkedIn once', on: false, text: <><a href="https://www.linkedin.com/jobs/" target="_blank" rel="noopener noreferrer" className={link}>Open LinkedIn<span className="sr-only"> (opens in a new tab)</span></a> in the browser with the extension, so we can see that you’re signed in.</> };
}

/** What is set up for LinkedIn, and the next step for each part. We never ask for a LinkedIn password. */
export function LinkedInConnection() {
  const people = useConnectionsSummary();
  const devices = useQuery({ queryKey: ['optional', 'extension'], queryFn: optionalApi.extension.devices, retry: false, refetchInterval: (q) => (q.state.data?.some((d) => d.linkedinState === 'signed_in') ? false : 5_000) });
  const easyApply = useQuery({ queryKey: keys.easyApply, queryFn: api.easyApply.get });
  const linked = devices.data ?? [];
  const signIn = signInView(linked);
  const uploaded = !!people.data?.people;
  return (
    <Section id="linkedin" title="LinkedIn" description="You stay signed in to LinkedIn in your own browser. We never ask for your LinkedIn password.">
      <Card className="divide-y divide-border">
        <Part title="People you know" on={uploaded} state={people.data ? (uploaded ? 'Uploaded' : 'Not uploaded') : null}>
          <ConnectionsUpload />
        </Part>
        <Part title="Your LinkedIn sign-in" on={signIn.on} state={devices.data ? signIn.state : null}>
          {devices.isError ? <p role="alert" className="text-sm text-danger">{errorMessage(devices.error)}</p> : <div className="text-sm">{signIn.text}</div>}
        </Part>
        <Part title="Easy Apply" on={!!easyApply.data?.enabled} state={easyApply.data ? (easyApply.data.enabled ? 'On' : 'Off') : null}>
          <p className="text-sm">
            {easyApply.data?.enabled ? (easyApply.data.auto ? 'Applying by itself is on, so Easy Apply forms are sent without you pressing Submit. ' : 'Open a job on LinkedIn and press “Fill this form”. You check it and press Submit. ') : 'Off until you read the warning and turn it on. '}
            <Link href="/linkedin?tab=easy-apply" className={link}>{easyApply.data?.enabled ? 'Change the limits' : 'Turn on Easy Apply'}</Link>
          </p>
        </Part>
      </Card>
    </Section>
  );
}
