import { describe, it, expect } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from './encryption.service';

const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

function make(key: string | undefined) {
  return new EncryptionService({ get: () => key } as unknown as ConfigService);
}

describe('EncryptionService', () => {
  const svc = make(KEY);

  it('round-trips plaintext, including unicode', () => {
    for (const plain of ['hello', '', 'pässwörd 🔐 {"a":1}']) {
      expect(svc.decrypt(svc.encrypt(plain))).toBe(plain);
    }
  });

  it('uses a random IV so ciphertexts differ', () => {
    const a = svc.encrypt('same');
    const b = svc.encrypt('same');
    expect(a).not.toBe(b);
    expect(svc.decrypt(a)).toBe('same');
    expect(svc.decrypt(b)).toBe('same');
  });

  it('throws when the auth tag is tampered with', () => {
    const [p, iv, tag, data] = svc.encrypt('secret').split(':');
    const bytes = Buffer.from(tag, 'base64');
    bytes[0] ^= 0xff;
    const tampered = [p, iv, bytes.toString('base64'), data].join(':');
    expect(() => svc.decrypt(tampered)).toThrow();
  });

  it('throws when the ciphertext is tampered with', () => {
    const [p, iv, tag, data] = svc.encrypt('secret').split(':');
    const bytes = Buffer.from(data, 'base64');
    bytes[0] ^= 0xff;
    expect(() => svc.decrypt([p, iv, tag, bytes.toString('base64')].join(':'))).toThrow();
  });

  it('cannot decrypt with a different key', () => {
    const other = make('ff'.repeat(32));
    expect(() => other.decrypt(svc.encrypt('secret'))).toThrow();
  });

  it('rejects non-encrypted input on decrypt', () => {
    expect(() => svc.decrypt('plain text')).toThrow(/not in encrypted/);
  });

  it('isEncrypted recognises the v1 format only', () => {
    expect(svc.isEncrypted(svc.encrypt('x'))).toBe(true);
    expect(svc.isEncrypted('plain')).toBe(false);
    expect(svc.isEncrypted('v1:only:three')).toBe(false);
    expect(svc.isEncrypted(null)).toBe(false);
    expect(svc.isEncrypted(undefined)).toBe(false);
  });

  it('round-trips JSON values', () => {
    const obj = { email: 'a@b.c', nested: { n: [1, 2, 3] } };
    expect(svc.decryptJson(svc.encryptJson(obj))).toEqual(obj);
  });

  it('throws on construction with an invalid key', () => {
    expect(() => make('short')).toThrow();
    expect(() => make(undefined)).toThrow();
  });
});
