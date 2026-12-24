'use client';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { api, type ApplicationProfile, type ProfileUpdate } from '@/lib/api';
import { errorMessage, keys, useProfile } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Skeleton, ErrorState } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';

const tri = z.enum(['', 'yes', 'no']);
const optUrl = z.string().trim().refine((v) => v === '' || /^https?:\/\/\S+\.\S+/.test(v), 'Start with https://');
const optInt = (max: number) =>
  z.string().trim().refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) <= max), `Enter a whole number up to ${max}`);

export const profileSchema = z.object({
  firstName: z.string().trim().max(100),
  lastName: z.string().trim().max(100),
  email: z.string().trim().refine((v) => v === '' || /^\S+@\S+\.\S+$/.test(v), 'Enter a valid email'),
  phone: z.string().trim().max(40),
  city: z.string().trim().max(100),
  country: z.string().trim().max(100),
  linkedinUrl: optUrl,
  githubUrl: optUrl,
  portfolioUrl: optUrl,
  yearsExperience: optInt(60),
  authCountry: z.string().trim().refine((v) => v === '' || /^[A-Za-z]{2}$/.test(v), 'Use a 2-letter code, like US'),
  authStatus: z.enum(['', 'citizen', 'permanent_resident', 'work_visa', 'needs_sponsorship']),
  requiresSponsorship: tri,
  willingToRelocate: tri,
  remotePreference: z.enum(['', 'remote', 'hybrid', 'onsite', 'any']),
  salaryExpectation: optInt(100_000_000),
  salaryCurrency: z.string().trim().regex(/^[A-Za-z]{3}$/, 'Use a 3-letter code, like USD'),
  salaryPeriod: z.enum(['year', 'month', 'hour']),
  noticePeriodDays: optInt(365),
  earliestStartDate: z.string(),
  acknowledgePrivacyNotices: z.boolean(),
  eeoOptIn: z.boolean(),
});
export type ProfileFormValues = z.infer<typeof profileSchema>;

const fromTri = (b: boolean | null | undefined): '' | 'yes' | 'no' => (b == null ? '' : b ? 'yes' : 'no');
const toTri = (v: string) => (v === '' ? null : v === 'yes');
const num = (v: string) => (v.trim() === '' ? null : Number(v));
const str = (v: string) => (v.trim() === '' ? null : v.trim());

export function profileToForm(p: ApplicationProfile | undefined): ProfileFormValues {
  const auth = Object.entries(p?.workAuthorization ?? {})[0];
  return {
    firstName: p?.firstName ?? '',
    lastName: p?.lastName ?? '',
    email: p?.email ?? '',
    phone: p?.phone ?? '',
    city: p?.city ?? '',
    country: p?.country ?? '',
    linkedinUrl: p?.linkedinUrl ?? '',
    githubUrl: p?.githubUrl ?? '',
    portfolioUrl: p?.portfolioUrl ?? '',
    yearsExperience: p?.yearsExperience?.toString() ?? '',
    authCountry: auth?.[0] ?? '',
    authStatus: (auth?.[1] as ProfileFormValues['authStatus']) ?? '',
    requiresSponsorship: fromTri(p?.requiresSponsorship),
    willingToRelocate: fromTri(p?.willingToRelocate),
    remotePreference: p?.remotePreference ?? '',
    salaryExpectation: p?.salaryExpectation?.toString() ?? '',
    salaryCurrency: p?.salaryCurrency ?? 'USD',
    salaryPeriod: p?.salaryPeriod ?? 'year',
    noticePeriodDays: p?.noticePeriodDays?.toString() ?? '',
    earliestStartDate: p?.earliestStartDate ? p.earliestStartDate.slice(0, 10) : '',
    acknowledgePrivacyNotices: p?.extra?.acknowledgePrivacyNotices === true,
    eeoOptIn: p?.eeoOptIn ?? false,
  };
}

