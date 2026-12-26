import { describe, expect, it, vi } from 'vitest';
import { NOT_ANSWERING, mayRepeat, reach } from './reach';

const gone = () => new TypeError('Failed to fetch');
const sleep = async () => undefined;

describe('reach', () => {
  it('waits for the app to come back', async () => {
    const ask = vi.fn().mockRejectedValueOnce(gone()).mockRejectedValueOnce(gone()).mockResolvedValue('here');
    expect(await reach(ask, true, sleep)).toBe('here');
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('gives up in words the user understands', async () => {
    const ask = vi.fn().mockRejectedValue(gone());
    await expect(reach(ask, true, sleep)).rejects.toThrow(NOT_ANSWERING);
    expect(ask).toHaveBeenCalledTimes(11);
  });

  it('never repeats what may not be sent twice, or another error', async () => {
    const once = vi.fn().mockRejectedValue(gone());
    await expect(reach(once, false, sleep)).rejects.toThrow(NOT_ANSWERING);
    const other = vi.fn().mockRejectedValue(new Error('Not linked'));
    await expect(reach(other, true, sleep)).rejects.toThrow('Not linked');
    expect([once.mock.calls.length, other.mock.calls.length]).toEqual([1, 1]);
  });

  it('knows which requests may be repeated', () => {
    expect(mayRepeat('GET', '/extension/easy-apply')).toBe(true);
    expect(mayRepeat('POST', '/extension/answers')).toBe(true);
    expect(mayRepeat('POST', '/extension/answers/save')).toBe(false);
    expect(mayRepeat('POST', '/extension/page/1/submit')).toBe(false);
    expect(mayRepeat('POST', '/extension/linkedin/company-apply')).toBe(false);
  });
});
