import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InboxQuestionForm, onlySignatures } from './inbox-question-form';
import type { InboxQuestion } from '@/lib/api';

const questions: InboxQuestion[] = [
  { key: 'sponsor', label: 'Do you need visa sponsorship?', fieldType: 'radio', options: ['Yes', 'No'], required: true },
  { key: 'country', label: 'Country of residence', fieldType: 'select', options: ['US', 'UK', 'India', 'Canada', 'Germany'], required: true },
  { key: 'why', label: 'Why us?', fieldType: 'text', required: false },
];

describe('InboxQuestionForm', () => {
  it('renders a control for each question type', () => {
    render(<InboxQuestionForm questions={questions} onSubmit={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Yes' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Country of residence/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Why us/ })).toBeInTheDocument();
  });

  it('blocks submit until required questions are answered', async () => {
    const onSubmit = vi.fn();
    render(<InboxQuestionForm questions={questions} onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save answers' }));
    expect(await screen.findAllByRole('alert')).toHaveLength(2);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits answers keyed by the question key, omitting blanks', async () => {
    const onSubmit = vi.fn();
    render(<InboxQuestionForm questions={questions} onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('radio', { name: 'No' }));
    await userEvent.selectOptions(screen.getByRole('combobox'), 'India');
    await userEvent.click(screen.getByRole('button', { name: 'Save answers' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ sponsor: 'No', country: 'India' }));
  });

  describe('signature questions', () => {
    const sig: InboxQuestion[] = [
      { key: 'nda', label: 'Please Review the NDA and indicate your agreement by typing your full name below', fieldType: 'text', required: true, signature: true, description: 'You agree to keep things confidential.', links: [{ text: 'Full NDA', url: 'https://example.com/nda' }] },
    ];
    it('shows the notice, NDA text, links and a job-page link, and pre-fills the name', () => {
      render(<InboxQuestionForm questions={sig} onSubmit={() => {}} jobUrl="https://example.com/job" defaultName="Jane Example" />);
      expect(screen.getByText(/never reuse your signature/)).toBeInTheDocument();
      expect(screen.getByText('You agree to keep things confidential.')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Full NDA/ })).toHaveAttribute('target', '_blank');
      expect(screen.getByRole('link', { name: /Read the agreement on the job page/ })).toHaveAttribute('href', 'https://example.com/job');
      expect(screen.getByRole('textbox')).toHaveValue('Jane Example');
    });
    it('requires the agree checkbox before saving', async () => {
      const onSubmit = vi.fn();
      render(<InboxQuestionForm questions={sig} onSubmit={onSubmit} defaultName="Jane Example" />);
      await userEvent.click(screen.getByRole('button', { name: 'Save answers' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/confirm/);
      expect(onSubmit).not.toHaveBeenCalled();
      await userEvent.click(screen.getByRole('checkbox', { name: /read the agreement and I agree/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Save answers' }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ nda: 'Jane Example' }));
    });
    it('onlySignatures is true only for items made solely of signature questions', () => {
      expect(onlySignatures(sig)).toBe(true);
      expect(onlySignatures([...sig, questions[0]])).toBe(false);
    });
  });
});
