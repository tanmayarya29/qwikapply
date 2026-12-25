import { describe, it, expect, beforeEach } from 'vitest';
import { readJobDescription } from './job-text';

const long = (s: string) => `${s} ${'Lorem ipsum dolor sit amet. '.repeat(6)}`;
beforeEach(() => { document.body.innerHTML = ''; });

describe('readJobDescription', () => {
  it('reads the largest description block, not the surrounding page', () => {
    document.body.innerHTML = `<header>Nav 9 years in business</header><main>
      <aside class="similar-jobs">Other job: 8+ years of experience</aside>
      <div class="job-description"><p>${long('Needs 2 years of experience.')}</p></div></main>`;
    const t = readJobDescription(document);
    expect(t).toContain('Needs 2 years of experience.');
    expect(t).not.toContain('Other job');
  });
  it('leaves out an open dialog (the apply modal)', () => {
    document.body.innerHTML = `<article>${long('About the role: 1 year of experience.')}<div role="dialog">Resume upload 99 years</div></article>`;
    const t = readJobDescription(document);
    expect(t).toContain('About the role');
    expect(t).not.toContain('99 years');
  });
  it('falls back to article/main, and returns an empty string for a nearly empty page', () => {
    document.body.innerHTML = `<main>${long('Plain page text.')}</main>`;
    expect(readJobDescription(document)).toContain('Plain page text.');
    document.body.innerHTML = '<main>Hi</main>';
    expect(readJobDescription(document)).toBe('');
  });
});

it('reads the job the user has open on a search page, not the list beside it', () => {
  const about = 'You will build payment services in Kotlin with a small team. '.repeat(5);
  document.body.innerHTML = `<main><div><p>Rust Engineer</p><p>${'Haskell '.repeat(200)}</p></div><div><section><div><h2>About the job</h2></div><div>${about}</div></section></div></main>`;
  const text = readJobDescription(document);
  expect(text).toContain('Kotlin');
  expect(text).not.toContain('Haskell');
});
