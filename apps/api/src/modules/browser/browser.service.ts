import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chromium, Browser, BrowserContext, Page } from 'patchright';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import * as crypto from 'crypto';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { armFileChooser as armChooser, installDeepQuery as installDeep, setChooserResume } from './browser-guards';

/**
 * Fingerprint profile for human-like browser behavior.
 */
interface BrowserFingerprint {
  viewport: { width: number; height: number };
  userAgent: string;
  locale: string;
  timezone: string;
  colorScheme: 'light' | 'dark';
}

/**
 * Managed browser context tied to a platform account.
 */
interface ManagedContext {
  context: BrowserContext;
  platformAccountId: string;
  platform: string;
  lastUsed: Date;
  pageCount: number;
  /** PlatformAccount ids whose saved cookies were restored into / are persisted from this context. */
  sessionAccountIds: Set<string>;
}

/** Contexts unused for this long are closed (sessions saved first). */
const IDLE_CONTEXT_TTL_MS = 30 * 60 * 1000;
const IDLE_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

// Common viewport sizes (real device distributions)
const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1536, height: 864 },
  { width: 1366, height: 768 },
  { width: 1680, height: 1050 },
  { width: 2560, height: 1440 },
];

// Common user agents (updated Chrome versions)
const USER_AGENTS = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
];

const TIMEZONES = ['America/New_York', 'America/Chicago', 'America/Los_Angeles', 'America/Denver'];

/**
 * BrowserService — manages a pool of stealth browser contexts.
 *
 * Uses Patchright (undetectable Playwright fork) with:
 * - Fingerprint rotation per account
 * - Cookie/session persistence (encrypted)
 * - Human-like delays and mouse movements
 * - Automatic cleanup of idle contexts
 */
