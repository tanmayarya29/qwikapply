import { newPassword } from './crypto';
import type { AccountRequest, AccountState, CodeReply, Credentials, Permission, Stage, VaultRequest } from './messages';
import { loginOrigin } from './sites';
import type { Area, Vault } from './vault';

/** chrome.runtime.MessageSender, the parts used here. Filled in by the browser, so a page cannot fake them. */
export interface Sender {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: { id?: number; url?: string };
}

export interface ServerCheck {
  signIn: Permission;
  create: Permission;
  email: string;
  /** Whether this user may keep a login for this address: test pages only, until the vault's security test. */
  mayStore: boolean;
}

export interface Deps {
  vault: Vault;
  memory: Area;
  /** The user's switches, the list of sites and the stop for everyone, asked again before every step. */
  check: (origin: string) => Promise<ServerCheck>;
  /** Looks once in the user's connected mailbox for a code this site sent since then. */
  code: (origin: string, since: number) => Promise<CodeReply>;
  /** The audit log. Site and event only. */
  log: (origin: string, event: string) => Promise<unknown>;
  openVaultPage: () => Promise<unknown>;
  extensionUrl: string;
  now?: () => number;
}

interface Attempt {
  origin: string;
  stage: Stage;
  at: number;
  codeAsked?: boolean;
}
const ATTEMPT_MS = 15 * 60_000;
const attemptKey = (tabId: number) => `account:${tabId}`;

