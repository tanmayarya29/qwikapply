import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InboxQuestionForm } from './inbox-question-form';
import type { InboxQuestion } from '@/lib/api';

const questions: InboxQuestion[] = [
  { key: 'relocate', label: 'Are you open to relocating?', fieldType: 'radio', options: ['Yes', 'No'], required: true },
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
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ relocate: 'No', country: 'India' }));
  });

  it('shows the text and links the company put next to a question', () => {
    render(<InboxQuestionForm questions={[{ key: 'k', label: 'Which team?', fieldType: 'text', required: true, description: 'We have three teams.', links: [{ text: 'Our teams', url: 'https://example.com/teams' }] }]} onSubmit={() => {}} />);
    expect(screen.getByText('We have three teams.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Our teams/ })).toHaveAttribute('target', '_blank');
  });
});
