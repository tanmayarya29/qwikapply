'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type PostReading, type SavedPost } from '@/lib/api';
import { jobSearches } from '@/lib/job-searches';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';
import { Links } from './job-search-links';
import { RecruiterEmailPanel } from './recruiter-email';

function Saved({ post, onAnother }: { post: SavedPost; onAnother: () => void }) {
  return (
    <Card className="space-y-4 p-4">
      <div role="status" className="space-y-1 text-sm">
        <p className="font-medium">{post.created ? 'Saved. Your messages are under “People to message”.' : 'You saved this post before. Its messages are under “People to message”.'}</p>
        {post.reason && <p className="text-muted-foreground">{post.reason}</p>}
        {!post.addresses.length && <p className="text-muted-foreground">The post gives no hiring address, so write to its author on LinkedIn.</p>}
      </div>
      {!!post.addresses.length && <RecruiterEmailPanel applicationId={post.applicationId} />}
      <Button variant="outline" onClick={onAnother}>Add another post</Button>
    </Card>
  );
}

/** Paste, check what we read, save. Nothing is written from a guess the user has not seen. */
function AddPost() {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [found, setFound] = useState<PostReading | null>(null);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [saved, setSaved] = useState<SavedPost | null>(null);
  const read = useMutation({
    mutationFn: () => api.linkedin.readPost(text),
    onSuccess: (r) => {
      setFound(r);
      setTitle(r.title ?? '');
      setCompany(r.company ?? '');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const save = useMutation({
    mutationFn: () => api.linkedin.savePost({ text, url: url.trim(), title: title.trim(), company: company.trim() }),
    onSuccess: (r) => {
      setSaved(r);
      void qc.invalidateQueries({ queryKey: keys.outreach });
      void qc.invalidateQueries({ queryKey: keys.applications });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const again = () => {
    setText('');
    setFound(null);
    setUrl('');
    setSaved(null);
  };
  if (saved) return <Saved post={saved} onAnother={again} />;
  return (
    <Card className="p-4">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (found) save.mutate(); else read.mutate(); }}>
        <Field label="Text of the post" htmlFor="post-text" hint="Found one worth answering? Copy its text and paste it here.">
          <Textarea id="post-text" rows={5} required minLength={20} maxLength={8000} value={text} onChange={(e) => { setText(e.target.value); setFound(null); }} />
        </Field>
        {!found ? (
          <Button type="submit" loading={read.isPending} disabled={text.trim().length < 20}>Read the post</Button>
        ) : (
          <>
            <p role="status" className="text-sm">
              {found.addresses.length ? <>It gives a hiring address: <strong className="break-all">{found.addresses[0].email}</strong>.</> : 'It gives no hiring address.'} Check the role and company, because your messages use them.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Role" htmlFor="post-title"><Input id="post-title" required minLength={2} maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
              <Field label="Company" htmlFor="post-company"><Input id="post-company" required maxLength={100} value={company} onChange={(e) => setCompany(e.target.value)} /></Field>
            </div>
            <Field label="Link to the post" htmlFor="post-url" hint="In the post’s menu on LinkedIn, choose “Copy link to post”.">
              <Input id="post-url" type="url" required maxLength={1000} value={url} onChange={(e) => setUrl(e.target.value)} />
            </Field>
            <Button type="submit" loading={save.isPending} disabled={!title.trim() || !company.trim() || !url.trim()}>Save and write messages</Button>
          </>
        )}
      </form>
    </Card>
  );
}

/** Posts about open roles. The user searches and copies on LinkedIn; we never read it. */
export function LinkedInPosts() {
  const prefs = useQuery({ queryKey: keys.preferences, queryFn: api.preferences.get });
  const posts = prefs.data ? jobSearches(prefs.data.roles, prefs.data.locations).posts : [];
  return (
    <div className="space-y-5">
      {prefs.isLoading && <Skeleton className="h-24" />}
      {prefs.isError && <ErrorState message={errorMessage(prefs.error)} onRetry={() => prefs.refetch()} />}
      {prefs.data &&
        (posts.length ? (
          <Links title="Search posts from the last 24 hours" items={posts} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Add the roles you want in <Link href="/settings" className="text-primary underline">Settings</Link> to get ready-made searches.
          </p>
        ))}
      <AddPost />
    </div>
  );
}
