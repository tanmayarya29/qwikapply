import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { InsightsView } from './insights-view';
import type { Insights } from '@/lib/api';

const fixture: Insights = {
  funnel: { matched: 40, applied: 25, interviewing: 4, offer: 1, rejected: 6, needsYou: 2 },
  responseRate: 0.44,
  medianDaysToResponse: 6,
  byResume: [{ resumeId: 'r1', name: 'Backend CV', applied: 15, responses: 8, rate: 0.53 }],
  byPlatform: [{ platform: 'greenhouse', applied: 20, responses: 9, rate: 0.45 }],
  weekly: [
    { weekStart: '2026-10-26', applied: 5, responses: 1 },
    { weekStart: '2026-11-02', applied: 9, responses: 3 },
  ],
  topCompanies: [{ company: 'Acme', applied: 3, responses: 2 }],
};

describe('InsightsView', () => {
  it('renders numbers from the data', () => {
    render(<InsightsView data={fixture} />);
    expect(screen.getByText('44%')).toBeInTheDocument();
    expect(screen.getByText('Median days to a response').parentElement).toHaveTextContent('6');
    expect(screen.getByRole('img', { name: 'Applied: 25' })).toBeInTheDocument();
    const resume = screen.getByRole('table', { name: 'Results by resume' });
    expect(within(resume).getByText('Backend CV')).toBeInTheDocument();
    expect(within(resume).getByText('53%')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Results by platform' })).toHaveTextContent('greenhouse');
    expect(screen.getByRole('table', { name: 'Top companies' })).toHaveTextContent('Acme');
    expect(screen.getByRole('img', { name: /Weekly applications/ })).toBeInTheDocument();
  });

  it('shows an empty state with no applications', () => {
    const empty: Insights = {
      funnel: { matched: 0, applied: 0, interviewing: 0, offer: 0, rejected: 0, needsYou: 0 },
      responseRate: 0, medianDaysToResponse: null, byResume: [], byPlatform: [], weekly: [], topCompanies: [],
    };
    render(<InsightsView data={empty} />);
    expect(screen.getByText('No applications yet')).toBeInTheDocument();
  });
});
