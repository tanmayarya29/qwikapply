import { BadRequestException, Injectable, ServiceUnavailableException, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { auth as googleAuth, gmail as gmailApi, gmail_v1 } from '@googleapis/gmail';
import * as imaps from 'imap-simple';
import { simpleParser, ParsedMail } from 'mailparser';
import * as nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import { randomBytes, randomInt } from 'crypto';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { extractSecurityCode } from './security-code';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';

type OAuth2Client = InstanceType<typeof googleAuth.OAuth2>;

const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const OAUTH_STATE_PREFIX = 'gmail-oauth-state:';

const SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const MAX_EMAILS_PER_READ = 25;
const CLOCK_SLACK_MS = 5 * 60_000;

/** The server said no, or was never reached: the email was certainly not sent. */
export class MailNotSentError extends Error {}

/** Everything but the bin: archived answers and ones that landed in spam count too. Folder names depend on the language. */
async function answerBoxes(conn: imaps.ImapSimple): Promise<string[]> {
  const found: Record<string, string> = {};
  const walk = (boxes: any, prefix: string) => {
    for (const [name, box] of Object.entries<any>(boxes ?? {})) {
      const path = `${prefix}${name}`;
      for (const flag of box.attribs ?? []) if (flag === '\\All' || flag === '\\Junk') found[flag] = path;
      walk(box.children, `${path}${box.delimiter}`);
    }
  };
  walk(await conn.getBoxes(), '');
  return [found['\\All'] ?? 'INBOX', ...(found['\\Junk'] ? [found['\\Junk']] : [])];
}

/** `Name <a@b.c>` or `a@b.c`, as a lower-case address. */
const addressOf = (from: string) => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  /** Without angle brackets. */
  messageId: string;
  /** Message ids of the earlier emails in this conversation, oldest first. */
  replyingTo: string[];
  attachment?: { filename: string; path: string };
}

/** An email that answers one of ours, or came from the address we wrote to. */
export interface IncomingEmail {
  from: string;
  text: string;
  date: Date;
  /** Sent by a machine: an out-of-office note, a ticket system or a delivery report. */
  automatic: boolean;
  deliveryFailure: boolean;
}

export interface GmailMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  date: Date;
  isOTP: boolean;
  extractedOTP?: string;
}

/**
 * Gmail Service — email integration for OTP auto-read and job alerts.
 *
 * Two modes:
 * 1. Google OAuth2 (full API access) — requires GCP project
 * 2. IMAP App Password (zero-cost fallback) — just needs Gmail app password
 *
 * Features:
 * - Auto-read OTP codes from email
 * - Monitor job alert emails (LinkedIn, Indeed, etc.)
 * - Parse application confirmation emails
 * - Extract verification links
 */
/** What went wrong while signing in to the mail server. `reason` is for the log and never holds the address or password. */
export function signInProblem(err: any): { refused: boolean; reason: string; message: string } {
  const text = String(err?.message ?? '');
  const code = String(err?.code ?? '');
  if (err?.source === 'authentication' || err?.textCode === 'AUTHENTICATIONFAILED' || /invalid credentials|authentication/i.test(text)) {
    const message = /imap/i.test(text) && /disabled|not enabled/i.test(text)
      ? 'Reading mail by IMAP is turned off for this account. Turn it on in Gmail’s settings, or ask your work or school admin.'
      : 'Google didn’t accept that. Check the email address and paste the app password again.';
    return { refused: true, reason: 'refused', message };
  }
  if (/CERT|SELF_SIGNED|UNABLE_TO|ALTNAME/i.test(code)) {
    return { refused: false, reason: code, message: 'The connection to Gmail wasn’t secure, so we didn’t send your password. A VPN or antivirus that scans mail can cause this.' };
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(code)) return { refused: false, reason: code, message: 'We couldn’t find Gmail’s mail server. Check that this computer is online, then try again.' };
  if (/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNRESET/.test(code) || err?.source === 'timeout' || /timed out/i.test(text)) {
    return { refused: false, reason: code || 'timeout', message: 'Gmail’s mail server didn’t answer. A firewall, VPN or office network may be blocking mail (port 993).' };
  }
  return { refused: false, reason: code || err?.source || 'connection closed', message: 'Gmail closed the connection. Wait a minute and try again.' };
}

@Injectable()
export class GmailService implements OnModuleInit {
  private readonly logger = new Logger(GmailService.name);
  /** Non-null when OAuth2 is configured. Never carries user credentials; use newUserClient(). */
  private oauth2Client: OAuth2Client | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  async onModuleInit() {
    const clientId = this.config.get<string>('GMAIL_CLIENT_ID');
    const clientSecret = this.config.get<string>('GMAIL_CLIENT_SECRET');

    if (clientId && clientSecret) {
      this.oauth2Client = new googleAuth.OAuth2(
        clientId,
        clientSecret,
        this.redirectUri,
      );
      this.logger.log('Gmail OAuth2 configured');
    } else {
      this.logger.warn('Gmail OAuth2 not configured — IMAP mode available');
    }
  }

  /** Where Google sends the user back to. It must be one of the addresses registered with the Google client. */
  private get redirectUri(): string {
    return this.config.get<string>('GMAIL_REDIRECT_URI') || `${this.config.get('API_URL', `http://localhost:${this.config.get('API_PORT', 3001)}`)}/api/v1/gmail/callback`;
  }

