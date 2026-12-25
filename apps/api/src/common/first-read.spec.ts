import { describe, expect, it, vi } from 'vitest';
import { firstRead } from './first-read';

describe('firstRead', () => {
  it('reads again when another request created the row first', async () => {
    const upsert = vi.fn().mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' })).mockResolvedValue('row');
    expect(await firstRead(upsert)).toBe('row');
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it('passes on any other error, and a second unique error', async () => {
    const down = vi.fn().mockRejectedValue(new Error('down'));
    await expect(firstRead(down)).rejects.toThrow('down');
    expect(down).toHaveBeenCalledTimes(1);
    const always = vi.fn().mockRejectedValue(Object.assign(new Error('unique'), { code: 'P2002' }));
    await expect(firstRead(always)).rejects.toThrow('unique');
    expect(always).toHaveBeenCalledTimes(2);
  });
});
