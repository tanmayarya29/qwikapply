import { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import { StorageService } from './storage.service';

const service = (extra: Record<string, string> = {}) =>
  new StorageService(new ConfigService({ MINIO_ENDPOINT: 'files', MINIO_PORT: '8333', MINIO_ACCESS_KEY: 'key', MINIO_SECRET_KEY: 'secret', ...extra }));

describe('download links', () => {
  it('use the public address when there is one, without asking the file store', async () => {
    const url = new URL(await service({ MINIO_PUBLIC_URL: 'https://api.example.com' }).getPresignedUrl('resumes/a.pdf', 600));
    expect(url.origin + url.pathname).toBe('https://api.example.com/qwikapply-files/resumes/a.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keep a port that is part of the address', async () => {
    const url = new URL(await service({ MINIO_PUBLIC_URL: 'http://localhost:9000' }).getPresignedUrl('a.png'));
    expect(url.origin).toBe('http://localhost:9000');
  });
});
