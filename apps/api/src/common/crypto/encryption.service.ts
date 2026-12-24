import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { parseEncryptionKey } from '../../config/env.validation';

const PREFIX = 'v1';

/**
 * AES-256-GCM encryption for secrets at rest.
 * Format: v1:<iv b64>:<auth tag b64>:<ciphertext b64>
 */
@Injectable()
export class EncryptionService {
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    const key = parseEncryptionKey(config.get<string>('ENCRYPTION_KEY'));
    if (!key) {
      throw new Error('ENCRYPTION_KEY must be 32 bytes encoded as hex or base64');
    }
    this.key = key;
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [PREFIX, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
  }

  decrypt(blob: string): string {
    if (!this.isEncrypted(blob)) {
      throw new Error('Value is not in encrypted v1 format');
    }
    const [, ivB64, tagB64, dataB64] = blob.split(':');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  }

  encryptJson(obj: unknown): string {
    return this.encrypt(JSON.stringify(obj));
  }

  decryptJson<T = unknown>(blob: string): T {
    return JSON.parse(this.decrypt(blob)) as T;
  }

  isEncrypted(str: string | null | undefined): boolean {
    return typeof str === 'string' && str.startsWith(`${PREFIX}:`) && str.split(':').length === 4;
  }
}
