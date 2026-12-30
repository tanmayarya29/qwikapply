'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, Landmark, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api, type GovJob, type GovLinkCheck, type GovStatus } from '@/lib/api';
import { ageCheck, ageText, CATEGORY_LABELS, closesText, dayText, deadline, SECTOR_LABELS, type AboutMe, type Category } from '@/lib/gov-jobs';
import { errorMessage, keys } from '@/lib/queries';
import { Button, buttonVariants } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';

const useGovJobs = () => useQuery({ queryKey: keys.govJobs, queryFn: api.gov.jobs });

function OutLink({ href, children, primary, name }: { href: string; children: React.ReactNode; primary?: boolean; name: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: primary ? 'primary' : 'outline' })}>
      {children} <ExternalLink className="size-4" aria-hidden />
      <span className="sr-only">for {name} (opens in a new tab)</span>
    </a>
  );
}

const isQueueableGovUrl = (url: string) => /^https:\/\//i.test(url);

function GovAutoApplyBanner({ jobs }: { jobs: GovJob[] }) {
  const qc = useQueryClient();
  const saved = jobs.filter((j) => (j.status === 'saved' || j.status === 'applying') && isQueueableGovUrl(j.applyUrl));
  const open = jobs.filter((j) => deadline(j).text !== 'Closed' && j.status !== 'applied' && isQueueableGovUrl(j.applyUrl));
  const queue = saved.length ? saved : open;
  const target = queue[0];

  const start = useMutation({
    mutationFn: async (job: GovJob) => {
      if (job.status !== 'applying') await api.gov.setStatus(job.id, 'applying');
      return job;
    },
    onSuccess: (job) => {
      qc.invalidateQueries({ queryKey: keys.govJobs });
      window.open(job.applyUrl, '_blank', 'noopener,noreferrer');
      toast.success(`Opened ${job.title}. Click QwikApply → Start gov auto-apply in Chrome to auto-fill every page (OTP, CAPTCHA, payment and Submit stay with you).`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!queue.length) return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 border-primary/30 bg-accent/40 p-4">
      <div className="min-w-0">
        <h2 className="text-base font-semibold">Government job auto-apply</h2>
        <p className="text-sm text-muted-foreground">
          {saved.length
            ? `${saved.length} saved post${saved.length === 1 ? '' : 's'} ready. Opens the official portal and marks it Applying — then press QwikApply → Start gov auto-apply in Chrome.`
            : `${open.length} open official post${open.length === 1 ? '' : 's'}. Starts with ${target.title}; OTP, CAPTCHA, payment and Submit always stay with you.`}
        </p>
      </div>
      <Button loading={start.isPending} onClick={() => start.mutate(target)}>
        <Play className="size-4" aria-hidden />
        {saved.length ? 'Auto-apply saved jobs' : 'Auto-apply open jobs'}
      </Button>
    </Card>
  );
}

function GovJobCard({ job, me }: { job: GovJob; me: AboutMe }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (status: GovStatus) => api.gov.setStatus(job.id, status),
    onSuccess: (_r, status) => {
      toast.success(status === 'none' ? 'Removed.' : status === 'applied' ? 'Marked as applied.' : status === 'applying' ? 'Queued for auto-apply.' : 'Saved. We’ll remind you 7 days, 3 days and 1 day before it closes.');
      qc.invalidateQueries({ queryKey: keys.govJobs });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const autoApply = useMutation({
    mutationFn: async () => {
      if (job.status !== 'applying' && job.status !== 'applied') await api.gov.setStatus(job.id, 'applying');
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.govJobs });
      window.open(job.applyUrl, '_blank', 'noopener,noreferrer');
      toast.success(`Opened ${job.title}. Press QwikApply → Fill this government form in Chrome.`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const due = deadline(job);
  const age = ageCheck(job, me);
  const facts: [string, string | null][] = [
    ['Opens', job.opensAt && dayText(job.opensAt)],
    ['Last date', job.closesAt ? closesText(job.closesAt) : 'Not on the recruiter’s list. Check the notice.'],
    ['Exam date', job.examDate && dayText(job.examDate)],
    ['Seats', job.vacancies === null ? null : job.vacancies.toLocaleString('en-IN')],
    ['Pay level', job.payLevel],
    ['Qualification includes', job.qualifications.join(', ') || null],
    ['Age', ageText(job)],
    ['Fee', job.feeRupees === null ? null : `₹${job.feeRupees}${job.feeExempt ? ` (none for ${job.feeExempt})` : '. Check the notice for who pays less or nothing.'}`],
    ['Eligibility', job.qualifications.length || job.ageLimits ? null : 'Not read. See the official notice.'],
  ];
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-snug">{job.title}</h2>
          <p className="text-sm text-muted-foreground">
            {[job.organisation, job.recruiter + (job.noticeNo ? `, notice ${job.noticeNo}` : '')].filter(Boolean).join(' · ')}
          </p>
        </div>
        <Badge tone={due.tone}>{due.text}</Badge>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {facts.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {age && <p className={`mt-3 text-sm ${age.ok ? 'text-success' : 'text-danger'}`}>{age.ok ? 'Within the age limit.' : 'Outside the age limit.'} {age.text}</p>}
      {job.departmental && <p className="mt-3 text-sm text-warning">Only for people who already work in government.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {job.status !== 'applied' && due.text !== 'Closed' && isQueueableGovUrl(job.applyUrl) && (
          <Button loading={autoApply.isPending} onClick={() => autoApply.mutate()} aria-label={`Auto-apply for ${job.title}`}>
            <Play className="size-4" aria-hidden />Auto-apply
          </Button>
        )}
        <OutLink href={job.noticeUrl} name={job.title}>{job.applyUrl === job.noticeUrl ? 'Official page' : 'Official notice'}</OutLink>
        {job.applyUrl !== job.noticeUrl && <OutLink href={job.applyUrl} name={job.title}>Application site</OutLink>}
        {job.status ? (
          <>
            <label className="sr-only" htmlFor={`status-${job.id}`}>Your progress for {job.title}</label>
            <Select id={`status-${job.id}`} className="w-auto" value={job.status} disabled={set.isPending} onChange={(e) => set.mutate(e.target.value as GovStatus)}>
              <option value="saved">Saved</option>
              <option value="applying">Applying</option>
              <option value="applied">Applied</option>
            </Select>
            <Button variant="ghost" loading={set.isPending} onClick={() => set.mutate('none')} aria-label={`Remove ${job.title}`}>Remove</Button>
          </>
        ) : (
          <Button variant="outline" loading={set.isPending} onClick={() => set.mutate('saved')} aria-label={`Save and remind me: ${job.title}`}>Save and remind me</Button>
        )}
      </div>
    </Card>
  );
}

function LinkChecker() {
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const [result, setResult] = useState<GovLinkCheck | null>(null);
  const [title, setTitle] = useState('');
  const [closesOn, setClosesOn] = useState('');
  const check = useMutation({ mutationFn: () => api.gov.checkLink(url), onSuccess: setResult, onError: (e) => toast.error(errorMessage(e)) });
  const add = useMutation({
    mutationFn: () => api.gov.add({ title, url, ...(closesOn ? { closesOn } : {}) }),
    onSuccess: () => {
      toast.success('Saved to My applications.');
      setUrl(''); setTitle(''); setClosesOn(''); setResult(null);
      qc.invalidateQueries({ queryKey: keys.govJobs });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="p-4">
      <h2 className="text-base font-semibold">Is this notice real?</h2>
      <p className="mt-1 text-sm text-muted-foreground">Fake government job notices are common. Paste a link before you pay a fee or share documents. We look only at the address and never open it.</p>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); check.mutate(); }}>
        <Field label="Link to the notice" htmlFor="gov-link" className="min-w-0 flex-1 basis-64">
          <Input id="gov-link" value={url} required minLength={3} maxLength={2000} inputMode="url" autoComplete="off" onChange={(e) => { setUrl(e.target.value); setResult(null); }} />
        </Field>
        <Button type="submit" variant="outline" loading={check.isPending}>Check link</Button>
      </form>
      <div role="status">
        {result && (
          <p className={`mt-3 flex items-start gap-2 text-sm ${result.official ? 'text-success' : 'text-danger'}`}>
            {result.official ? <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> : <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
            {result.reason}
          </p>
        )}
      </div>
      {result?.official && (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <Field label="Post or exam" htmlFor="gov-title" className="min-w-0 flex-1 basis-56">
            <Input id="gov-title" value={title} required minLength={3} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label="Last date to apply" htmlFor="gov-closes">
            <Input id="gov-closes" type="date" value={closesOn} onChange={(e) => setClosesOn(e.target.value)} />
          </Field>
          <Button type="submit" loading={add.isPending}>Save and remind me</Button>
        </form>
      )}
    </Card>
  );
}

function NoticeReader() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const read = useMutation({
    mutationFn: (file: File) => api.gov.addNotice(file),
    onSuccess: (jobs) => {
      toast.success(`Saved ${jobs.length} ${jobs.length === 1 ? 'post' : 'posts'} from notice ${jobs[0]?.noticeNo ?? ''}. We’ll remind you before the last date.`);
      if (input.current) input.current.value = '';
      qc.invalidateQueries({ queryKey: keys.govJobs });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="p-4">
      <h2 className="text-base font-semibold">Read a UPSC notice for me</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Download an advertisement in English from{' '}
        <a href="https://www.upsc.gov.in/advertisements/" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">UPSC’s advertisements page<span className="sr-only"> (opens in a new tab)</span></a>{' '}
        and add it here. We pick out each post, the last date, fee, age limits and qualification. The file is not kept.
      </p>
      <Field label="UPSC advertisement (PDF)" htmlFor="gov-notice" className="mt-3">
        <input ref={input} id="gov-notice" type="file" accept="application/pdf" disabled={read.isPending} className="block w-full text-sm file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-input file:bg-card file:px-4 file:text-sm file:font-medium file:text-foreground" onChange={(e) => { const f = e.target.files?.[0]; if (f) read.mutate(f); }} />
      </Field>
      {read.isPending && <p role="status" className="mt-2 text-sm">Reading the notice…</p>}
    </Card>
  );
}

export function GovFind() {
  const jobs = useGovJobs();
  const saved = useQuery({ queryKey: keys.govPersonal, queryFn: api.gov.personal });
  const [typed, setTyped] = useState<Partial<AboutMe>>({});
  const [text, setText] = useState('');
  const [sector, setSector] = useState('');
  const [qualification, setQualification] = useState('');
  const [fits, setFits] = useState(false);
  const [departmental, setDepartmental] = useState(false);
  const me: AboutMe = {
    birthDate: typed.birthDate ?? saved.data?.birthDate ?? '',
    category: typed.category ?? (saved.data?.category as Category | null) ?? 'UR',
    disability: typed.disability ?? saved.data?.benchmarkDisability ?? false,
  };

  if (jobs.isPending) return <Skeleton className="h-64" />;
  if (jobs.isError) return <ErrorState message={errorMessage(jobs.error)} onRetry={() => jobs.refetch()} />;
  const open = jobs.data.jobs.filter((j) => deadline(j).text !== 'Closed');
  const qualifications = [...new Set(open.flatMap((j) => j.qualifications))].sort();
  const sectors = (Object.keys(SECTOR_LABELS) as GovJob['sector'][]).filter((k) => open.some((j) => j.sector === k));
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = open.filter((j) =>
    (departmental || !j.departmental) &&
    (!sector || j.sector === sector) &&
    (!qualification || j.qualifications.includes(qualification)) &&
    (!fits || ageCheck(j, me)?.ok !== false) &&
    words.every((w) => `${j.title} ${j.organisation ?? ''} ${j.recruiter} ${SECTOR_LABELS[j.sector]}`.toLowerCase().includes(w)),
  );

  return (
    <div className="space-y-5">
      <GovAutoApplyBanner jobs={jobs.data.jobs} />
      <Card className="p-4">
        <h2 className="text-base font-semibold">Check my age limit</h2>
        <p className="mt-1 text-sm text-muted-foreground">Worked out in your browser. What you type here is not saved.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Date of birth" htmlFor="gov-dob"><Input id="gov-dob" type="date" value={me.birthDate} onChange={(e) => setTyped({ ...typed, birthDate: e.target.value })} /></Field>
          <Field label="Category" htmlFor="gov-cat">
            <Select id="gov-cat" value={me.category} onChange={(e) => setTyped({ ...typed, category: e.target.value as Category })}>
              {Object.entries(CATEGORY_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" className="size-4" checked={me.disability} onChange={(e) => setTyped({ ...typed, disability: e.target.checked })} />
            Benchmark disability (40% or more)
          </label>
        </div>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="Search" htmlFor="gov-search" className="min-w-0 flex-1 basis-48"><Input id="gov-search" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Post or department" /></Field>
        <Field label="Kind of job" htmlFor="gov-sector">
          <Select id="gov-sector" value={sector} onChange={(e) => setSector(e.target.value)}>
            <option value="">All</option>
            {sectors.map((k) => <option key={k} value={k}>{SECTOR_LABELS[k]}</option>)}
          </Select>
        </Field>
        <Field label="Qualification" htmlFor="gov-qual">
          <Select id="gov-qual" value={qualification} onChange={(e) => setQualification(e.target.value)}>
            <option value="">Any</option>
            {qualifications.map((q) => <option key={q}>{q}</option>)}
          </Select>
        </Field>
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={fits} disabled={!me.birthDate} onChange={(e) => setFits(e.target.checked)} /> Hide posts outside my age</label>
        <label className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={departmental} onChange={(e) => setDepartmental(e.target.checked)} /> Show exams for serving staff</label>
      </div>

      <p className="text-sm text-muted-foreground">
        {shown.length} open{jobs.data.readAt ? `, list read ${closesText(jobs.data.readAt)}` : ''}. The official notice always decides.
      </p>
      {shown.length ? (
        <ul className="space-y-3">{shown.map((j) => <li key={j.id}><GovJobCard job={j} me={me} /></li>)}</ul>
      ) : (
        <EmptyState icon={Landmark} title="Nothing open matches" description={open.length ? 'Clear a filter above to see more.' : 'We read the official lists below every six hours. Until something shows here, add a UPSC notice or save one by its link.'} />
      )}

      <NoticeReader />
      <LinkChecker />

      <Card className="p-4">
        <h2 className="text-base font-semibold">Official sites</h2>
        <p className="mt-1 text-sm text-muted-foreground">We keep only the facts and a link to each notice. Openings on the sites marked “link only” are not shown above, so look there too.</p>
        <ul className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {jobs.data.sites.map((s) => (
            <li key={s.url} className="text-sm">
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2">
                {s.name} <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
              </a>
              <span className="block text-muted-foreground">{s.covers}</span>
              <span className={`block ${s.listed ? 'text-success' : 'text-muted-foreground'}`}>{s.listed ? `Read ${closesText(s.readAt!)}` : 'Link only.'}{s.note ? `${s.listed ? '. ' : ' '}${s.note}` : ''}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

const NOBODY: AboutMe = { birthDate: '', category: 'UR', disability: false };

export function GovMine() {
  const jobs = useGovJobs();
  if (jobs.isPending) return <Skeleton className="h-64" />;
  if (jobs.isError) return <ErrorState message={errorMessage(jobs.error)} onRetry={() => jobs.refetch()} />;
  const mine = jobs.data.jobs.filter((j) => j.status);
  if (!mine.length) return <EmptyState icon={Landmark} title="Nothing saved yet" description="Save an opening and we’ll remind you before it closes." />;
  return (
    <div className="space-y-5">
      <GovAutoApplyBanner jobs={mine} />
      <Card variant="subtle" className="p-4">
        <h2 className="text-base font-semibold">How to apply</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          <li>Read the official notice.</li>
          <li>Prepare your photo, signature and certificates under <Link href="/gov-jobs?tab=documents" className="text-primary underline underline-offset-2">Documents</Link>.</li>
          <li>Open the application site and sign in yourself.</li>
          <li>Press the QwikApply button in Chrome, then “Fill this government form”.</li>
          <li>Check everything, then do the declaration, codes, payment and final submit yourself.</li>
        </ol>
      </Card>
      <ul className="space-y-3">{mine.map((j) => <li key={j.id}><GovJobCard job={j} me={NOBODY} /></li>)}</ul>
    </div>
  );
}
