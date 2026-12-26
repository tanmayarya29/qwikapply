import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api, type InboxQuestionGroup } from '@/lib/api';
import { WaitingQuestions } from './waiting-questions';

const group = (id: string, question: Partial<InboxQuestionGroup['question']>): InboxQuestionGroup =>
  ({ id, question: { key: id, label: id, fieldType: 'text', required: true, ...question }, jobs: [{ applicationId: `a-${id}`, title: 'Engineer', company: 'Acme' }] }) as InboxQuestionGroup;

const answer = vi.fn();
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function show(...groups: InboxQuestionGroup[]) {
  vi.spyOn(api.inbox, 'questions').mockResolvedValue(groups);
  vi.spyOn(api.inbox, 'answerQuestions').mockImplementation(answer);
  const view = render(<QueryClientProvider client={new QueryClient()}><WaitingQuestions /></QueryClientProvider>);
  await tick(10);
  return view;
}

describe('WaitingQuestions', () => {
  beforeEach(() => { vi.useFakeTimers(); answer.mockReset().mockResolvedValue({ saved: 1, resolvedApplicationIds: [] }); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('saves a choice by itself, after a moment in which it can change', async () => {
    await show(group('oncall', { fieldType: 'radio', options: ['Yes', 'No'] }));
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    await tick(5000);
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    await tick(5000);
    expect(answer).not.toHaveBeenCalled();
    await tick(3100);
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer.mock.calls[0][0]).toEqual({ oncall: 'No' });
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('says before the choice what turning down an employer’s terms does', async () => {
    const terms = (id: string, refusable: boolean) => group(id, { fieldType: 'radio', options: ['I agree', 'I don’t agree'], personal: true, terms: { id, company: 'Acme', refusable } });
    await show(terms('nda', false), terms('recording', true));
    expect(screen.getAllByText(/counts only for Acme and this exact text/)).toHaveLength(2);
    expect(screen.getAllByText(/the application is not sent/)).toHaveLength(1);
  });

  it('takes a choice back with Undo', async () => {
    await show(group('oncall', { fieldType: 'radio', options: ['Yes', 'No'] }));
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await tick(20000);
    expect(answer).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  });

  it('takes several choices up to the form’s limit', async () => {
    await show(group('langs', { fieldType: 'select', multiple: true, max: 2, options: ['Go', 'Java', 'Ruby'] }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Ruby' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Go' }));
    expect(screen.getByRole('checkbox', { name: 'Java' })).toBeDisabled();
    await tick(8100);
    expect(answer.mock.calls[0][0]).toEqual({ langs: 'Go\nRuby' });
  });

  it('uses a draft only once it is approved', async () => {
    await show(group('why', { fieldType: 'textarea', draft: 'I built a build tool in Go.' }));
    const box = screen.getByRole('textbox');
    expect(box).toHaveValue('I built a build tool in Go.');
    fireEvent.focus(box);
    fireEvent.blur(box);
    await tick(20000);
    expect(answer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve and save' }));
    await tick(10);
    expect(answer.mock.calls[0][0]).toEqual({ why: 'I built a build tool in Go.' });
  });

  it('keeps an answer that was about to be saved when the page is left', async () => {
    const view = await show(group('oncall', { fieldType: 'radio', options: ['Yes', 'No'] }));
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    view.unmount();
    await tick(10);
    expect(answer.mock.calls[0][0]).toEqual({ oncall: 'Yes' });
  });
});
