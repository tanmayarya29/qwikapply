import type { LoginInfo } from './vault';

export interface Permission {
  allowed: boolean;
  /** Plain words for the user; empty when allowed. */
  reason: string;
}

/** What the page's panel may know. Never a password. */
export interface AccountState {
  host: string;
  /** closed: this address is one the vault does not work on. */
  vault: 'none' | 'locked' | 'open' | 'closed';
  login: LoginInfo | null;
  signIn: Permission;
  create: Permission;
  /** The email a new account would get. */
  email: string;
  /** What was under way in this tab before the page changed. */
  stage: Stage | null;
  /** The site already asked for a code in this try. */
  codeAsked?: boolean;
}

export type Stage = 'email_sent' | 'password_sent' | 'create_wanted' | 'creating' | 'create_sent';
export type AccountOutcome = 'signed_in' | 'failed' | 'no_account' | 'unknown' | 'created' | 'exists';
export interface Credentials {
  username: string;
  password: string;
}

export interface CodeReply {
  /** false: there is no mailbox to look in. */
  mailbox: boolean;
  code: string | null;
}

/** From the page the user has open. The site is read from the sender, never from the message. */
export type AccountRequest =
  | { type: 'accountState' }
  /** again: the user pressed "Try once more" after a login did not work or its result was unclear. */
  | { type: 'accountSignIn'; step: 'email' | 'password'; again?: boolean }
  | { type: 'accountWantCreate' }
  | { type: 'accountCreate'; maxLength?: number }
  /** The user pressed the site's own button on the sign-up form. */
  | { type: 'accountPressed' }
  /** The site waits for a code: has it been emailed? Asked again every few seconds. */
  | { type: 'accountCode' }
  | { type: 'accountOutcome'; outcome: AccountOutcome }
  | { type: 'accountOpenVault' };

/** From the extension's own logins page only. */
export type VaultRequest =
  | { type: 'vaultStatus' }
  | { type: 'vaultCreate'; passphrase: string }
  | { type: 'vaultUnlock'; passphrase: string }
  | { type: 'vaultLock' }
  | { type: 'vaultList' }
  | { type: 'vaultReveal'; origin: string }
  | { type: 'vaultSave'; url: string; username: string; password: string }
  /** The logins the user ticked from a file, saved together or not at all. */
  | { type: 'vaultImport'; logins: { url: string; username: string; password: string }[] }
  | { type: 'vaultDelete'; origin: string }
  | { type: 'vaultExport' }
  | { type: 'vaultDestroy' };

export const isAccountRequest = (m: { type?: unknown }): m is AccountRequest => typeof m?.type === 'string' && m.type.startsWith('account');
export const isVaultRequest = (m: { type?: unknown }): m is VaultRequest => typeof m?.type === 'string' && m.type.startsWith('vault');
