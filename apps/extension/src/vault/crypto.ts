/**
 * The login vault's encryption, all of it in the browser: PBKDF2 turns the user's passphrase into a key, that key wraps
 * a random vault key, and the vault key encrypts every login together (AES-GCM). Neither ever leaves the extension.
 */
export const ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 12;

export interface Sealed {
  iv: string;
  data: string;
}

export interface VaultFile {
  v: 1;
  salt: string;
  iterations: number;
  /** The vault key, encrypted with the passphrase. */
  key: Sealed;
  /** Every login, encrypted with the vault key. Sites and usernames are inside too. */
  logins: Sealed;
}

const enc = new TextEncoder();
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const fromB64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const aes = (raw: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

/** `what` is bound to the result, so one sealed part cannot be passed off as another. */
async function seal(key: Uint8Array<ArrayBuffer>, plain: Uint8Array<ArrayBuffer>, what: string): Promise<Sealed> {
  const iv = random(12);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(what) }, await aes(key), plain);
  return { iv: toB64(iv), data: toB64(new Uint8Array(data)) };
}
async function unseal(key: Uint8Array<ArrayBuffer>, s: Sealed, what: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(s.iv), additionalData: enc.encode(what) }, await aes(key), fromB64(s.data)));
}

async function passphraseKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
}

export async function createVault(passphrase: string, iterations = ITERATIONS): Promise<{ file: VaultFile; key: Uint8Array<ArrayBuffer> }> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Use at least ${MIN_PASSPHRASE} characters.`);
  const salt = random(16);
  const key = random(32);
  return {
    key,
    file: {
      v: 1,
      salt: toB64(salt),
      iterations,
      key: await seal(await passphraseKey(passphrase, salt, iterations), key, 'vault-key'),
      logins: await sealLogins(key, []),
    },
  };
}

export async function openVault(file: VaultFile, passphrase: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await passphraseKey(passphrase, fromB64(file.salt), file.iterations);
  try {
    return await unseal(k, file.key, 'vault-key');
  } catch {
    throw new Error('That passphrase is not right.');
  }
}

export const sealLogins = (key: Uint8Array<ArrayBuffer>, logins: unknown[]) => seal(key, enc.encode(JSON.stringify(logins)), 'logins');
export const unsealLogins = async <T>(key: Uint8Array<ArrayBuffer>, s: Sealed): Promise<T[]> => JSON.parse(new TextDecoder().decode(await unseal(key, s, 'logins')));

const SETS = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%*-_'];

/** Unbiased pick: values past the last whole multiple are thrown away. */
function below(n: number): number {
  const limit = 256 - (256 % n);
  for (;;) {
    const [b] = random(1);
    if (b < limit) return b % n;
  }
}

/** A new random password with every kind of character that sites ask for. */
export function newPassword(length = 20): string {
  if (length < 12) throw new Error('This site only takes short passwords, so create the account yourself.');
  const all = SETS.join('');
  const chars = SETS.map((s) => s[below(s.length)]);
  while (chars.length < length) chars.push(all[below(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = below(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
