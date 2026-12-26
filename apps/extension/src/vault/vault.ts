import { VaultFile, createVault, fromB64, openVault, sealLogins, toB64, unsealLogins } from './crypto';
import { loginOrigin } from './sites';

/**
 * draft: made for a sign-up the site has not confirmed. new: never used yet. works: signed in with it.
 * trying: used, result unknown. failed: the site refused it. absent: the site says there is no such account. Only new and works are used without asking.
 */
export type LoginState = 'draft' | 'new' | 'works' | 'trying' | 'failed' | 'absent';

export interface Login {
  origin: string;
  username: string;
  password: string;
  state: LoginState;
  createdAt: number;
}
export type LoginInfo = Omit<Login, 'password'>;

export interface Area {
  get(key: string): Promise<Record<string, any>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string | string[]): Promise<void>;
}

const FILE = 'vault';
const KEY = 'vaultKey';
export const LOCK_AFTER_MS = 30 * 60_000;

/**
 * The user's logins. `disk` only ever holds the encrypted file; the open key sits in `memory` (chrome.storage.session:
 * never written to disk, closed to content scripts, gone when the browser closes).
 */
export class Vault {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly disk: Area,
    private readonly memory: Area,
    private readonly now = () => Date.now(),
    private readonly iterations?: number,
  ) {}

  private file = async (): Promise<VaultFile | undefined> => (await this.disk.get(FILE))[FILE];

  async status(): Promise<'none' | 'locked' | 'open'> {
    if (!(await this.file())) return 'none';
    return (await this.key()) ? 'open' : 'locked';
  }

  private async key(): Promise<Uint8Array<ArrayBuffer> | null> {
    const k = (await this.memory.get(KEY))[KEY] as { key: string; usedAt: number } | undefined;
    if (!k) return null;
    if (this.now() - k.usedAt >= LOCK_AFTER_MS) {
      await this.lock();
      return null;
    }
    return fromB64(k.key);
  }
  private keep = (key: Uint8Array<ArrayBuffer>) => this.memory.set({ [KEY]: { key: toB64(key), usedAt: this.now() } });

  async create(passphrase: string) {
    if (await this.file()) throw new Error('There is already a login vault in this browser.');
    const { file, key } = await createVault(passphrase, this.iterations);
    await this.disk.set({ [FILE]: file });
    await this.keep(key);
  }

  async unlock(passphrase: string) {
    const file = await this.file();
    if (!file) throw new Error('Set a passphrase first.');
    await this.keep(await openVault(file, passphrase));
  }

  lock = () => this.memory.remove(KEY);
  /** Locks when the vault has not been used for a while; says whether it is still open. */
  lockIfIdle = async () => !!(await this.key());
  /** Works without the passphrase, so someone who forgot it can start again. */
  async destroy() {
    await this.lock();
    await this.disk.remove(FILE);
  }

  private async read(): Promise<{ file: VaultFile; key: Uint8Array<ArrayBuffer>; logins: Login[] }> {
    const [file, key] = [await this.file(), await this.key()];
    if (!file || !key) throw new Error('Unlock your logins first.');
    return { file, key, logins: await unsealLogins<Login>(key, file.logins) };
  }

  /** One change at a time, so two tabs cannot overwrite each other. */
  private change<T>(fn: (logins: Login[]) => { logins: Login[]; result: T }): Promise<T> {
    const run = this.queue.then(async () => {
      const { file, key, logins } = await this.read();
      const next = fn(logins);
      await this.disk.set({ [FILE]: { ...file, logins: await sealLogins(key, next.logins) } });
      await this.keep(key);
      return next.result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async list(): Promise<LoginInfo[]> {
    return (await this.read()).logins.map(({ password: _, ...info }) => info).sort((a, b) => a.origin.localeCompare(b.origin));
  }
  async all(): Promise<Login[]> {
    return (await this.read()).logins;
  }
  /** Exact origin only: a look-alike, a subdomain or another port finds nothing. */
  async find(origin: string): Promise<Login | null> {
    return (await this.read()).logins.find((l) => l.origin === origin) ?? null;
  }

  save(url: string, username: string, password: string, state: LoginState = 'new'): Promise<void> {
    return this.saveAll([{ url, username, password }], state);
  }

  /** All or nothing. One login per site: a site named here loses the login it had. */
  async saveAll(items: { url: string; username: string; password: string }[], state: LoginState = 'new'): Promise<void> {
    const logins = items.map((i) => this.login(i.url, i.username, i.password, state));
    const origins = new Set(logins.map((l) => l.origin));
    if (origins.size !== logins.length) throw new Error('Choose one login for each site.');
    await this.change((all) => ({ logins: [...all.filter((l) => !origins.has(l.origin)), ...logins], result: undefined }));
  }

  private login(url: string, username: string, password: string, state: LoginState): Login {
    const origin = loginOrigin(url);
    if (!origin) throw new Error('Logins can’t be saved for this address.');
    if (!username.trim() || !password) throw new Error('Enter the username and the password.');
    return { origin, username: username.trim(), password, state, createdAt: this.now() };
  }

  mark(origin: string, state: LoginState): Promise<void> {
    return this.change((all) => ({ logins: all.map((l) => (l.origin === origin ? { ...l, state } : l)), result: undefined }));
  }
  delete(origin: string): Promise<void> {
    return this.change((all) => ({ logins: all.filter((l) => l.origin !== origin), result: undefined }));
  }
}