export function createAccountService(d: Deps) {
  const now = d.now ?? Date.now;

  async function attempt(tabId: number, origin: string): Promise<Attempt | null> {
    const a = (await d.memory.get(attemptKey(tabId)))[attemptKey(tabId)] as Attempt | undefined;
    return a && a.origin === origin && now() - a.at < ATTEMPT_MS ? a : null;
  }
  const begin = (tabId: number, origin: string, stage: Stage) => d.memory.set({ [attemptKey(tabId)]: { origin, stage, at: now() } satisfies Attempt });
  const forget = (tabId: number) => d.memory.remove(attemptKey(tabId));
  const log = (origin: string, event: string) => d.log(origin, event).catch(() => undefined);

  /** Requests about a site come from the top frame of a tab, and are about the site that frame shows. */
  function pageOf(sender: Sender): { tabId: number; origin: string | null; host: string } {
    if (sender.tab?.id === undefined || sender.frameId !== 0 || !sender.origin) throw new Error('Not allowed here');
    return { tabId: sender.tab.id, origin: loginOrigin(sender.origin), host: new URL(sender.origin).host };
  }

  async function account(req: AccountRequest, sender: Sender): Promise<unknown> {
    if (req.type === 'accountOpenVault') return void (await d.openVaultPage());
    const { tabId, origin, host } = pageOf(sender);
    if (!origin) {
      if (req.type !== 'accountState') throw new Error('QwikApply does not keep logins for this site.');
      const no = { allowed: false, reason: 'Sign in or create the account on this page yourself, then fill again.' };
      return { host, vault: 'closed', login: null, signIn: no, create: no, email: '', stage: null } satisfies AccountState;
    }

    switch (req.type) {
      case 'accountState': {
        const [vault, { mayStore: _m, ...check }, a] = [await d.vault.status(), await d.check(origin), await attempt(tabId, origin)];
        const login = vault === 'open' ? await d.vault.find(origin) : null;
        const { password: _, ...info } = login ?? { password: '' };
        return { host, vault, login: login ? (info as AccountState['login']) : null, ...check, stage: a?.stage ?? null, codeAsked: !!a?.codeAsked } satisfies AccountState;
      }

      case 'accountSignIn': {
        const { signIn } = await d.check(origin);
        if (!signIn.allowed) throw new Error(signIn.reason);
        const login = await d.vault.find(origin);
        if (!login) throw new Error('There is no saved login for this site.');
        const second = req.step === 'password' && (await attempt(tabId, origin))?.stage === 'email_sent';
        if (!second) {
          // One try: a login that failed, or whose result was unclear, is used again only when the user says so.
          if (login.state !== 'new' && login.state !== 'works' && req.again !== true) throw new Error('The saved login was not accepted last time.');
          await d.vault.mark(origin, 'trying');
          await log(origin, 'sign_in_tried');
        }
        await begin(tabId, origin, req.step === 'email' ? 'email_sent' : 'password_sent');
        // The email step does not need the password, so it does not get it.
        return { username: login.username, password: req.step === 'password' ? login.password : '' } satisfies Credentials;
      }

      case 'accountWantCreate': {
        const { create } = await d.check(origin);
        if (!create.allowed) throw new Error(create.reason);
        await begin(tabId, origin, 'create_wanted');
        return { ok: true };
      }

      case 'accountCreate': {
        // Only after the user said on this page that they have no account.
        const a = await attempt(tabId, origin);
        if (!a || a.stage === 'email_sent' || a.stage === 'password_sent') throw new Error('Choose to create an account first.');
        const { create, email } = await d.check(origin);
        if (!create.allowed) throw new Error(create.reason);
        if (!email) throw new Error('Add your email to your profile first.');
        const old = await d.vault.find(origin);
        if (old && old.state !== 'draft' && old.state !== 'absent') throw new Error('There is already a saved login for this site.');
        const length = Math.min(20, req.maxLength && req.maxLength > 0 ? req.maxLength : 20);
        // A draft is our own unused password from an earlier try. Any other password is the user's, so never reused.
        const password = old?.state === 'draft' && old.username === email && old.password.length <= length ? old.password : newPassword(length);
        // Saved before the page gets it, so an account never exists with a password nobody has.
        await d.vault.save(origin, email, password, 'draft');
        await begin(tabId, origin, 'creating');
        await log(origin, 'create_started');
        return { username: email, password } satisfies Credentials;
      }

      case 'accountPressed': {
        if ((await attempt(tabId, origin))?.stage === 'creating') await begin(tabId, origin, 'create_sent');
        return { ok: true };
      }

      case 'accountCode': {
        // Only for a sign-in or sign-up QwikApply has just sent in this tab.
        const a = await attempt(tabId, origin);
        if (!a || a.stage === 'create_wanted' || a.stage === 'creating') return { mailbox: false, code: null } satisfies CodeReply;
        if (!a.codeAsked) {
          await d.memory.set({ [attemptKey(tabId)]: { ...a, codeAsked: true } satisfies Attempt });
          // The site took the sign-up, so the account is there even if nobody finishes this.
          if (a.stage === 'create_sent' && (await d.vault.find(origin))?.state === 'draft') await d.vault.mark(origin, 'new');
        }
        return d.code(origin, a.at);
      }

      case 'accountOutcome': {
        const a = await attempt(tabId, origin);
        if (!a) return { ok: true };
        const signing = a.stage === 'email_sent' || a.stage === 'password_sent';
        await forget(tabId);
        if (signing) {
          if (req.outcome === 'signed_in') await d.vault.mark(origin, 'works');
          else if (req.outcome === 'failed') await d.vault.mark(origin, 'failed');
          else if (req.outcome === 'no_account') await d.vault.mark(origin, 'absent');
          else return { ok: true };
        } else if (a.stage === 'creating' || a.stage === 'create_sent') {
          const login = await d.vault.find(origin);
          if (req.outcome === 'created') await d.vault.mark(origin, 'new');
          // The account that exists has another password, so ours is worthless.
          else if (req.outcome === 'exists' && login?.state === 'draft') await d.vault.delete(origin);
          else return { ok: true };
        } else return { ok: true };
        await log(origin, req.outcome);
        return { ok: true };
      }
    }
  }

  async function manage(req: VaultRequest, sender: Sender): Promise<unknown> {
    if (!sender.url?.startsWith(d.extensionUrl)) throw new Error('Not allowed here');
    const v = d.vault;
    switch (req.type) {
      case 'vaultStatus':
        return v.status();
      case 'vaultCreate':
        return v.create(req.passphrase);
      case 'vaultUnlock':
        return v.unlock(req.passphrase);
      case 'vaultLock':
        return v.lock();
      case 'vaultList':
        return v.list();
      case 'vaultReveal':
        return (await v.find(req.origin))?.password ?? null;
      case 'vaultSave': {
        const origin = loginOrigin(req.url);
        if (origin && !(await d.check(origin)).mayStore) throw new Error('Real sites open after an outside security test. For now, only test pages work.');
        return v.save(req.url, req.username, req.password);
      }
      case 'vaultImport': {
        for (const origin of new Set(req.logins.map((l) => loginOrigin(l.url)))) {
          if (origin && !(await d.check(origin)).mayStore) throw new Error('Real sites open after an outside security test. For now, only test pages work.');
        }
        return v.saveAll(req.logins);
      }
      case 'vaultDelete':
        return v.delete(req.origin);
      case 'vaultExport':
        return v.all();
      case 'vaultDestroy':
        return v.destroy();
    }
  }

  return { account, manage, forget, underWay: async (tabId: number) => !!(await d.memory.get(attemptKey(tabId)))[attemptKey(tabId)] };
}
export type AccountService = ReturnType<typeof createAccountService>;