@Injectable()
export class BrowserService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BrowserService.name);
  private browser: Browser | null = null;
  private contexts = new Map<string, ManagedContext>();
  private idleTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly crypto: EncryptionService,
  ) {}

  onModuleInit() {
    this.idleTimer = setInterval(() => {
      this.evictIdleContexts().catch((err) => this.logger.warn(`Idle eviction failed: ${err.message}`));
    }, IDLE_SWEEP_INTERVAL_MS);
    this.idleTimer.unref?.();
  }

  /** Closes contexts that have not been used for IDLE_CONTEXT_TTL_MS. */
  async evictIdleContexts(now = Date.now()): Promise<number> {
    let evicted = 0;
    for (const [key, managed] of [...this.contexts]) {
      if (now - managed.lastUsed.getTime() < IDLE_CONTEXT_TTL_MS) continue;
      // Never evict a context that still has open pages (a run is using it).
      try {
        if (managed.context.pages().length > 0) continue;
      } catch {
        // context already dead: fall through and drop it
      }
      try {
        await this.closeContext(key);
        evicted++;
        this.logger.log(`Evicted idle browser context ${key.substring(0, 12)}`);
      } catch (err: any) {
        this.logger.warn(`Failed to evict context ${key}: ${err.message}`);
        this.contexts.delete(key);
      }
    }
    return evicted;
  }

  async onModuleDestroy() {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    await this.closeAll(true); // Skip saving sessions on shutdown to release port faster
  }

  /**
   * Ensure the browser is launched.
   */
  private async ensureBrowser(): Promise<Browser> {
    if (!this.browser || !this.browser.isConnected()) {
      this.logger.log('Launching stealth browser...');
      // Headless by default (servers). Set BROWSER_HEADLESS=false locally to watch runs.
      const headless = this.config.get<string>('BROWSER_HEADLESS') !== 'false';
      this.browser = await chromium.launch({
        headless,
        slowMo: headless ? 0 : 100, // slow down only when someone is watching
        args: [
          '--disable-blink-features=AutomationControlled',
          '--disable-features=IsolateOrigins,site-per-process',
          '--no-sandbox',
        ],
      });
      this.logger.log('Browser launched');
    }
    return this.browser;
  }

  /**
   * Renders self-contained HTML to a PDF (real, selectable text) in a throwaway context.
   * JavaScript and network access are not needed for our templates, so the page is locked down.
   */
  async renderPdf(html: string): Promise<Buffer> {
    const browser = await this.ensureBrowser();
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: 'load', timeout: 15_000 });
      return await page.pdf({ format: 'Letter', printBackground: false, preferCSSPageSize: true });
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  /**
   * Generate a consistent fingerprint for a platform account.
   * Uses the account ID as seed so the same account always gets the same fingerprint.
   */
  private generateFingerprint(accountId: string): BrowserFingerprint {
    const hash = crypto.createHash('md5').update(accountId).digest();
    const idx = (byte: number, arr: any[]) => arr[byte % arr.length];

    return {
      viewport: idx(hash[0], VIEWPORTS),
      userAgent: idx(hash[1], USER_AGENTS),
      locale: 'en-US',
      timezone: idx(hash[2], TIMEZONES),
      colorScheme: hash[3] % 2 === 0 ? 'light' : 'dark',
    };
  }

  /**
   * Get or create a browser context for a platform account.
   * Restores cookies if available.
   */
  async getContext(contextKey: string, platform: string, sessionAccountId?: string): Promise<BrowserContext> {
    // Return existing context if available
    const existing = this.contexts.get(contextKey);
    if (existing) {
      existing.lastUsed = new Date();
      this.armFileChooser(existing.context);
      await this.installDeepQuery(existing.context);
      if (sessionAccountId && !existing.sessionAccountIds.has(sessionAccountId)) {
        existing.sessionAccountIds.add(sessionAccountId);
        await this.restoreSession(existing.context, sessionAccountId);
      }
      return existing.context;
    }

    const browser = await this.ensureBrowser();
    const fingerprint = this.generateFingerprint(contextKey);

    // Create new context with fingerprint
    const context = await browser.newContext({
      viewport: fingerprint.viewport,
      userAgent: fingerprint.userAgent,
      locale: fingerprint.locale,
      timezoneId: fingerprint.timezone,
      colorScheme: fingerprint.colorScheme,
      // Stealth options
      bypassCSP: true,
      ignoreHTTPSErrors: true,
    });

    this.armFileChooser(context);
    await this.installDeepQuery(context);

    const sessionAccountIds = new Set<string>();
    // Restore cookies if we have a saved session (keyed by the PlatformAccount, if any)
    await this.restoreSession(context, sessionAccountId ?? contextKey);
    if (sessionAccountId) sessionAccountIds.add(sessionAccountId);

    // Store managed context
    this.contexts.set(contextKey, {
      context,
      platformAccountId: contextKey,
      platform,
      lastUsed: new Date(),
      pageCount: 0,
      sessionAccountIds,
    });

    this.logger.log(`Context created for ${platform} (${contextKey.substring(0, 12)}...)`);
    return context;
  }

  /**
   * Answer native file choosers on all current/future pages of the context (resume path if one is set via
   * setChooserResume, otherwise no files) so a stray Browse click can never hang on an OS dialog. Idempotent.
   */
  armFileChooser(context: BrowserContext): void {
    armChooser(context);
  }

  /** Installs window.__qaDeep (open-shadow-root-piercing query helper) in the context. Idempotent. */
  async installDeepQuery(context: BrowserContext): Promise<void> {
    await installDeep(context);
  }

  /** Per-context resume path supplied to the file-chooser guard; call with null to clear. */
  setChooserResume(context: BrowserContext, filePath: string | null): void {
    setChooserResume(context, filePath);
  }

  /**
   * Get a new page from a managed context.
   * `contextKey` identifies the context (apply runs use `user:${userId}`); `sessionAccountId` is the
   * PlatformAccount whose saved cookies should be restored/persisted.
   */
  async getPage(contextKey: string, platform: string, sessionAccountId?: string): Promise<Page> {
    const context = await this.getContext(contextKey, platform, sessionAccountId);
    const page = await context.newPage();

    const managed = this.contexts.get(contextKey);
    if (managed) managed.pageCount++;

    return page;
  }

  /**
   * Save the current session (cookies) for later reuse.
   */
  async saveSession(contextKey: string, sessionAccountId?: string): Promise<void> {
    const managed = this.contexts.get(contextKey);
    if (!managed) return;

    const targets = sessionAccountId
      ? [sessionAccountId]
      : managed.sessionAccountIds.size > 0
        ? [...managed.sessionAccountIds]
        : [contextKey];

    let encrypted: string;
    try {
      encrypted = this.encrypt(JSON.stringify(await managed.context.cookies()));
    } catch (err: any) {
      this.logger.error(`Failed to read cookies: ${err.message}`);
      return;
    }

    for (const accountId of targets) {
      try {
        // Only persist for real PlatformAccounts (FK on BrowserSession)
        const accountExists = await this.prisma.platformAccount.findUnique({ where: { id: accountId } });
        if (!accountExists) continue;

        const fingerprint = this.generateFingerprint(contextKey) as unknown as Prisma.InputJsonValue;
        await this.prisma.browserSession.upsert({
          where: { platformAccountId: accountId },
          update: { cookiesEncrypted: encrypted, fingerprintJson: fingerprint, lastUsed: new Date() },
          create: {
            platformAccountId: accountId,
            cookiesEncrypted: encrypted,
            fingerprintJson: fingerprint,
            lastUsed: new Date(),
          },
        });
        this.logger.debug(`Session saved for ${accountId.substring(0, 8)}...`);
      } catch (err: any) {
        this.logger.error(`Failed to save session: ${err.message}`);
      }
    }
  }

  /**
   * Restore cookies from a saved session.
   */
  private async restoreSession(context: BrowserContext, platformAccountId: string): Promise<void> {
    try {
      const session = await this.prisma.browserSession.findUnique({
        where: { platformAccountId },
      });

      if (!session) return;

      const cookieJson = this.decrypt(session.cookiesEncrypted);
      const cookies = JSON.parse(cookieJson);
      await context.addCookies(cookies);

      this.logger.debug(`Session restored for ${platformAccountId.substring(0, 8)}...`);
    } catch (err: any) {
      this.logger.warn(`Failed to restore session: ${err.message}`);
    }
  }

  /**
   * Human-like delay between actions.
   */
  async humanDelay(minMs = 800, maxMs = 2500): Promise<void> {
    const delay = minMs + Math.random() * (maxMs - minMs);
    await new Promise(resolve => setTimeout(resolve, delay));
  }

  /**
   * Human-like typing into a field.
   */
  async humanType(page: Page, selector: string, text: string): Promise<void> {
    await this.humanClick(page, selector);
    await this.humanDelay(200, 500);

    // Clear existing content
    await page.fill(selector, '');
    await this.humanDelay(100, 300);

    // Type character by character with variable speed
    for (const char of text) {
      await page.keyboard.type(char, { delay: 50 + Math.random() * 120 });
    }
  }

  /**
   * Human-like click on an element.
   */
  async humanClick(page: Page, selector: string): Promise<void> {
    try {
      const element = page.locator(selector).first();
      await element.scrollIntoViewIfNeeded();
      await this.humanDelay(300, 800);
      await element.click();
    } catch (e) {
      this.logger.warn(`Human click failed for selector: ${selector}. Falling back to direct click.`);
      await page.click(selector, { force: true });
    }
  }

  /**
   * Close a specific context and save its session.
   */
  async closeContext(platformAccountId: string): Promise<void> {
    await this.saveSession(platformAccountId);
    const managed = this.contexts.get(platformAccountId);
    if (managed) {
      await managed.context.close();
      this.contexts.delete(platformAccountId);
    }
  }

  /**
   * Close all contexts and the browser.
   */
  async closeAll(skipSave = false): Promise<void> {
    if (!skipSave) {
      for (const [id] of this.contexts) {
        try {
          await this.saveSession(id);
        } catch (e: any) {
          this.logger.warn(`Failed to save session for ${id} on shutdown: ${e.message}`);
        }
      }
    }
    for (const [, managed] of this.contexts) {
      try {
        await managed.context.close();
      } catch (e) {
        // Ignore errors on shutdown
      }
    }
    this.contexts.clear();

    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
    this.logger.log('All browser contexts closed');
  }

  // ---- Encryption helpers (delegated to the shared AES-256-GCM EncryptionService) ----

  private encrypt(plaintext: string): string {
    return this.crypto.encrypt(plaintext);
  }

  /** Sessions saved in the legacy format fail here and are simply not restored (re-login). */
  private decrypt(ciphertext: string): string {
    return this.crypto.decrypt(ciphertext);
  }
}
