import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { SubmittedAnswers } from './application-answers';
import { JobDetails } from './job-detail';

describe('SubmittedAnswers', () => {
  it('renders each question and answer in a definition list', () => {
    const { container } = render(<SubmittedAnswers rows={[{ label: 'Phone', value: '555-0100' }, { label: 'Why us?', value: 'Great fit' }]} />);
    const dl = container.querySelector('dl')!;
    expect(within(dl).getAllByRole('term').map((t) => t.textContent)).toEqual(['Phone', 'Why us?']);
    expect(within(dl).getAllByRole('definition').map((d) => d.textContent)).toEqual(['555-0100', 'Great fit']);
  });

  it('marks what was agreed for the user and shows the terms', () => {
    render(<SubmittedAnswers rows={[{ label: 'Terms', value: 'Ticked', by: 'agreed', text: 'Be kind.' }]} />);
    expect(screen.getByText('Agreed for you')).toBeInTheDocument();
    expect(screen.getByText('Be kind.')).toBeInTheDocument();
  });

  it('says so when nothing was recorded', () => {
    render(<SubmittedAnswers rows={[]} />);
    expect(screen.getByText(/didn’t keep a copy/)).toBeInTheDocument();
  });
});

describe('JobDetails', () => {
  const job = {
    url: 'https://x.test/job', location: 'Remote', platform: 'greenhouse', postedAt: null, salary: '$100k', jobType: 'Full-time',
    requirements: ['3 years Go'], description: 'We build things.\n\n- Ship\n- Learn\n<script>alert(1)</script>',
  };
  it('shows facts, requirements and bullets as text, never as HTML', () => {
    const { container } = render(<JobDetails job={job} />);
    expect(screen.getByText('$100k')).toBeInTheDocument();
    expect(screen.getByText('Full-time')).toBeInTheDocument();
    expect(screen.getByText('Greenhouse')).toBeInTheDocument();
    expect(screen.getByText('3 years Go')).toBeInTheDocument();
    const region = screen.getByRole('region', { name: 'Job description' });
    expect(within(region).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Ship', 'Learn']);
    expect(container.querySelector('script')).toBeNull();
  });
  it('keeps what the post says apart from what a list suggests', () => {
    const likely = { status: 'likely' as const, quote: null, employer: 'Monzo Bank Ltd', source: 'the UK register of licensed sponsors', sourceUrl: 'https://www.gov.uk/x' };
    const { rerender } = render(<JobDetails job={{ ...job, visa: likely, remote: { openToYou: false, places: ['United Kingdom'] } }} />);
    expect(screen.getByText('Employer may sponsor a visa')).toBeInTheDocument();
    expect(screen.getByText('Remote, only from United Kingdom')).toBeInTheDocument();
    expect(screen.getByText(/doesn’t mean this job comes with a visa/)).toBeInTheDocument();
    rerender(<JobDetails job={{ ...job, visa: { status: 'offered', quote: 'We can sponsor visas.', employer: null, source: null, sourceUrl: null } }} />);
    expect(screen.getByText('Post offers a visa')).toBeInTheDocument();
    expect(screen.getByText('We can sponsor visas.')).toBeInTheDocument();
    expect(screen.queryByText(/doesn’t mean/)).toBeNull();
  });
  it('falls back when there is no description', () => {
    render(<JobDetails job={{ ...job, description: '', requirements: [] }} />);
    expect(screen.getByText(/No description was saved/)).toBeInTheDocument();
  });
});
