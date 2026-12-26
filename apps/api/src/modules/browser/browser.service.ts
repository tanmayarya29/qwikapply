import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { PrismaService } from '../prisma/prisma.service';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { armFileChooser as armChooser, installDeepQuery as installDeep, setChooserResume } from './browser-guards';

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

const VIEWPORT = { width: 1440, height: 900 };

/**
 * BrowserService: a pool of ordinary Playwright browser contexts, one per user.
 *
 * The browser says what it is. It keeps its own user agent, time zone and automation flag (navigator.webdriver), so a
 * site can tell that a program is filling the form. Nothing here may hide that: a site that refuses gets the
 * application handed to the user instead.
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
      this.logger.log('Launching browser...');
      // Headless by default (servers). Set BROWSER_HEADLESS=false locally to watch runs.
      const headless = this.config.get<string>('BROWSER_HEADLESS') !== 'false';
      this.browser = await chromium.launch({
        headless,
        slowMo: headless ? 0 : 100, // slow down only when someone is watching
        args: ['--no-sandbox'],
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
    const context = await browser.newContext({
      viewport: VIEWPORT,
      locale: 'en-US',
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

        await this.prisma.browserSession.upsert({
          where: { platformAccountId: accountId },
          update: { cookiesEncrypted: encrypted, fingerprintJson: {}, lastUsed: new Date() },
          create: {
            platformAccountId: accountId,
            cookiesEncrypted: encrypted,
            fingerprintJson: {},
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

  /** Waits for a page to catch up between two steps. */
  async pause(ms = 1500): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Types into a field key by key, because some forms only react to key presses. */
  async typeInto(page: Page, selector: string, text: string): Promise<void> {
    await this.clickOn(page, selector);
    await page.fill(selector, '');
    await page.locator(selector).first().pressSequentially(text, { delay: 25 });
  }

  /** Scrolls to an element and clicks it. */
  async clickOn(page: Page, selector: string): Promise<void> {
    try {
      const element = page.locator(selector).first();
      await element.scrollIntoViewIfNeeded();
      await element.click();
    } catch {
      this.logger.warn(`Click failed for selector: ${selector}. Falling back to direct click.`);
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
