import { describe, expect, it } from 'vitest';
import { requiresUserSession } from './page-checks';

describe('requiresUserSession', () => {
  it('routes login-walled and bot-protected platforms to the extension', () => {
    expect(requiresUserSession('linkedin', null)).toBe(true);
    expect(requiresUserSession('SmartRecruiters', null)).toBe(true);
    expect(requiresUserSession(null, 'https://jobs.smartrecruiters.com/ExampleCorp/123-engineer')).toBe(true);
    expect(requiresUserSession(null, 'https://example.wd5.myworkdayjobs.com/en-US/careers/job/1')).toBe(true);
  });

  it('keeps public ATS forms on the server', () => {
    expect(requiresUserSession('greenhouse', 'https://job-boards.greenhouse.io/example/jobs/1')).toBe(false);
    expect(requiresUserSession('workable', 'https://apply.workable.com/example/j/ABC123/')).toBe(false);
    expect(requiresUserSession(null, 'https://notsmartrecruiters.com.evil.example/x')).toBe(false);
    expect(requiresUserSession(null, 'not a url')).toBe(false);
  });
});
