import { describe, expect, it } from 'vitest';
import { SupervisorAgent, TaskType } from '../core/supervisor';
import { classifyApplicationEmail } from './status-checker.agent';

describe('StatusCheckerAgent.classifyApplicationEmail', () => {
  it('classifies standard application lifecycle emails deterministically', () => {
    expect(classifyApplicationEmail('Your verification code is 123456')).toMatchObject({ outcome: 'security_code', suggestedAppStatus: null });
    expect(classifyApplicationEmail('Offer of employment — Senior Engineer')).toMatchObject({ outcome: 'offer', suggestedAppStatus: 'offered' });
    expect(classifyApplicationEmail('Update on your application', 'Unfortunately we will not be moving forward.')).toMatchObject({ outcome: 'rejection', suggestedAppStatus: 'rejected' });
    expect(classifyApplicationEmail('Next steps: CodeSignal coding assessment')).toMatchObject({ outcome: 'assessment', suggestedAppStatus: 'interviewing' });
    expect(classifyApplicationEmail('Invitation to schedule a call with our hiring manager')).toMatchObject({ outcome: 'interview', suggestedAppStatus: 'interviewing' });
    expect(classifyApplicationEmail('Thank you for applying to Acme')).toMatchObject({ outcome: 'confirmation', suggestedAppStatus: 'submitted' });
    expect(classifyApplicationEmail('Thank you for applying', 'Our hiring manager will review your profile.')).toMatchObject({ outcome: 'confirmation', suggestedAppStatus: 'submitted' });
    expect(classifyApplicationEmail('Update on your application', 'Unfortunately this role requires travel.')).toMatchObject({ outcome: 'other', suggestedAppStatus: null });
    expect(classifyApplicationEmail('Weekly newsletter')).toMatchObject({ outcome: 'other', suggestedAppStatus: null });
  });
});

describe('SupervisorAgent fallback routing', () => {
  it('routes gov and page analysis tasks cleanly without phantom scraper', async () => {
    const sup = new SupervisorAgent({ generateJSON: async () => { throw new Error('offline'); } } as any);
    expect(await sup.route('Prepare official government portal form')).toMatchObject({ taskType: TaskType.GOV_APPLY, agentToInvoke: 'gov_apply', requiresHITL: true });
    expect(await sup.route('Analyze page snapshot for modal')).toMatchObject({ taskType: TaskType.ANALYZE_PAGE, agentToInvoke: 'page_analyzer' });
    expect(await sup.route('Tailor resume for governance role')).toMatchObject({ taskType: TaskType.TAILOR_RESUME, agentToInvoke: 'resume_tailor' });
    expect(await sup.route('Check application status update')).toMatchObject({ taskType: TaskType.CHECK_STATUS, agentToInvoke: 'status_checker' });
  });
});
