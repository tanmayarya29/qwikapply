'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { api, parseResume, type Resume } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';

/** Reads the uploaded file again and fills the profile fields that are still empty. */
export function useReadAgain(onDone?: (r: Resume) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const resume = await api.resumes.reread(id);
      return { resume, profile: await api.profile.prefill() };
    },
    onSuccess: ({ resume, profile }) => {
      qc.setQueryData(keys.profile, profile);
      qc.invalidateQueries({ queryKey: keys.resumes });
      toast.success('Read again. We filled in what was empty and left your own changes alone.');
      onDone?.(resume);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

const FIELDS = [
  ['name', 'your name'], ['email', 'email'], ['phone', 'phone number'], ['location', 'where you live'], ['linkedin', 'LinkedIn'],
] as const;

/** What we could not find, so a gap reads as a gap and not as a fault in the form. */
export function missingFrom(resume: Resume): string[] {
  const { personalInfo, experience } = parseResume(resume);
  const missing: string[] = FIELDS.filter(([k]) => !personalInfo[k]).map(([, label]) => label);
  if (!experience?.length) missing.push('your jobs');
  return missing;
}

export function ResumeReading({ resume, onRead }: { resume: Resume; onRead: (r: Resume) => void }) {
  const again = useReadAgain(onRead);
  const missing = missingFrom(resume);
  const basic = parseResume(resume).parseStatus === 'rules';
  if (!basic && !missing.length) return null;
  return (
    <div className="space-y-3 rounded-lg border border-border p-3 text-sm" role="status">
      {basic && <p>We read this resume without AI, so check each field with extra care.</p>}
      {missing.length > 0 && <p>We couldn’t find {new Intl.ListFormat('en').format(missing)}. Please add what applies.</p>}
      <Button variant="outline" size="sm" onClick={() => again.mutate(resume.id)} loading={again.isPending}>
        <RefreshCw className="size-4" aria-hidden />{again.isPending ? 'Reading…' : 'Read again'}
      </Button>
    </div>
  );
}