export function formToUpdate(v: ProfileFormValues, existing?: ApplicationProfile): ProfileUpdate {
  const workAuthorization = { ...(existing?.workAuthorization ?? {}) };
  if (v.authCountry && v.authStatus) workAuthorization[v.authCountry.toUpperCase()] = v.authStatus;
  const update: ProfileUpdate = {
    firstName: v.firstName.trim() || undefined,
    lastName: v.lastName.trim() || undefined,
    email: str(v.email) as string | undefined,
    phone: str(v.phone) as string | undefined,
    city: str(v.city) as string | undefined,
    country: str(v.country) as string | undefined,
    linkedinUrl: str(v.linkedinUrl) as string | undefined,
    githubUrl: str(v.githubUrl) as string | undefined,
    portfolioUrl: str(v.portfolioUrl) as string | undefined,
    yearsExperience: num(v.yearsExperience) as number | undefined,
    workAuthorization,
    requiresSponsorship: toTri(v.requiresSponsorship) as boolean | undefined,
    willingToRelocate: toTri(v.willingToRelocate) as boolean | undefined,
    remotePreference: (v.remotePreference || undefined) as ProfileUpdate['remotePreference'],
    salaryExpectation: num(v.salaryExpectation) as number | undefined,
    salaryCurrency: v.salaryCurrency.toUpperCase(),
    salaryPeriod: v.salaryPeriod,
    noticePeriodDays: num(v.noticePeriodDays) as number | undefined,
    earliestStartDate: v.earliestStartDate || undefined,
    eeoOptIn: v.eeoOptIn,
    acknowledgePrivacyNotices: v.acknowledgePrivacyNotices,
  };
  return update;
}

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-4 border-b border-border pb-6 last:border-0">
      <legend className="text-base font-semibold">{title}</legend>
      {description && <p className="-mt-2 text-sm text-muted-foreground">{description}</p>}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

