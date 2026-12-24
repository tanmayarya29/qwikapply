import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith('.ts') && !p.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}

describe('no worker is ever blocked waiting for a human', () => {
  const files = sources(SRC);

  it.each([
    'requestCaptcha',
    'requestOTP',
    'requestQuestionAnswer',
    'requestBatchQuestionAnswers',
    'requestApproval',
    'reviewAnswer',
    'waitForResponse',
    'waitForManualLogin',
    'hitlWaitMs',
    'HITL_WAIT_MS',
  ])('%s no longer exists anywhere in src', (needle) => {
    const hits = files.filter((f) => readFileSync(f, 'utf8').includes(needle));
    expect(hits).toEqual([]);
  });

  it('the server never logs in or creates accounts (no login/signup agent, no credential decrypt in the run path)', () => {
    expect(files.filter((f) => /login\.agent/.test(f))).toEqual([]);
    for (const f of files.filter((p) => /modules\/(automation|agents)\//.test(p))) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/loginAgent|LoginAgent|createUniversalAccount|decryptJson\(/);
    }
  });
});
