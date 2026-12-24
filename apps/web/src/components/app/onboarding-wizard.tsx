'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, parseResume, type Resume } from '@/lib/api';
import { errorMessage, keys, useProfile, useResumes } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { ResumeUploader } from './resume-uploader';
import { ResumeReading, useReadAgain } from './resume-reading';
import { ProfileForm } from './profile-form';
import { AutopilotForm } from './autopilot-form';

/** Everything else has a working default, or is asked when a form first needs it. */
const STEPS = ['Resume', 'Your details', 'Roles', 'Applying'] as const;

export function Wizard() {
  const router = useRouter();
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [resume, setResume] = useState<Resume | null>(null);
  const [roles, setRoles] = useState('');
  const [locations, setLocations] = useState('');
  const profile = useProfile();
  const next = () => setStep((s) => Math.min(s + 1, STEPS.length - 1));
  const back = () => setStep((s) => Math.max(s - 1, 0));

  const prefill = useMutation({
    mutationFn: async () => {
      await api.profile.setup();
      return Promise.all([api.profile.prefill(), api.preferences.get()]);
    },
    onSuccess: ([p, prefs]) => {
      qc.setQueryData(keys.profile, p);
      qc.setQueryData(['auto-setup'], { filled: [] }); // shown on the next steps, so no message later
      setRoles(prefs.roles.join(', '));
      setLocations(prefs.locations.join(', '));
      next();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const prefs = useMutation({
    mutationFn: () => api.preferences.update({ roles: roles.trim() || undefined, locations: locations.trim() || undefined }),
    onSuccess: next,
    // Saving preferences is best-effort: matching still works from the resume, so never block setup.
    onError: () => { toast('We couldn’t save that just now. You can set it later.'); next(); },
  });
  const finish = useMutation({
    mutationFn: async () => { try { await api.matching.run(); } catch { /* may be rate limited; feed still loads */ } },
    onSettled: () => {
      qc.setQueryData(['setup-check'], false);
      toast.success('You’re set. We’re looking for your first matches.');
      router.replace('/jobs');
    },
  });

  const saved = useResumes().data?.find((r) => r.type === 'master');
  const readSaved = useReadAgain((r) => { setResume(r); prefill.mutate(); });
  const parsed = resume ? parseResume(resume).personalInfo : null;

  return (
    <main id="main" tabIndex={-1} className="mx-auto min-h-dvh w-full max-w-xl px-4 py-8">
      <div className="mb-6">
        <div className="text-xl font-bold text-primary">QwikApply</div>
        <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">Step {step + 1} of {STEPS.length}: {STEPS[step]}</p>
        <div className="mt-3 flex gap-1" aria-hidden>
          {STEPS.map((s, i) => <div key={s} className={`h-1.5 flex-1 rounded-full ${i <= step ? 'bg-primary' : 'bg-muted'}`} />)}
        </div>
      </div>

      <Card className="p-5">
        {step === 0 && (
          <div className="space-y-4">
            <h1 className="text-xl font-semibold">Start with your resume</h1>
            <p className="text-sm text-muted-foreground">We read it to match you with jobs and fill in your details.</p>
            <ResumeUploader onUploaded={(r) => { setResume(r); prefill.mutate(); }} />
            {saved && (
              <div className="border-t border-border pt-4">
                <p className="mb-2 text-sm">You already added <strong className="break-words">{saved.name}</strong>.</p>
                <Button variant="outline" onClick={() => readSaved.mutate(saved.id)} loading={readSaved.isPending} disabled={prefill.isPending}>
                  {readSaved.isPending ? 'Reading your resume…' : 'Use this resume'}
                </Button>
              </div>
            )}
            {prefill.isPending && <p role="status" className="text-sm text-muted-foreground">Filling in your details…</p>}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <h1 className="text-xl font-semibold">Does this look right?</h1>
            <p className="text-sm text-muted-foreground">Here’s what we found. Fix anything that’s off. Blank answers can wait: we ask when a form needs one.</p>
            {parsed?.name || parsed?.email ? (
              <ul className="space-y-1 rounded-lg bg-muted p-3 text-sm">
                {parsed.name && <li><strong>Name:</strong> {parsed.name}</li>}
                {parsed.email && <li><strong>Email:</strong> {parsed.email}</li>}
                {parsed.phone && <li><strong>Phone:</strong> {parsed.phone}</li>}
                {parsed.location && <li><strong>Location:</strong> {parsed.location}</li>}
              </ul>
            ) : null}
            {resume && <ResumeReading resume={resume} onRead={setResume} />}
            <ProfileFormBasics onSaved={next} loaded={!profile.isLoading} />
          </div>
        )}

        {step === 2 && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); prefs.mutate(); }}>
            <h1 className="text-xl font-semibold">What are you looking for?</h1>
            {(roles || locations) && <p className="text-sm text-muted-foreground">We started this from your resume.</p>}
            <Field label="Roles" htmlFor="roles" hint="Separate with commas, like “Product Designer, UX Designer”">
              <Input id="roles" value={roles} onChange={(e) => setRoles(e.target.value)} />
            </Field>
            <Field label="Locations" htmlFor="locations" hint="Cities or “Remote”, separated with commas">
              <Input id="locations" value={locations} onChange={(e) => setLocations(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={back}>Back</Button>
              <Button type="submit" loading={prefs.isPending}>Continue</Button>
              <Button variant="ghost" onClick={next}>Skip</Button>
            </div>
          </form>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h1 className="text-xl font-semibold">How should we apply?</h1>
            <p className="text-sm text-muted-foreground">We start safe: you approve each one, five a day at most. Change it any time.</p>
            <AutopilotForm compact submitLabel="Find my jobs" onSaved={() => finish.mutate()} />
            <Button variant="ghost" onClick={back}>Back</Button>
          </div>
        )}
      </Card>

      <p className="mt-4 text-center text-sm">
        <button
          className="text-muted-foreground underline"
          onClick={() => {
            try { localStorage.setItem('qa-onboarding-skipped', '1'); } catch { /* ignore */ }
            router.replace('/');
          }}
        >
          Skip setup for now
        </button>
      </p>
    </main>
  );
}

/** Contact details only, confirmed after the resume prefill. */
function ProfileFormBasics({ onSaved }: { onSaved: () => void; loaded: boolean }) {
  return <ProfileForm sections="all" submitLabel="Looks good" onSaved={onSaved} />;
}
