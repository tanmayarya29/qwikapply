'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, type KnownPerson } from '@/lib/api';
import { errorMessage, keys, useKnownPeople } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/card';
import { Textarea } from '@/components/ui/form';
import { useConnectionsSummary } from './connections-upload';

/** "You know 3 people here", when the user's LinkedIn file has someone at this company. */
export function KnownPeopleBadge({ company, onClick }: { company: string; onClick?: () => void }) {
  const found = useKnownPeople().get(company);
  if (!found) return null;
  const { people, possible } = found;
  const text = people ? `You know ${people === 1 ? '1 person' : `${people} people`} here` : `You may know ${possible === 1 ? '1 person' : `${possible} people`} here`;
  const className = 'inline-flex items-center gap-1 text-xs font-medium text-primary';
  const content = <><Users className="size-3.5 shrink-0" aria-hidden />{text}</>;
  return onClick ? <button type="button" onClick={onClick} className={`${className} min-h-9 underline`}>{content}</button> : <span className={className}>{content}</span>;
}

function Person({ person, applicationId }: { person: KnownPerson; applicationId: string }) {
  const qc = useQueryClient();
  const [text, setText] = useState(person.message);
  const [open, setOpen] = useState(false);
  const id = `ask-${person.id}`;
  const asked = useMutation({
    mutationFn: (value: boolean) => api.linkedInConnections.setAsked(applicationId, person.id, value),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...keys.linkedInConnections, applicationId] });
      qc.invalidateQueries({ queryKey: [...keys.applications, applicationId] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  // The link opens by itself; only the copy can fail.
  const copy = () => {
    navigator.clipboard.writeText(text).then(
      () => toast.success('Message copied. Press Message on their profile, paste it and send.'),
      () => toast.error('Couldn’t copy. Select the text and copy it instead.'),
    );
  };
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{person.name}</p>
          <p className="text-sm text-muted-foreground">{[person.position, person.company].filter(Boolean).join(' at ')}</p>
          {person.askedAt && <p className="text-sm text-muted-foreground">You asked {timeAgo(person.askedAt)}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" aria-expanded={open} aria-controls={`${id}-form`} onClick={() => setOpen(!open)}>
            {open ? 'Close' : person.askedAt ? 'Read the message' : 'Ask for a referral'}<span className="sr-only">: {person.name}</span>
          </Button>
        </div>
      </div>
      {open && (
        <div id={`${id}-form`} className="space-y-3">
          <label htmlFor={id} className="text-sm font-medium">Your message to {person.name}</label>
          <Textarea id={id} rows={9} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={person.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={copy}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Copy and open their profile <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens LinkedIn in a new tab)</span>
            </a>
            {person.askedAt ? (
              <Button variant="ghost" size="sm" onClick={() => asked.mutate(false)} loading={asked.isPending}>I haven’t sent it</Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => asked.mutate(true)} loading={asked.isPending}><Check className="size-4" aria-hidden />I’ve sent it</Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

function PeopleGroup({ people, applicationId }: { people: KnownPerson[]; applicationId: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? people : people.slice(0, 5);
  return (
    <>
      <ul className="divide-y divide-border border-y border-border">{shown.map((p) => <Person key={p.id} person={p} applicationId={applicationId} />)}</ul>
      {shown.length < people.length && <Button variant="ghost" size="sm" onClick={() => setAll(true)}>Show all {people.length}</Button>}
    </>
  );
}

/** Who the user knows at one job's company, each with a message ready to send. */
export function KnownPeoplePanel({ applicationId, company }: { applicationId: string; company: string }) {
  const summary = useConnectionsSummary();
  const uploaded = !!summary.data?.people;
  const q = useQuery({ queryKey: [...keys.linkedInConnections, applicationId], queryFn: () => api.linkedInConnections.forApplication(applicationId), enabled: uploaded });
  const same = q.data?.filter((p) => p.sameCompany) ?? [];
  const similar = q.data?.filter((p) => !p.sameCompany) ?? [];
  return (
    <section aria-labelledby={`known-${applicationId}`} className="space-y-3">
      <h3 id={`known-${applicationId}`} className="text-sm font-semibold">People you know at {company}</h3>
      {summary.isLoading || (uploaded && q.isLoading) ? (
        <Skeleton className="h-16" />
      ) : summary.isError || q.isError ? (
        <p role="alert" className="text-sm text-danger">{errorMessage(summary.error ?? q.error)}</p>
      ) : !uploaded ? (
        <p className="text-sm text-muted-foreground">
          <Link href="/connections#linkedin" className="text-primary underline">Upload your LinkedIn connections</Link> to see who you know here.
        </p>
      ) : !same.length && !similar.length ? (
        <p className="text-sm text-muted-foreground">Nobody in your LinkedIn connections works here.</p>
      ) : (
        <>
          {!!same.length && <PeopleGroup people={same} applicationId={applicationId} />}
          {!!similar.length && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">These people work somewhere with a similar name. Check that it’s the same company before you write.</p>
              <PeopleGroup people={similar} applicationId={applicationId} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
