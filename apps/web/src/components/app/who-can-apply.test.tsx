import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { LeadVisaBadge, WhoCanApply, WhoCanApplyBadges } from './who-can-apply';

const visa = (status: string) => ({ status, quote: null, employer: null, source: null, sourceUrl: null }) as never;

it('labels every job abroad, also when nobody says anything about a visa', () => {
  render(<><WhoCanApplyBadges job={{ visa: visa('unknown') }} /><WhoCanApplyBadges job={{ visa: visa('no_country') }} /></>);
  expect(screen.getByText('Visa sponsorship not stated')).toBeInTheDocument();
  expect(screen.getByText('Country not stated')).toBeInTheDocument();
});

it('says that a job is in the user’s own country', () => {
  const { container } = render(<WhoCanApplyBadges job={{ homeCountry: 'India', visa: null, remote: null }} />);
  expect(container).toHaveTextContent('In India');
});

it('explains an unknown visa in the details', () => {
  render(<WhoCanApply job={{ visa: visa('unknown') }} heading="h2" />);
  expect(screen.getByText(/Ask them before you apply/)).toBeInTheDocument();
});

it('labels jobs from alert emails, and stays silent at home', () => {
  const { container, rerender } = render(<LeadVisaBadge visa="unknown" />);
  expect(container).toHaveTextContent('Abroad, no visa sponsor known');
  rerender(<LeadVisaBadge visa={null} />);
  expect(container).toHaveTextContent('Country not stated');
  rerender(<LeadVisaBadge visa="not_needed" />);
  expect(container).toBeEmptyDOMElement();
});
