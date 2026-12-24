import { describe, expect, it } from 'vitest';
import { originsFor, taskFor } from './auto-fill';

const task = (url: string) => ({ applicationId: url, jobTitle: 'Engineer', company: 'Acme', platform: 'greenhouse', url });

describe('taskFor', () => {
  const tasks = [task('https://boards.greenhouse.io/acme/jobs/12'), task('https://acme.example/careers?gh_jid=77'), task('https://jobs.lever.co/acme/abc')];
  it('finds the waiting job, on its page or its form', () => {
    expect(taskFor(tasks, 'https://boards.greenhouse.io/acme/jobs/12?utm=x#app')?.url).toContain('/jobs/12');
    expect(taskFor(tasks, 'https://jobs.lever.co/acme/abc/apply')?.url).toContain('lever');
  });
  it('tells jobs on one address apart by their id', () => {
    expect(taskFor(tasks, 'https://acme.example/careers?gh_jid=77')).toBeTruthy();
    expect(taskFor(tasks, 'https://acme.example/careers?gh_jid=78')).toBeNull();
    expect(taskFor(tasks, 'https://acme.example/careers')).toBeNull();
  });
  it('never starts on another site, another job, plain http or LinkedIn', () => {
    expect(taskFor(tasks, 'https://boards.greenhouse.io.evil.example/acme/jobs/12')).toBeNull();
    expect(taskFor(tasks, 'https://boards.greenhouse.io/acme/jobs/123')).toBeNull();
    expect(taskFor(tasks, 'http://boards.greenhouse.io/acme/jobs/12')).toBeNull();
    expect(taskFor([task('https://www.linkedin.com/jobs/view/1')], 'https://www.linkedin.com/jobs/view/1')).toBeNull();
  });
});

describe('originsFor', () => {
  it('asks for the form sites and the waiting jobs, never LinkedIn', () => {
    const o = originsFor([task('https://acme.example/careers?gh_jid=77'), task('https://www.linkedin.com/jobs/view/1')]);
    expect(o).toContain('https://acme.example/*');
    expect(o).toContain('https://jobs.lever.co/*');
    expect(o.join()).not.toContain('linkedin');
  });
});
