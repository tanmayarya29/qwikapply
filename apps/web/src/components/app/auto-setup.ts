import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type SetupResult } from '@/lib/api';
import { useResumes } from '@/lib/queries';

const NAMES: Record<SetupResult['filled'][number], string> = {
  details: 'contact details', roles: 'roles', locations: 'locations', experience: 'years of experience', timezone: 'time zone',
};

/** "roles, locations and time zone" */
export function setupSummary(filled: SetupResult['filled']): string {
  const names = filled.map((f) => NAMES[f]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
}

/** Once a resume is there, fills blank settings from it and says what was filled. The server does it once per account. */
export function useAutoSetup() {
  const qc = useQueryClient();
  const router = useRouter();
  const hasResume = !!useResumes().data?.some((r) => r.type === 'master');
  const { data } = useQuery({ queryKey: ['auto-setup'], queryFn: api.profile.setup, enabled: hasResume, staleTime: Infinity, retry: false });
  useEffect(() => {
    if (!data?.filled.length) return;
    qc.setQueryData<SetupResult>(['auto-setup'], { filled: [] });
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auto-setup' });
    toast.success(`We filled in your ${setupSummary(data.filled)}.`, {
      description: 'Taken from your resume and this browser. Change anything that’s off.',
      duration: 15_000,
      action: { label: 'Check', onClick: () => router.push('/settings') },
    });
  }, [data, qc, router]);
}
