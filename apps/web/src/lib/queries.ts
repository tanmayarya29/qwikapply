'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, ApiError } from './api';

export const keys = {
  me: ['me'] as const,
  autopilot: ['autopilot'] as const,
  easyApply: ['easy-apply'] as const,
  reach: ['linkedin-reach'] as const,
  siteAccounts: ['site-accounts'] as const,
  aiStatus: ['ai-status'] as const,
  ownAi: ['own-ai'] as const,
  profile: ['profile'] as const,
  resumes: ['resumes'] as const,
  follows: ['follows'] as const,
  jobs: ['jobs'] as const,
  gov: ['gov'] as const,
  govJobs: ['gov', 'jobs'] as const,
  govDocuments: ['gov', 'documents'] as const,
  govDetails: ['gov', 'details'] as const,
  govPersonal: ['gov', 'personal'] as const,
  jobLeads: ['job-leads'] as const,
  jobSites: ['job-sites'] as const,
  siteApply: ['site-apply'] as const,
  linkedinDiscover: ['linkedin-discover'] as const,
  outreach: ['outreach'] as const,
  linkedInConnections: ['linkedin-connections'] as const,
  recruiterEmails: ['recruiter-emails'] as const,
  recruiterEmailSettings: ['recruiter-email-settings'] as const,
  applications: ['applications'] as const,
  stats: ['stats'] as const,
  inbox: ['inbox'] as const,
  inboxCounts: ['inbox', 'counts'] as const,
  inboxQuestions: ['inbox', 'questions'] as const,
  personalAnswers: ['personal-answers'] as const,
  team: ['team'] as const,
  notifications: ['notifications'] as const,
  unread: ['notifications', 'unread'] as const,
  notifSettings: ['notification-settings'] as const,
  gmail: ['gmail'] as const,
  qa: ['qa'] as const,
  preferences: ['preferences'] as const,
  telegram: ['telegram'] as const,
  feedTop: ['jobs', 'top'] as const,
};

export const errorMessage = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

/** The job breaks one of the user's own rules. The message says which, and they may apply anyway. */
export const breaksRule = (e: unknown) => e instanceof ApiError && e.code === 'apply_rule';

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: api.me, staleTime: 60_000 });
export const useAutopilot = () => useQuery({ queryKey: keys.autopilot, queryFn: api.autopilot.get });
export const useProfile = () => useQuery({ queryKey: keys.profile, queryFn: api.profile.get });
export const useResumes = () => useQuery({ queryKey: keys.resumes, queryFn: api.resumes.list });
export const useFollows = () => useQuery({ queryKey: keys.follows, queryFn: api.discovery.follows });
export const useStats = () => useQuery({ queryKey: keys.stats, queryFn: api.applications.stats });
export const useInboxCounts = () => useQuery({ queryKey: keys.inboxCounts, queryFn: api.inbox.counts, staleTime: 10_000 });

/** People the user knows at each job's company, by the company's name as the job gives it. */
export function useKnownPeople() {
  const q = useQuery({ queryKey: [...keys.linkedInConnections, 'companies'], queryFn: api.linkedInConnections.companies, staleTime: 5 * 60_000 });
  return new Map((q.data ?? []).map((c) => [c.company, c]));
}

/** Toggle the autopilot on/off (pause/resume) with a toast. */
export function useAutopilotToggle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => (on ? api.autopilot.resume() : api.autopilot.pause()),
    onSuccess: (data) => {
      qc.setQueryData(keys.autopilot, data);
      toast.success(data.paused ? 'Autopilot paused. Nothing will be sent.' : 'Autopilot is on.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}