const YesNo = ({ id, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { id: string }) => (
  <Select id={id} {...p}>
    <option value="">Not sure yet</option>
    <option value="yes">Yes</option>
    <option value="no">No</option>
  </Select>
);

/** The standing answers QwikApply reuses on every application. */
export function ProfileForm({
  onSaved,
  submitLabel = 'Save changes',
  sections = 'all',
}: {
  onSaved?: () => void;
  submitLabel?: string;
  /** 'basics' hides contact/links (used in onboarding where they were just prefilled and confirmed) */
  sections?: 'all' | 'answers';
}) {
  const qc = useQueryClient();
  const profile = useProfile();
  const form = useForm<ProfileFormValues>({ resolver: zodResolver(profileSchema) as never, defaultValues: profileToForm(undefined) });
  const { register, handleSubmit, reset, formState } = form;
  const { errors } = formState;

  useEffect(() => {
    if (profile.data) reset(profileToForm(profile.data));
  }, [profile.data, reset]);

  const save = useMutation({
    mutationFn: (v: ProfileFormValues) => api.profile.update(formToUpdate(v, profile.data)),
    onSuccess: (data) => {
      qc.setQueryData(keys.profile, data);
      toast.success('Saved. We’ll use these answers on every application.');
      onSaved?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (profile.isLoading) return <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>;
  if (profile.isError) return <ErrorState message={errorMessage(profile.error)} onRetry={() => profile.refetch()} />;

  const e = (k: keyof ProfileFormValues) => errors[k]?.message as string | undefined;

  return (
    <form onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-6" noValidate>
      {sections === 'all' && (
        <>
          <Section title="About you">
            <Field label="First name" htmlFor="firstName" error={e('firstName')}><Input id="firstName" autoComplete="given-name" {...register('firstName')} /></Field>
            <Field label="Last name" htmlFor="lastName" error={e('lastName')}><Input id="lastName" autoComplete="family-name" {...register('lastName')} /></Field>
            <Field label="Email" htmlFor="email" error={e('email')}><Input id="email" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} /></Field>
            <Field label="Phone" htmlFor="phone" error={e('phone')}><Input id="phone" type="tel" autoComplete="tel" {...register('phone')} /></Field>
            <Field label="City" htmlFor="city" error={e('city')}><Input id="city" autoComplete="address-level2" {...register('city')} /></Field>
            <Field label="Country" htmlFor="country" error={e('country')}><Input id="country" autoComplete="country-name" {...register('country')} /></Field>
            <Field label="Years of experience" htmlFor="yearsExperience" error={e('yearsExperience')}><Input id="yearsExperience" inputMode="numeric" aria-invalid={!!errors.yearsExperience} {...register('yearsExperience')} /></Field>
          </Section>
          <Section title="Links" description="Optional. Used when a form asks for them.">
            <Field label="LinkedIn" htmlFor="linkedinUrl" error={e('linkedinUrl')}><Input id="linkedinUrl" type="url" placeholder="https://" aria-invalid={!!errors.linkedinUrl} {...register('linkedinUrl')} /></Field>
            <Field label="GitHub" htmlFor="githubUrl" error={e('githubUrl')}><Input id="githubUrl" type="url" placeholder="https://" aria-invalid={!!errors.githubUrl} {...register('githubUrl')} /></Field>
            <Field label="Website or portfolio" htmlFor="portfolioUrl" error={e('portfolioUrl')} className="sm:col-span-2"><Input id="portfolioUrl" type="url" placeholder="https://" aria-invalid={!!errors.portfolioUrl} {...register('portfolioUrl')} /></Field>
          </Section>
        </>
      )}

      <Section title="Work eligibility" description="The questions almost every application asks.">
        <Field label="Country you can work in" htmlFor="authCountry" error={e('authCountry')} hint="2-letter code, like US or GB">
          <Input id="authCountry" maxLength={2} placeholder="US" aria-invalid={!!errors.authCountry} {...register('authCountry')} />
        </Field>
        <Field label="Your status there" htmlFor="authStatus">
          <Select id="authStatus" {...register('authStatus')}>
            <option value="">Choose one</option>
            <option value="citizen">Citizen</option>
            <option value="permanent_resident">Permanent resident</option>
            <option value="work_visa">Work visa</option>
            <option value="needs_sponsorship">Need sponsorship</option>
          </Select>
        </Field>
        <Field label="Will you need visa sponsorship?" htmlFor="requiresSponsorship"><YesNo id="requiresSponsorship" {...register('requiresSponsorship')} /></Field>
        <Field label="Willing to relocate?" htmlFor="willingToRelocate"><YesNo id="willingToRelocate" {...register('willingToRelocate')} /></Field>
        <Field label="Where do you want to work?" htmlFor="remotePreference">
          <Select id="remotePreference" {...register('remotePreference')}>
            <option value="">No preference</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">On-site</option>
            <option value="any">Any</option>
          </Select>
        </Field>
        <Field label="Notice period (days)" htmlFor="noticePeriodDays" error={e('noticePeriodDays')} hint="0 if you can start right away">
          <Input id="noticePeriodDays" inputMode="numeric" aria-invalid={!!errors.noticePeriodDays} {...register('noticePeriodDays')} />
        </Field>
        <Field label="Earliest start date" htmlFor="earliestStartDate"><Input id="earliestStartDate" type="date" {...register('earliestStartDate')} /></Field>
      </Section>

      <Section title="Pay">
        <Field label="Salary expectation" htmlFor="salaryExpectation" error={e('salaryExpectation')}><Input id="salaryExpectation" inputMode="numeric" aria-invalid={!!errors.salaryExpectation} {...register('salaryExpectation')} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Currency" htmlFor="salaryCurrency" error={e('salaryCurrency')}><Input id="salaryCurrency" maxLength={3} aria-invalid={!!errors.salaryCurrency} {...register('salaryCurrency')} /></Field>
          <Field label="Per" htmlFor="salaryPeriod">
            <Select id="salaryPeriod" {...register('salaryPeriod')}>
              <option value="year">Year</option>
              <option value="month">Month</option>
              <option value="hour">Hour</option>
            </Select>
          </Field>
        </div>
      </Section>

      <Section title="Consent">
        <label className="flex items-start gap-3 sm:col-span-2">
          <input type="checkbox" className="mt-1 size-5 accent-[var(--primary)]" {...register('acknowledgePrivacyNotices')} />
          <span className="text-sm">
            <span className="font-medium">Tick “I’ve read the privacy notice” for me.</span>
            <span className="block text-muted-foreground">Many forms require this box. We only tick it if you turn this on, and only for the notice on that form.</span>
          </span>
        </label>
        <label className="flex items-start gap-3 sm:col-span-2">
          <input type="checkbox" className="mt-1 size-5 accent-[var(--primary)]" {...register('eeoOptIn')} />
          <span className="text-sm">
            <span className="font-medium">Answer voluntary diversity questions.</span>
            <span className="block text-muted-foreground">Off by default. We choose “prefer not to say” unless you turn this on.</span>
          </span>
        </label>
      </Section>

      <Button type="submit" loading={save.isPending}>{submitLabel}</Button>
    </form>
  );
}
