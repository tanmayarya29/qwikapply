import { describe, it, expect } from 'vitest';
import { screenshotKey, screenshotPrefix } from './storage-keys';

describe('screenshot keys', () => {
  it('uses the exact screenshots/<userId>/<applicationId>/<timestamp>.png shape the retention job parses', () => {
    const key = screenshotKey('user-1', 'app-9', new Date('2026-11-18T10:20:30.123Z'));
    expect(key).toBe('screenshots/user-1/app-9/2026-11-18T10-20-30-123Z.png');
    expect(key.startsWith(screenshotPrefix('user-1', 'app-9'))).toBe(true);
    expect(key.split('/')).toHaveLength(4);
  });
});