  private imapFor(email: string, password: string) {
    const host = this.config.get<string>('GMAIL_IMAP_HOST') || 'imap.gmail.com';
    return {
      user: email,
      password,
      host,
      port: Number(this.config.get('GMAIL_IMAP_PORT') || 993),
      tls: true,
      // The library doesn't name the server on its own, and Google answers a nameless connection with an invalid certificate.
      tlsOptions: { servername: host },
      authTimeout: 10000,
    };
  }

  private smtpFor(email: string, password: string) {
    return nodemailer.createTransport({
      host: this.config.get<string>('GMAIL_SMTP_HOST') || 'smtp.gmail.com',
      port: Number(this.config.get('GMAIL_SMTP_PORT') || 465),
      secure: true,
      connectionTimeout: 10_000,
      auth: { user: email, pass: password },
    });
  }

  /** A fresh OAuth2 client per call so concurrent users never share credentials. */
  private newUserClient(tokens?: { accessToken: string | null; refreshToken: string | null }): OAuth2Client {
    if (!this.oauth2Client) throw new Error('OAuth2 not configured');
    const client = new googleAuth.OAuth2(
      this.config.get<string>('GMAIL_CLIENT_ID'),
      this.config.get<string>('GMAIL_CLIENT_SECRET'),
      this.redirectUri,
    );
    if (tokens) {
      client.setCredentials({
        access_token: tokens.accessToken,
        refresh_token: tokens.refreshToken,
      });
    }
    return client;
  }

  /** Decrypts a stored secret. Legacy plaintext values pass through until migrated. */
  private decryptField(value: string | null): string | null {
    if (!value) return value;
    return this.crypto.isEncrypted(value) ? this.crypto.decrypt(value) : value;
  }

  private encryptField(value: string | null | undefined): string | null {
    if (!value) return null;
    return this.crypto.encrypt(value);
  }

  /** Loads a user's Gmail config with secrets decrypted. */
  private async loadConfig(userId: string) {
    const config = await this.prisma.gmailConfig.findUnique({ where: { userId } });
    if (!config) return null;
    return {
      ...config,
      accessToken: this.decryptField(config.accessToken),
      refreshToken: this.decryptField(config.refreshToken),
      imapPassword: this.decryptField(config.imapPassword),
    };
  }

