import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';

const lookup = vi.hoisted(() => vi.fn());
vi.mock('dns', () => ({ promises: { lookup } }));

import { assertPublicHttpUrl, isPrivateIp } from './url-guard';

describe('assertPublicHttpUrl', () => {
  beforeEach(() => {
    lookup.mockReset();
    lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  });

  const rejected = [
    'ftp://example.com/x',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'not a url',
    'http://localhost/',
    'http://foo.localhost/',
    'http://127.0.0.1/',
    'http://10.1.2.3/',
    'http://192.168.1.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://172.16.0.1/',
    'http://[::ffff:127.0.0.1]/',
  ];

  it.each(rejected)('rejects %s', async (url) => {
    await expect(assertPublicHttpUrl(url)).rejects.toBeInstanceOf(BadRequestException);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('allows a public IPv4 literal without DNS', async () => {
    const url = await assertPublicHttpUrl('https://8.8.8.8/path');
    expect(url.hostname).toBe('8.8.8.8');
    expect(lookup).not.toHaveBeenCalled();
  });

  it('allows a hostname resolving to a public address', async () => {
    const url = await assertPublicHttpUrl('https://example.com/jobs');
    expect(url.href).toBe('https://example.com/jobs');
    expect(lookup).toHaveBeenCalledWith('example.com', { all: true });
  });

  it('rejects a hostname that resolves to a private address', async () => {
    lookup.mockResolvedValue([{ address: '10.0.0.5', family: 4 }]);
    await expect(assertPublicHttpUrl('https://internal.example.com')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects when any resolved address is private', async () => {
    lookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]);
    await expect(assertPublicHttpUrl('https://rebind.example.com')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects when DNS resolution fails', async () => {
    lookup.mockRejectedValue(new Error('ENOTFOUND'));
    await expect(assertPublicHttpUrl('https://nope.example.com')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('isPrivateIp', () => {
  it('classifies addresses', () => {
    expect(isPrivateIp('8.8.8.8')).toBe(false);
    expect(isPrivateIp('2606:4700:4700::1111')).toBe(false);
    expect(isPrivateIp('fe80::1')).toBe(true);
    expect(isPrivateIp('fc00::1')).toBe(true);
    expect(isPrivateIp('garbage')).toBe(true);
  });
});
