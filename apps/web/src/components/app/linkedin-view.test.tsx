import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { api, optionalApi } from '@/lib/api';
import { LinkedInView, toLinkedInTab, type LinkedInTab } from './linkedin-view';

vi.mock('@/lib/api', async (orig) => {
  const real = await orig<typeof import('@/lib/api')>();
  return {
    ...real,
    optionalApi: { ...real.optionalApi, extension: { ...real.optionalApi.extension, devices: vi.fn(async (): Promise<unknown[]> => []) } },
    api: {
      ...real.api,
      jobs: { ...real.api.jobs, apply: vi.fn(async () => ({})) },
      jobSites: { ...real.api.jobSites, companyPosting: vi.fn(async () => ({ applicationId: 'a9' })) },
      jobLeads: { ...real.api.jobLeads, dismiss: vi.fn(async () => undefined) },
      linkedin: { discover: vi.fn(), readPost: vi.fn(), savePost: vi.fn() },
      linkedInConnections: { ...real.api.linkedInConnections, summary: vi.fn(async () => ({ people: 0 })), companies: vi.fn(async () => []) },
      preferences: { ...real.api.preferences, get: vi.fn(async () => ({ roles: ['SRE'], locations: ['Pune'] })) },
      outreach: { ...real.api.outreach, list: vi.fn(async (): Promise<unknown[]> => []), create: vi.fn(), update: vi.fn(async () => ({})) },
      applications: { ...real.api.applications, list: vi.fn() },
      easyApply: { ...real.api.easyApply, get: vi.fn(async () => ({ available: true, enabled: false, startedToday: 0, dailyLimit: 10 })), set: vi.fn(async () => ({ available: true, enabled: true, startedToday: 0, dailyLimit: 10 })) },
      autopilot: { ...real.api.autopilot, get: vi.fn(() => new Promise(() => undefined)) },
    },
  };
});

const lead = (id: string, title: string, o = {}) => ({ id, source: 'linkedin', title, company: 'Acme', location: '', url: `https://www.linkedin.com/jobs/view/${id}/`, emailedAt: new Date().toISOString(), visa: null, matchesRole: false, companyPosting: null, ...o });
const found = (o: object = {}, code = 'ok') =>
  vi.mocked(api.linkedin.discover).mockResolvedValue({ searchUrl: 'https://www.linkedin.com/jobs/search/?f_AL=true', setupUrl: '', jobs: [], withoutVisa: 0, easyApply: { code, reason: '', startedToday: 2, dailyLimit: 10 }, ...o } as never);
const app = (id: string, title: string, easyApplyStartedAt: string | null) => ({ id, status: 'applied', easyApplyStartedAt, job: { title, company: { name: 'Acme' } } });

function Page() {
  const [tab, setTab] = useState<LinkedInTab>('todo');
  return <LinkedInView tab={tab} onTab={setTab} />;
}
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page /></QueryClientProvider>);

it('opens the LinkedIn search with one button, and lists the jobs found with what is known about visas', async () => {
  found({ jobs: [lead('1', 'SRE', { matchesRole: true, visa: 'may_sponsor' }), lead('2', 'Tester')], withoutVisa: 1 });
  show();
  expect(await screen.findByRole('link', { name: /Discover and apply/ })).toHaveAttribute('href', 'https://www.linkedin.com/jobs/search/?f_AL=true');
  expect(screen.getByText(/2 of 10 forms used today/)).toBeInTheDocument();
  expect(screen.getByText('Matches your role')).toBeInTheDocument();
  expect(screen.getByText('Employer may sponsor a visa')).toBeInTheDocument();
  expect(screen.getByText(/1 job abroad is left out/)).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: /SRE in Pune/ })).toHaveAttribute('href', expect.stringContaining('f_TPR=r86400'));
  await userEvent.click(screen.getByRole('button', { name: 'Hide Tester' }));
  expect(screen.queryByText(/Tester/)).not.toBeInTheDocument();
});

it('puts jobs in the user’s role that it can apply to first, and applies on the company’s own site', async () => {
  found({ jobs: [lead('1', 'Tester'), lead('3', 'Product Manager', { companyPosting: { title: 'SRE', location: 'Pune', url: 'https://jobs.lever.co/acme/1' } }), lead('2', 'SRE', { matchesRole: true, companyPosting: { title: 'SRE', location: 'Pune', url: 'https://jobs.lever.co/acme/1' } })] });
  show();
  const hide = await screen.findAllByRole('button', { name: /^Hide / });
  expect(hide.map((b) => b.getAttribute('aria-label'))).toEqual(['Hide SRE', 'Hide Tester', 'Hide Product Manager']);
  await userEvent.click(screen.getByRole('button', { name: 'Apply for me: SRE' }));
  expect(api.jobSites.companyPosting).toHaveBeenCalledWith('2');
  expect(api.jobs.apply).toHaveBeenCalledWith('a9', false);
});

it('shows what applying needs, with a way to fix what is off', async () => {
  found({}, 'off');
  vi.mocked(optionalApi.extension.devices).mockResolvedValue([{ id: 'd', name: 'Chrome', linkedinState: 'signed_out', linkedinCheckedAt: '2026-12-25T00:00:00Z' }] as never);
  show();
  expect(await screen.findByText('Signed out')).toBeInTheDocument();
  expect(screen.getByText('Linked')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Fix Easy Apply' })).toHaveAttribute('href', '/linkedin?tab=easy-apply');
});

it('with Easy Apply off, the button leads to the warning, and back once it is accepted', async () => {
  found({}, 'off');
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Discover and apply' }));
  expect(await screen.findByText('LinkedIn does not allow this')).toBeInTheDocument();
  expect(api.easyApply.set).not.toHaveBeenCalled();
  found();
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: 'Turn on Easy Apply' }));
  expect(await screen.findByRole('link', { name: /Discover and apply/ })).toBeInTheDocument();
});