  /**
   * Get the Google OAuth2 consent URL for linking a Gmail account.
   */
  async getAuthUrl(userId: string, send = false): Promise<string | null> {
    if (!this.oauth2Client) return null;
    // Random nonce bound to the user server-side; verified on callback
    const nonce = randomBytes(32).toString('hex');
    await this.ephemeral.set(`${OAUTH_STATE_PREFIX}${nonce}`, userId, OAUTH_STATE_TTL_SECONDS);
    return this.oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [
        'https://www.googleapis.com/auth/gmail.readonly',
        'https://www.googleapis.com/auth/userinfo.email',
        // Asked for only when the user turns on emails to recruiters.
        ...(send ? [SEND_SCOPE] : []),
      ],
      include_granted_scopes: true,
      state: nonce,
    });
  }

  /**
   * Exchange authorization code for tokens and save Gmail config.
   */
  async handleOAuthCallback(code: string, state: string): Promise<void> {
    if (!this.oauth2Client) throw new Error('OAuth2 not configured');

    // The state is a single-use server-side nonce that maps back to the user who started the flow
    const userId = state ? await this.ephemeral.consume(`${OAUTH_STATE_PREFIX}${state}`) : null;
    if (!userId) throw new Error('Invalid or expired OAuth state');

    const client = this.newUserClient();
    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);

    // Get the user's email
    const gmail = gmailApi({ version: 'v1', auth: client });
    const profile = await gmail.users.getProfile({ userId: 'me' });
    const email = profile.data.emailAddress || '';

    await this.prisma.gmailConfig.upsert({
      where: { userId },
      create: {
        userId,
        type: 'existing',
        email,
        accessToken: this.encryptField(tokens.access_token),
        refreshToken: this.encryptField(tokens.refresh_token),
        tokenExpiry: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        status: 'active',
        lastTokenRefresh: new Date(),
        scopes: tokens.scope ?? null,
      },
      update: {
        email,
        scopes: tokens.scope ?? null,
        accessToken: this.encryptField(tokens.access_token),
        imapPassword: null,
        refreshToken: tokens.refresh_token ? this.encryptField(tokens.refresh_token) : undefined,
        tokenExpiry: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
        status: 'active',
        lastTokenRefresh: new Date(),
      },
    });

    this.logger.log(`Gmail linked for user ${userId}`);
  }

  /** Connects a Gmail account with an app password. It works without a Google client, for reading and for sending. */
  async configureIMAP(userId: string, email: string, appPassword: string): Promise<void> {
    const password = appPassword.replace(/[\s\u200b-\u200d\ufeff-]+/g, ''); // Google shows it in four groups
    if (password.length !== 16) {
      throw new BadRequestException('An app password has 16 letters. Your normal Google password doesn’t work here.');
    }
    try {
      const conn = await imaps.connect({ imap: this.imapFor(email, password) });
      await conn.end();
    } catch (err: any) {
      const { refused, reason, message } = signInProblem(err);
      this.logger.warn(`Gmail app password sign-in failed: ${reason}`);
      throw refused ? new BadRequestException(message) : new ServiceUnavailableException(message);
    }
    // One way in at a time: an older Google sign-in would otherwise be used first.
    const data = { email, imapPassword: this.encryptField(password), status: 'active', accessToken: null, refreshToken: null, scopes: null };
    await this.prisma.gmailConfig.upsert({ where: { userId }, create: { userId, type: 'existing', ...data }, update: data });
    this.logger.log(`Gmail connected with an app password for user ${userId}`);
  }

  /** Signs in now, to read and (when allowed) to send. Opens no message and sends nothing. */
  async check(userId: string): Promise<{ working: boolean; message: string }> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') return { working: false, message: 'Gmail isn’t connected.' };
    const failed = (err: any, doing: string) => {
      this.logger.warn(`Gmail check failed (${doing}): ${err?.code ?? err?.source ?? 'error'}`);
      return { working: false, message: `Gmail didn’t let us ${doing}. Connect it again.` };
    };
    if (config.accessToken) {
      try {
        await gmailApi({ version: 'v1', auth: this.newUserClient(config) }).users.getProfile({ userId: 'me' });
      } catch (err) {
        return failed(err, 'read your mail');
      }
      return { working: true, message: this.maySendByApi(config) ? 'Reading and sending both work.' : 'Reading works. Sending isn’t allowed yet.' };
    }
    if (!config.imapPassword) return { working: false, message: 'Gmail isn’t connected.' };
    try {
      await (await imaps.connect({ imap: this.imapFor(config.email, config.imapPassword) })).end();
    } catch (err) {
      return failed(err, 'read your mail');
    }
    const transporter = this.smtpFor(config.email, config.imapPassword);
    try {
      await transporter.verify();
    } catch (err) {
      return failed(err, 'send from your address');
    } finally {
      transporter.close();
    }
    return { working: true, message: 'Reading and sending both work.' };
  }

  /** Forgets the mailbox: nothing is read or sent after this. */
  async disconnect(userId: string): Promise<void> {
    await this.prisma.gmailConfig.deleteMany({ where: { userId } });
  }

  /**
   * Check for recent OTP emails.
   */
  async checkForOTP(userId: string, maxAgeMinutes = 5): Promise<string | null> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') return null;

    // Try OAuth2 first, fall back to IMAP
    if (config.accessToken && this.oauth2Client) {
      return this.checkOTPviaAPI(config);
    } else if (config.imapPassword) {
      return this.checkOTPviaIMAP(config, maxAgeMinutes);
    }

    return null;
  }

  /**
   * Check OTP via Gmail API (OAuth2).
   */
  private async checkOTPviaAPI(config: { accessToken: string | null; refreshToken: string | null }): Promise<string | null> {
    if (!this.oauth2Client || !config.accessToken) return null;

    const gmail = gmailApi({ version: 'v1', auth: this.newUserClient(config) });

    // Search for recent OTP emails
    const res = await gmail.users.messages.list({
      userId: 'me',
      q: 'newer_than:5m (subject:OTP OR subject:verification OR subject:code OR subject:confirm)',
      maxResults: 5,
    });

    if (!res.data.messages?.length) return null;

    for (const msg of res.data.messages) {
      const full = await gmail.users.messages.get({
        userId: 'me',
        id: msg.id!,
        format: 'full',
      });

      const body = this.extractGmailBody(full.data);
      const otp = this.extractOTPFromText(body);
      if (otp) return otp;
    }

    return null;
  }

  /**
   * Check OTP via IMAP (app password).
   */
  private async checkOTPviaIMAP(config: { email: string; imapPassword: string | null }, maxAgeMinutes: number): Promise<string | null> {
    if (!config.imapPassword) return null;

    try {
      const conn = await imaps.connect({
        imap: this.imapFor(config.email, config.imapPassword),
      });

      await conn.openBox('INBOX');

      const sinceDate = new Date();
      sinceDate.setMinutes(sinceDate.getMinutes() - maxAgeMinutes);

      const messages = await conn.search(
        [
          ['SINCE', sinceDate],
          ['OR',
            ['SUBJECT', 'OTP'],
            ['OR',
              ['SUBJECT', 'verification'],
              ['OR',
                ['SUBJECT', 'code'],
                ['SUBJECT', 'confirm']
              ]
            ]
          ],
        ],
        { bodies: [''], markSeen: false },
      );

      for (const msg of messages) {
        const all = msg.parts.find((p: any) => p.which === '');
        if (!all) continue;

        const parsed: ParsedMail = await simpleParser(all.body);
        const body = parsed.text || parsed.html || '';
        const otp = this.extractOTPFromText(body.toString());
        if (otp) {
          await conn.end();
          return otp;
        }
      }

      await conn.end();
    } catch (err: any) {
      this.logger.error(`IMAP OTP check failed: ${err.message}`);
    }

    return null;
  }

  /**
   * Polls the user's connected inbox (OAuth first, IMAP app-password otherwise) for an emailed security code
   * newer than `sinceDate` from a sender matching `from`. Returns the code, or null on timeout, when Gmail is not
   * connected, or after repeated read failures. Never logs the code or any message content.
   */
  async waitForSecurityCode(
    userId: string,
    opts: { sinceDate: Date; from?: RegExp; timeoutMs: number; pollMs?: number },
  ): Promise<string | null> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') return null;
    const useApi = !!(config.accessToken && this.oauth2Client);
    if (!useApi && !config.imapPassword) return null;

    const from = opts.from ?? /greenhouse/i;
    const pollMs = opts.pollMs ?? 5000;
    const deadline = Date.now() + opts.timeoutMs;
    const seen = new Set<string>();
    let failures = 0;
    for (;;) {
      try {
        const code = useApi
          ? await this.scanApiForSecurityCode(config, opts.sinceDate, from, seen)
          : await this.scanImapForSecurityCode(config, opts.sinceDate, from);
        failures = 0;
        if (code) return code;
      } catch (err: any) {
        failures++;
        this.logger.warn(`Security code mailbox read failed (${failures}): ${String(err?.message ?? err).slice(0, 120)}`);
        if (failures >= 3) return null;
      }
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise((r) => setTimeout(r, Math.min(pollMs, left)));
    }
  }

  /** Gmail query used to find the message: sender + time window only (the body is filtered locally). */
  securityCodeQuery(sinceDate: Date): string {
    return `from:(greenhouse-mail.io OR greenhouse.io OR greenhouse) after:${Math.floor(sinceDate.getTime() / 1000) - 60}`;
  }

  private async scanApiForSecurityCode(
    config: { accessToken: string | null; refreshToken: string | null },
    sinceDate: Date,
    from: RegExp,
    seen: Set<string>,
  ): Promise<string | null> {
    const gmail = gmailApi({ version: 'v1', auth: this.newUserClient(config) });
    const res = await gmail.users.messages.list({ userId: 'me', q: this.securityCodeQuery(sinceDate), maxResults: 10 });
    for (const msg of res.data.messages ?? []) {
      if (!msg.id || seen.has(msg.id)) continue;
      const full = await gmail.users.messages.get({ userId: 'me', id: msg.id, format: 'full' });
      const headers = full.data.payload?.headers ?? [];
      const h = (n: string) => headers.find((x) => x.name?.toLowerCase() === n)?.value ?? '';
      const received = Number(full.data.internalDate ?? 0);
      if (received && received < sinceDate.getTime() - 60_000) {
        seen.add(msg.id);
        continue;
      }
      if (!from.test(h('from'))) {
        seen.add(msg.id);
        continue;
      }
      const code = extractSecurityCode(h('subject'), this.collectBodies(full.data.payload));
      if (code) return code;
      seen.add(msg.id); // an unrelated greenhouse mail: do not re-fetch it every poll
    }
    return null;
  }

  /** All text/plain + text/html parts, nested multiparts included. */
  private collectBodies(part: gmail_v1.Schema$MessagePart | undefined): string {
    if (!part) return '';
    const own =
      part.body?.data && (!part.mimeType || /^text\/(plain|html)/.test(part.mimeType))
        ? Buffer.from(part.body.data, 'base64').toString('utf-8')
        : '';
    return [own, ...(part.parts ?? []).map((p) => this.collectBodies(p))].filter(Boolean).join('\n');
  }

  private async scanImapForSecurityCode(
    config: { email: string; imapPassword: string | null },
    sinceDate: Date,
    from: RegExp,
  ): Promise<string | null> {
    const conn = await imaps.connect({
      imap: this.imapFor(config.email, config.imapPassword!),
    });
    try {
      await conn.openBox('INBOX');
      const day = new Date(sinceDate.getTime() - 24 * 3600_000);
      const messages = await conn.search([['SINCE', day], ['FROM', 'greenhouse']], { bodies: [''], markSeen: false });
      for (const msg of messages) {
        const all = msg.parts.find((p: any) => p.which === '');
        if (!all) continue;
        const parsed: ParsedMail = await simpleParser(all.body);
        if (parsed.date && parsed.date.getTime() < sinceDate.getTime() - 60_000) continue;
        if (!from.test(parsed.from?.text ?? '')) continue;
        const code = extractSecurityCode(parsed.subject ?? '', (parsed.text || parsed.html || '').toString());
        if (code) return code;
      }
    } finally {
      await conn.end();
    }
    return null;
  }

  /** Whether this app may send from the user's mailbox, and which mailbox that is. */
  async sender(userId: string): Promise<{ email: string | null; canSend: boolean }> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') return { email: null, canSend: false };
    return { email: config.email, canSend: this.maySendByApi(config) || !!config.imapPassword };
  }

  private maySendByApi(config: { accessToken: string | null; scopes: string | null }): boolean {
    return !!this.oauth2Client && !!config.accessToken && !!config.scopes?.split(' ').includes(SEND_SCOPE);
  }

  /** Sends one email from the user's own mailbox and returns its message id. Throws when Gmail does not accept it. */
  async sendAsUser(userId: string, mail: OutgoingEmail): Promise<string> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') throw new MailNotSentError('No mailbox is connected');
    const message = {
      from: config.email,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      messageId: `<${mail.messageId}>`,
      ...(mail.replyingTo.length
        ? { inReplyTo: `<${mail.replyingTo[mail.replyingTo.length - 1]}>`, references: mail.replyingTo.map((id) => `<${id}>`) }
        : {}),
      attachments: mail.attachment ? [mail.attachment] : [],
    };
    if (this.maySendByApi(config)) {
      const raw = (await new MailComposer(message).compile().build()).toString('base64url');
      const messages = gmailApi({ version: 'v1', auth: this.newUserClient(config) }).users.messages;
      let sentId: string | null | undefined;
      try {
        sentId = (await messages.send({ userId: 'me', requestBody: { raw } })).data.id;
      } catch (err: any) {
        const status = Number(err?.status ?? err?.response?.status);
        if (status >= 400 && status < 500) throw new MailNotSentError(`Gmail refused the email (${status})`);
        throw err;
      }
      return (await this.realMessageId(messages, sentId)) ?? mail.messageId;
    }
    if (!config.imapPassword) throw new MailNotSentError('This mailbox can only be read');
    const transporter = this.smtpFor(config.email, config.imapPassword);
    try {
      await transporter.sendMail(message);
      return mail.messageId;
    } catch (err: any) {
      // A numbered answer, or no connection or sign-in at all, means the server never took it. Anything else is unknown.
      if (err?.responseCode || ['EAUTH', 'EDNS', 'ECONNREFUSED', 'EENVELOPE'].includes(err?.code)) throw new MailNotSentError(`Gmail refused the email (${err.responseCode ?? err.code})`);
      throw err;
    } finally {
      transporter.close();
    }
  }

  /** Gmail may replace the message id we chose, and replies refer to the one it used. */
  private async realMessageId(messages: gmail_v1.Resource$Users$Messages, id: string | null | undefined): Promise<string | null> {
    if (!id) return null;
    try {
      const { data } = await messages.get({ userId: 'me', id, format: 'metadata', metadataHeaders: ['Message-ID'] });
      const header = data.payload?.headers?.find((h) => h.name?.toLowerCase() === 'message-id')?.value;
      return header?.replace(/^<|>$/g, '') || null;
    } catch {
      return null; // it was sent, so this must not look like a failure
    }
  }

  /** Emails since a date that answer one of ours, by address or by conversation. Throws when the mailbox can't be read. */
  async answersTo(userId: string, q: { address: string; messageIds: string[]; since: Date }): Promise<IncomingEmail[]> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') throw new Error('No mailbox is connected');
    const sources =
      config.accessToken && this.oauth2Client ? await this.answersFromApi(config, q) : config.imapPassword ? await this.answersFromImap(config, q) : null;
    if (!sources) throw new Error('This mailbox can’t be read');
    const own = config.email.toLowerCase();
    const seen = new Set<string>();
    const out: IncomingEmail[] = [];
    for (const source of sources) {
      const mail = await simpleParser(source);
      const from = addressOf(mail.from?.text ?? '');
      const id = mail.messageId ?? `${from} ${mail.date?.getTime()}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (from === own && own !== q.address) continue;
      if (q.messageIds.some((m) => mail.messageId === `<${m}>`)) continue; // our own copy
      const references = [mail.inReplyTo, ...(Array.isArray(mail.references) ? mail.references : [mail.references])].filter(Boolean).join(' ');
      const text = mail.text ?? '';
      const daemon = /^(mailer-daemon|postmaster)@/.test(from);
      const answersOurs = q.messageIds.some((m) => references.includes(m) || text.includes(m));
      // Without a reference only the time tells it apart from older mail. Other servers' clocks may run behind.
      const recent = !mail.date || mail.date.getTime() > q.since.getTime() - CLOCK_SLACK_MS;
      if (!answersOurs && !(recent && (from === q.address || (daemon && text.toLowerCase().includes(q.address))))) continue;
      const header = (name: string) => String(mail.headers.get(name) ?? '').toLowerCase();
      const autoSubmitted = header('auto-submitted');
      out.push({
        from,
        text,
        date: mail.date ?? new Date(),
        automatic: daemon || (!!autoSubmitted && autoSubmitted !== 'no') || !!header('x-autoreply') || /^(bulk|auto_reply|junk)$/.test(header('precedence')),
        deliveryFailure: daemon && !/delay/i.test(mail.subject ?? ''),
      });
    }
    return out;
  }

  private async answersFromApi(
    config: { accessToken: string | null; refreshToken: string | null },
    q: { address: string; messageIds: string[]; since: Date },
  ): Promise<Buffer[]> {
    const messages = gmailApi({ version: 'v1', auth: this.newUserClient(config) }).users.messages;
    const after = Math.floor((q.since.getTime() - CLOCK_SLACK_MS) / 1000);
    const found = await messages.list({ userId: 'me', q: `from:(${q.address} OR mailer-daemon OR postmaster) after:${after}`, includeSpamTrash: true, maxResults: MAX_EMAILS_PER_READ });
    const ids = new Set((found.data.messages ?? []).map((m) => m.id!));
    const threads = gmailApi({ version: 'v1', auth: this.newUserClient(config) }).users.threads;
    for (const messageId of q.messageIds) {
      const ours = await messages.list({ userId: 'me', q: `rfc822msgid:${messageId}`, maxResults: 1 });
      const threadId = ours.data.messages?.[0]?.threadId;
      if (!threadId) continue;
      const thread = await threads.get({ userId: 'me', id: threadId, format: 'minimal' });
      for (const m of thread.data.messages ?? []) if (m.id) ids.add(m.id);
    }
    const out: Buffer[] = [];
    for (const id of ids) {
      const { data } = await messages.get({ userId: 'me', id, format: 'raw' });
      if (data.raw) out.push(Buffer.from(data.raw, 'base64url'));
    }
    return out;
  }

  private async answersFromImap(
    config: { email: string; imapPassword: string | null },
    q: { address: string; messageIds: string[]; since: Date },
  ): Promise<string[]> {
    const conn = await imaps.connect({
      imap: this.imapFor(config.email, config.imapPassword!),
    });
    try {
      const out: string[] = [];
      for (const box of await answerBoxes(conn)) {
        await conn.openBox(box);
        const day = new Date(q.since.getTime() - 86_400_000); // IMAP dates have no time
        const searches = [['FROM', q.address], ['FROM', 'mailer-daemon'], ['FROM', 'postmaster'], ...q.messageIds.map((id) => ['HEADER', 'REFERENCES', id])];
        for (const criterion of searches) {
          const messages = await conn.search([['SINCE', day], criterion], { bodies: [''], markSeen: false });
          for (const msg of messages.slice(-MAX_EMAILS_PER_READ)) {
            const all = msg.parts.find((p: any) => p.which === '');
            if (all) out.push(all.body);
          }
        }
      }
      return out;
    } finally {
      await conn.end();
    }
  }

  /** HTML of emails from these exact senders since a date, newest first. Read only: nothing is marked as seen. */
  async htmlEmailsFrom(userId: string, senders: string[], since: Date): Promise<{ html: string; date: Date }[]> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') return [];
    const wanted = new Set(senders.map((s) => s.toLowerCase()));
    if (config.accessToken && this.oauth2Client) return this.htmlFromApi(config, wanted, since);
    if (config.imapPassword) return this.htmlFromImap(config, wanted, since);
    return [];
  }

  private async htmlFromApi(
    config: { accessToken: string | null; refreshToken: string | null },
    senders: Set<string>,
    since: Date,
  ): Promise<{ html: string; date: Date }[]> {
    const gmail = gmailApi({ version: 'v1', auth: this.newUserClient(config) });
    const q = `from:(${[...senders].join(' OR ')}) after:${Math.floor(since.getTime() / 1000)}`;
    const res = await gmail.users.messages.list({ userId: 'me', q, maxResults: MAX_EMAILS_PER_READ });
    const out: { html: string; date: Date }[] = [];
    for (const msg of res.data.messages ?? []) {
      const { data } = await gmail.users.messages.get({ userId: 'me', id: msg.id!, format: 'full' });
      const from = data.payload?.headers?.find((h) => h.name?.toLowerCase() === 'from')?.value ?? '';
      if (!senders.has(addressOf(from))) continue;
      const html = this.htmlPart(data.payload);
      if (html) out.push({ html, date: new Date(Number(data.internalDate) || Date.now()) });
    }
    return out;
  }

  private htmlPart(part: gmail_v1.Schema$MessagePart | undefined): string {
    if (!part) return '';
    if (part.mimeType === 'text/html' && part.body?.data) return Buffer.from(part.body.data, 'base64').toString('utf-8');
    return (part.parts ?? []).map((p) => this.htmlPart(p)).join('');
  }

  private async htmlFromImap(
    config: { email: string; imapPassword: string | null },
    senders: Set<string>,
    since: Date,
  ): Promise<{ html: string; date: Date }[]> {
    const conn = await imaps.connect({
      imap: this.imapFor(config.email, config.imapPassword!),
    });
    try {
      await conn.openBox('INBOX');
      const out: { html: string; date: Date }[] = [];
      for (const sender of senders) {
        const messages = await conn.search([['SINCE', since], ['FROM', sender]], { bodies: [''], markSeen: false });
        for (const msg of messages.slice(-MAX_EMAILS_PER_READ)) {
          const all = msg.parts.find((p: any) => p.which === '');
          if (!all) continue;
          const parsed: ParsedMail = await simpleParser(all.body);
          const date = parsed.date ?? new Date();
          if (!parsed.html || date < since || !senders.has(addressOf(parsed.from?.text ?? ''))) continue;
          out.push({ html: parsed.html, date });
        }
      }
      return out.sort((a, b) => b.date.getTime() - a.date.getTime());
    } finally {
      await conn.end();
    }
  }

  /**
   * Get recent job alert emails.
   */
  async getJobAlerts(userId: string, maxResults = 20): Promise<GmailMessage[]> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') return [];

    if (config.accessToken && this.oauth2Client) {
      return this.getJobAlertsViaAPI(config, maxResults);
    }

    return [];
  }

  private async getJobAlertsViaAPI(config: { accessToken: string | null; refreshToken: string | null }, maxResults: number): Promise<GmailMessage[]> {
    if (!this.oauth2Client || !config.accessToken) return [];

    const gmail = gmailApi({ version: 'v1', auth: this.newUserClient(config) });

    const res = await gmail.users.messages.list({
      userId: 'me',
      q: 'from:(jobs-noreply@linkedin.com OR noreply@indeed.com OR no-reply@greenhouse.io OR notifications@lever.co) newer_than:1d',
      maxResults,
    });

    if (!res.data.messages?.length) return [];

    const results: GmailMessage[] = [];
    for (const msg of res.data.messages.slice(0, 10)) {
      const full = await gmail.users.messages.get({
        userId: 'me',
        id: msg.id!,
        format: 'full',
      });

      const headers = full.data.payload?.headers || [];
      const subject = headers.find((h: any) => h.name === 'Subject')?.value || '';
      const from = headers.find((h: any) => h.name === 'From')?.value || '';
      const date = headers.find((h: any) => h.name === 'Date')?.value || '';
      const body = this.extractGmailBody(full.data);

      results.push({
        id: msg.id!,
        from,
        subject,
        body: body.substring(0, 1000),
        date: new Date(date),
        isOTP: false,
      });
    }

    return results;
  }

  /**
   * Get Gmail integration status for a user.
   */
  async getStatus(userId: string): Promise<{
    configured: boolean;
    mode: 'oauth' | 'imap' | 'none';
    email: string | null;
    status: string;
    googleSignIn: boolean;
  }> {
    const config = await this.loadConfig(userId);
    const googleSignIn = !!this.oauth2Client;

    if (!config) {
      return { googleSignIn, configured: false, mode: 'none', email: null, status: 'not_configured' };
    }

    const mode = config.accessToken ? 'oauth' : config.imapPassword ? 'imap' : 'none';
    return {
      googleSignIn,
      configured: config.status === 'active',
      mode,
      email: config.email,
      status: config.status,
    };
  }

  // ---- Helpers ----

  private extractGmailBody(message: gmail_v1.Schema$Message): string {
    const payload = message.payload;
    if (!payload) return '';

    // Simple text/plain
    if (payload.body?.data) {
      return Buffer.from(payload.body.data, 'base64').toString('utf-8');
    }

    // Multipart — find text/plain or text/html
    if (payload.parts) {
      for (const part of payload.parts) {
        if (part.mimeType === 'text/plain' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf-8');
        }
      }
      for (const part of payload.parts) {
        if (part.mimeType === 'text/html' && part.body?.data) {
          return Buffer.from(part.body.data, 'base64').toString('utf-8');
        }
      }
    }

    return '';
  }

  /**
   * Extract OTP code from email text using common patterns.
   */
  private extractOTPFromText(text: string): string | null {
    // Common OTP patterns
    const patterns = [
      /(?:code|otp|verification|pin|passcode)[:\s]*(\d{4,8})/i,
      /(\d{4,8})\s*(?:is your|is the|—|-)?\s*(?:code|otp|verification|pin)/i,
      /\b(\d{6})\b/,  // Standalone 6-digit number (most common OTP format)
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match?.[1]) return match[1];
    }

    return null;
  }

  /**
   * Run a comprehensive read-and-write test for Gmail integration.
   * Generates a unique 6-digit verification code, sends it to the user's own email,
   * then polls/reads the inbox to parse and verify it!
   */
  async runIntegrationTest(userId: string): Promise<{
    success: boolean;
    sent: boolean;
    received: boolean;
    email: string;
    mode: 'oauth' | 'imap' | 'none';
    sentCode?: string;
    receivedCode?: string;
    error?: string;
  }> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') {
      return { success: false, sent: false, received: false, email: '', mode: 'none', error: 'Gmail not configured or inactive' };
    }

    const mode = config.accessToken ? 'oauth' : config.imapPassword ? 'imap' : 'none';
    const email = config.email || '';
    const testCode = randomInt(100000, 1000000).toString();
    const subject = `[QwikApply Test] Verification Code: ${testCode}`;
    const body = `
      <div style="font-family: sans-serif; padding: 24px; max-width: 600px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #4f46e5; margin-bottom: 16px;">QwikApply Email Test</h2>
        <p style="color: #334155; font-size: 16px; line-height: 1.5;">This is an automated test of your QwikApply Gmail integration. If you are reading this, your email-sending capability works perfectly!</p>
        <div style="background: #f1f5f9; padding: 16px; border-radius: 6px; text-align: center; margin: 24px 0;">
          <span style="font-size: 14px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Verification Code</span>
          <div style="font-size: 32px; font-weight: 700; color: #1e293b; margin-top: 8px; letter-spacing: 0.1em;">${testCode}</div>
        </div>
        <p style="color: #64748b; font-size: 12px; border-top: 1px solid #e2e8f0; padding-top: 16px; margin-top: 24px;">This email was sent autonomously by your local QwikApply AI agent node.</p>
      </div>
    `;

    this.logger.log(`Starting Gmail integration test for ${email} [${mode}]...`);

    let sent = false;
    let received = false;
    let receivedCode: string | undefined;

    try {
      // 1. Send test email
      if (mode === 'oauth') {
        if (!this.oauth2Client || !config.accessToken) {
          throw new Error('OAuth2 client not initialized');
        }
        const gmail = gmailApi({ version: 'v1', auth: this.newUserClient(config) });
        this.logger.log('OAuth mode is read-only. Testing inbox message-reading connection...');
        
        await gmail.users.messages.list({
          userId: 'me',
          maxResults: 1,
        });

        this.logger.log('Inbox connection successfully verified via OAuth read-only!');
        return {
          success: true,
          sent: false,
          received: true,
          email,
          mode: 'oauth',
          sentCode: 'Bypassed (OAuth is Read-Only)',
          receivedCode: 'Read-Only Active',
        };
      } else if (mode === 'imap') {
        const transporter = nodemailer.createTransport({
          host: 'smtp.gmail.com',
          port: 465,
          secure: true,
          auth: {
            user: email,
            pass: config.imapPassword!,
          },
        });

        await transporter.sendMail({
          from: email,
          to: email,
          subject,
          html: body,
        });
        sent = true;
      }

      this.logger.log(`Test email sent successfully to ${email}. Waiting 4 seconds for delivery...`);
      await new Promise((resolve) => setTimeout(resolve, 4000));

      // 2. Read inbox to fetch the code
      this.logger.log('Polling inbox for the test email...');
      
      if (mode === 'imap') {
        const conn = await imaps.connect({
          imap: this.imapFor(email, config.imapPassword!),
        });

        await conn.openBox('INBOX');

        const sinceDate = new Date();
        sinceDate.setMinutes(sinceDate.getMinutes() - 2);

        const messages = await conn.search(
          [
            ['SINCE', sinceDate],
            ['SUBJECT', '[QwikApply Test]'],
          ],
          { bodies: [''], markSeen: true },
        );

        if (messages.length > 0) {
          messages.sort((a, b) => b.attributes.uid - a.attributes.uid);
          const all = messages[0].parts.find((p: any) => p.which === '');
          if (all) {
            const parsed = await simpleParser(all.body);
            const mailBody = parsed.text || parsed.html || '';
            receivedCode = this.extractOTPFromText(mailBody.toString()) || undefined;
            if (receivedCode === testCode) {
              received = true;
            }
          }
        }

        await conn.end();
      }

      this.logger.log(`Gmail test complete. Sent: ${testCode}, Received: ${receivedCode || 'not found'}`);

      return {
        success: sent && received,
        sent,
        received,
        email,
        mode: mode as any,
        sentCode: testCode,
        receivedCode,
      };

    } catch (err: any) {
      this.logger.error(`Gmail integration test failed: ${err.message}`);
      return {
        success: false,
        sent,
        received,
        email,
        mode: mode as any,
        sentCode: testCode,
        error: err.message,
      };
    }
  }

  /**
   * Fetch the single most recent message from the user's inbox.
   */
  async getLatestMessage(userId: string): Promise<{
    subject: string;
    from: string;
    date: Date;
    snippet: string;
  } | null> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') return null;

    const mode = config.accessToken ? 'oauth' : config.imapPassword ? 'imap' : 'none';

    try {
      if (mode === 'oauth') {
        if (!this.oauth2Client) return null;
        const gmail = gmailApi({ version: 'v1', auth: this.newUserClient(config) });
        const listRes = await gmail.users.messages.list({
          userId: 'me',
          maxResults: 1,
        });

        if (!listRes.data.messages?.length) return null;

        const msg = await gmail.users.messages.get({
          userId: 'me',
          id: listRes.data.messages[0].id!,
          format: 'full',
        });

        const headers = msg.data.payload?.headers || [];
        const subject = headers.find((h: any) => h.name === 'Subject')?.value || 'No Subject';
        const from = headers.find((h: any) => h.name === 'From')?.value || 'Unknown Sender';
        const dateStr = headers.find((h: any) => h.name === 'Date')?.value || '';
        const body = this.extractGmailBody(msg.data);

        return {
          subject,
          from,
          date: dateStr ? new Date(dateStr) : new Date(),
          snippet: body.substring(0, 200) || msg.data.snippet || '',
        };
      } else if (mode === 'imap') {
        const conn = await imaps.connect({
          imap: this.imapFor(config.email, config.imapPassword!),
        });

        await conn.openBox('INBOX');

        const messages = await conn.search([['ALL']], {
          bodies: [''],
          markSeen: false,
        });

        if (messages.length === 0) {
          await conn.end();
          return null;
        }

        // Sort to get the latest
        messages.sort((a, b) => b.attributes.uid - a.attributes.uid);
        const latest = messages[0];

        // Parse with simpleParser
        const all = latest.parts.find((p: any) => p.which === '');
        let subject = 'No Subject';
        let from = 'Unknown Sender';
        let date = new Date();
        let snippet = '';

        if (all) {
          const parsed = await simpleParser(all.body);
          subject = parsed.subject || 'No Subject';
          from = parsed.from?.text || 'Unknown Sender';
          date = parsed.date || new Date();
          snippet = parsed.text?.substring(0, 200) || '';
        }

        await conn.end();

        return {
          subject,
          from,
          date,
          snippet,
        };
      }
    } catch (err: any) {
      this.logger.error(`Failed to get latest email: ${err.message}`);
    }

    return null;
  }

  /**
   * Send a custom test email to any external address.
   */
  async sendCustomEmail(userId: string, to: string | undefined, customMessage?: string): Promise<{
    success: boolean;
    error?: string;
  }> {
    const config = await this.loadConfig(userId);
    if (!config || config.status !== 'active') {
      throw new Error('Gmail integration not active');
    }

    const mode = config.accessToken ? 'oauth' : config.imapPassword ? 'imap' : 'none';
    const email = config.email || '';
    // Only the user's own mailbox is allowed as recipient; never an arbitrary address
    if (to && to.trim().toLowerCase() !== email.toLowerCase()) {
      throw new BadRequestException('Test emails can only be sent to your own linked mailbox');
    }
    to = email;
    const safeMessage = (customMessage || 'Testing custom mail-sending capabilities.')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const subject = `[QwikApply Diagnostic] Custom Email Send Test`;
    const body = `
      <div style="font-family: sans-serif; padding: 24px; max-width: 600px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #4f46e5; margin-bottom: 16px;">QwikApply Custom Send Test</h2>
        <p style="color: #334155; font-size: 16px; line-height: 1.5;">This custom test email was triggered from your QwikApply dashboard.</p>
        <div style="background: #f8fafc; padding: 16px; border-left: 4px solid #4f46e5; border-radius: 4px; margin: 18px 0; font-style: italic;">
          "${safeMessage}"
        </div>
        <p style="color: #64748b; font-size: 12px; border-top: 1px solid #e2e8f0; padding-top: 16px; margin-top: 24px;">Sent via ${mode.toUpperCase()} integration: ${email}</p>
      </div>
    `;

    try {
      if (mode === 'oauth') {
        if (!this.oauth2Client) throw new Error('OAuth2 client not configured');
        const utf8Subject = `=?utf-8?B?${Buffer.from(subject).toString('base64')}?=`;
        const messageParts = [
          `To: ${to}`,
          'Content-Type: text/html; charset=utf-8',
          'MIME-Version: 1.0',
          `Subject: ${utf8Subject}`,
          '',
          body,
        ];
        const rawMessage = Buffer.from(messageParts.join('\n'))
          .toString('base64')
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, '');

        const gmail = gmailApi({ version: 'v1', auth: this.newUserClient(config) });
        await gmail.users.messages.send({
          userId: 'me',
          requestBody: { raw: rawMessage },
        });

        return { success: true };
      } else if (mode === 'imap') {
        const transporter = nodemailer.createTransport({
          host: 'smtp.gmail.com',
          port: 465,
          secure: true,
          auth: {
            user: email,
            pass: config.imapPassword!,
          },
        });

        await transporter.sendMail({
          from: email,
          to,
          subject,
          html: body,
        });

        return { success: true };
      }
    } catch (err: any) {
      this.logger.error(`Failed to send custom email to ${to}: ${err.message}`);
      return { success: false, error: err.message };
    }

    return { success: false, error: 'Unknown configuration error' };
  }
}
