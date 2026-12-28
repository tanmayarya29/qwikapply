import { describe, expect, it } from 'vitest';
import { analyzeDomSnapshot } from './page-analyzer.agent';

describe('analyzeDomSnapshot', () => {
  it('detects captcha and warning blockers and always asks the user', () => {
    expect(analyzeDomSnapshot({ url: 'https://www.linkedin.com/jobs/view/1', hasCaptchaFrame: true })).toMatchObject({
      platform: 'linkedin',
      pageType: 'blocker',
      blocker: 'captcha',
      recommendedAction: 'ask_user',
    });
    expect(analyzeDomSnapshot({ url: 'https://www.naukri.com/job-1', alerts: ['Too many requests detected'] })).toMatchObject({
      platform: 'naukri',
      pageType: 'blocker',
      blocker: 'warning',
      recommendedAction: 'ask_user',
    });
  });

  it('detects login and signup screens', () => {
    expect(analyzeDomSnapshot({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/jobs', headings: ['Sign In'], hasPasswordInput: true, fields: [{ label: 'Email', fieldType: 'email', required: true }, { label: 'Password', fieldType: 'password', required: true }] })).toMatchObject({
      platform: 'workday',
      pageType: 'login',
      blocker: 'login_wall',
      recommendedAction: 'login',
    });
    expect(analyzeDomSnapshot({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/jobs', headings: ['Create Account'], hasPasswordInput: true, fields: [{ label: 'Email', fieldType: 'email', required: true }, { label: 'Password', fieldType: 'password', required: true }, { label: 'Verify Password', fieldType: 'password', required: true }] })).toMatchObject({
      pageType: 'signup',
      recommendedAction: 'signup',
    });
  });

  it('detects confirmation notices and suggests closing the modal or advancing', () => {
    expect(analyzeDomSnapshot({ url: 'https://www.linkedin.com/jobs/view/1', headings: ['Your application was sent'], buttons: ['Done'] })).toMatchObject({
      pageType: 'confirmation',
      recommendedAction: 'close_modal',
      actionText: 'Done',
    });
  });

  it('detects fillable forms, next steps, and review/submit ready states', () => {
    expect(analyzeDomSnapshot({ url: 'https://jobs.lever.co/acme/1', fields: [{ label: 'Name', fieldType: 'text', required: true, hasValue: false }], buttons: ['Submit application'] })).toMatchObject({
      platform: 'lever',
      pageType: 'form',
      recommendedAction: 'fill_form',
    });
    expect(analyzeDomSnapshot({ url: 'https://jobs.ashbyhq.com/acme/1', fields: [{ label: 'Name', fieldType: 'text', required: true, hasValue: true }], buttons: ['Submit application'] })).toMatchObject({
      platform: 'ashby',
      pageType: 'review',
      recommendedAction: 'submit_ready',
      actionText: 'Submit application',
    });
    expect(analyzeDomSnapshot({ url: 'https://www.linkedin.com/jobs/view/1', fields: [{ label: 'City', fieldType: 'text', required: true, hasValue: true }], buttons: ['Next'] })).toMatchObject({
      pageType: 'form',
      recommendedAction: 'click_next',
      actionText: 'Next',
    });
  });

  it('handles popup dialogs, apply buttons, job lists, and unknown pages', () => {
    expect(analyzeDomSnapshot({ url: 'https://www.instahyre.com/candidate/opportunities/', hasModal: true, buttons: ['Close'] })).toMatchObject({
      platform: 'instahyre',
      recommendedAction: 'close_modal',
      actionText: 'Close',
    });
    expect(analyzeDomSnapshot({ url: 'https://www.linkedin.com/jobs/view/1', buttons: ['Easy Apply', 'Save'] })).toMatchObject({
      pageType: 'job_detail',
      recommendedAction: 'click_apply',
      actionText: 'Easy Apply',
    });
    expect(analyzeDomSnapshot({ url: 'https://www.linkedin.com/jobs/search/', jobCardCount: 12 })).toMatchObject({
      pageType: 'job_list',
      recommendedAction: 'advance_next',
    });
    expect(analyzeDomSnapshot({ url: 'https://example.com/' })).toMatchObject({
      platform: 'custom',
      pageType: 'unknown',
      recommendedAction: 'wait',
    });
  });

  it('enforces domain boundaries, checks title for blockers, and keeps remember-me login as login', () => {
    expect(analyzeDomSnapshot({ url: 'https://evil-linkedin.com/jobs' }).platform).toBe('custom');
    expect(analyzeDomSnapshot({ url: 'https://www.linkedin.com/jobs/view/1', title: 'Security Verification' })).toMatchObject({
      pageType: 'blocker',
      blocker: 'captcha',
      recommendedAction: 'ask_user',
    });
    expect(analyzeDomSnapshot({
      url: 'https://acme.wd5.myworkdayjobs.com/login',
      headings: ['Sign In'],
      hasPasswordInput: true,
      fields: [
        { label: 'Email', fieldType: 'email', required: true },
        { label: 'Password', fieldType: 'password', required: true },
        { label: 'Remember me', fieldType: 'checkbox', required: false },
      ],
    })).toMatchObject({
      pageType: 'login',
      recommendedAction: 'login',
    });
  });
});