it('says how to get alerts when there are none', async () => {
  found();
  show();
  expect(await screen.findByText(/None in the last 7 days/)).toBeInTheDocument();
});

it('lists only Easy Apply forms, newest first', async () => {
  found();
  vi.mocked(api.applications.list).mockResolvedValue([app('1', 'Older', '2026-12-01T10:00:00Z'), app('2', 'Company site', null), app('3', 'Newer', '2026-12-02T10:00:00Z')] as never);
  show();
  await userEvent.click(screen.getByRole('tab', { name: 'Easy Apply' }));
  await screen.findByText('Newer');
  const rows = within(screen.getByRole('region', { name: 'Forms filled so far' })).getAllByRole('button');
  expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Newer'), expect.stringContaining('Older')]);
});

const draft = (id: string, applicationId: string, kind: string, job: object, status = 'draft') => ({
  id, applicationId, kind, status, text: `${kind} text`, maxLength: 1200, sentAt: null,
  job: { title: 'Engineer', url: 'https://example.com', company: 'Acme', matchScore: 70, matchReason: null, fromPost: false, hiringEmail: null, ...job },
});

it('lists people to message best fit first, one message at a time', async () => {
  found();
  vi.mocked(api.outreach.list).mockResolvedValue([
    draft('1', 'a1', 'connection', { title: 'Weaker' }), draft('2', 'a1', 'referral', { title: 'Weaker' }),
    draft('3', 'a2', 'connection', { title: 'Best', matchScore: 95 }), draft('4', 'a2', 'referral', { title: 'Best', matchScore: 95 }),
    draft('5', 'a3', 'connection', { title: 'Done' }, 'sent'),
  ] as never);
  show();
  const people = within(await screen.findByRole('region', { name: 'People to message' }));
  const jobs = await people.findAllByRole('button', { expanded: undefined, name: /match/ });
  expect(jobs.map((b) => b.textContent)).toEqual([expect.stringContaining('Best'), expect.stringContaining('Weaker')]);
  expect(jobs[0]).toHaveAttribute('aria-expanded', 'true');
  expect(people.getByRole('textbox')).toHaveValue('connection text');
  await userEvent.selectOptions(people.getByLabelText('What to send'), 'referral');
  expect(people.getByRole('textbox')).toHaveValue('referral text');
  await userEvent.selectOptions(people.getByLabelText('What to send'), 'fit');
  await userEvent.click(people.getByRole('button', { name: 'Write this message' }));
  expect(api.outreach.create).toHaveBeenCalledWith('a2', 'fit');
  await userEvent.click(people.getByRole('button', { name: 'Don’t write about this job' }));
  expect(vi.mocked(api.outreach.update).mock.calls.map((c) => c[0])).toEqual(['3', '4']);
  expect(people.getByRole('link', { name: 'Add your LinkedIn connections' })).toBeInTheDocument();
});

it('lists a role the company posted twice once, and drops both', async () => {
  found();
  vi.mocked(api.outreach.update).mockClear();
  vi.mocked(api.outreach.list).mockResolvedValue([draft('1', 'a1', 'connection', {}), draft('2', 'a2', 'connection', {})] as never);
  show();
  const people = within(await screen.findByRole('region', { name: 'People to message' }));
  await userEvent.click(await people.findByRole('button', { name: 'Don’t write about this job' }));
  expect(vi.mocked(api.outreach.update).mock.calls.map((c) => c[0])).toEqual(['1', '2']);
});

it('reads a pasted post, lets the user correct it, then saves it', async () => {
  found();
  vi.mocked(api.linkedin.readPost).mockResolvedValue({ title: 'SRE', company: null, addresses: [] });
  vi.mocked(api.linkedin.savePost).mockResolvedValue({ applicationId: 'a1', created: true, score: 80, reason: 'Matches 3 skills.', addresses: [] });
  show();
  await userEvent.type(await screen.findByLabelText('Text of the post'), 'We are hiring an SRE, message me');
  await userEvent.click(screen.getByRole('button', { name: 'Read the post' }));
  expect(await screen.findByLabelText('Role')).toHaveValue('SRE');
  const save = screen.getByRole('button', { name: 'Save and write messages' });
  expect(save).toBeDisabled();
  await userEvent.type(screen.getByLabelText('Company'), 'Acme');
  await userEvent.type(screen.getByLabelText('Link to the post'), 'https://www.linkedin.com/posts/x');
  await userEvent.click(save);
  expect(api.linkedin.savePost).toHaveBeenCalledWith({ text: 'We are hiring an SRE, message me', url: 'https://www.linkedin.com/posts/x', title: 'SRE', company: 'Acme' });
  expect(await screen.findByText(/Your messages are under/)).toBeInTheDocument();
});

it('opens the to-do list for an unknown or old tab', () => {
  expect(toLinkedInTab('nope')).toBe('todo');
  expect(toLinkedInTab('messages')).toBe('todo');
});
