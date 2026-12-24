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
  it('falls back when there is no description', () => {
    render(<JobDetails job={{ ...job, description: '', requirements: [] }} />);
    expect(screen.getByText(/No description was saved/)).toBeInTheDocument();
  });
});
