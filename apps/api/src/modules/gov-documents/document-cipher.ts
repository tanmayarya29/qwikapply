import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

/**
 * One key per file (AES-256-GCM). `about` ties the bytes to their owner and record, so a file swapped in storage does
 * not open. Stored as iv (12) + tag (16) + data. Deleting the key makes any leftover copy of the file unreadable.
 */
export function sealFile(data: Buffer, about: string): { key: Buffer; sealed: Buffer } {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(about));
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return { key, sealed: Buffer.concat([iv, cipher.getAuthTag(), body]) };
}

export function openFile(sealed: Buffer, key: Buffer, about: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)).setAAD(Buffer.from(about));
  decipher.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
}
