import { Injectable, Logger } from '@nestjs/common';
import type { Page } from 'playwright';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { TelegramPicturesService } from '../telegram-inbox/telegram-pictures.service';
import { anotherCaptcha, captchaPicture, enterCaptchaAnswer, loadedCaptcha, readCaptcha } from './captcha-page';
import { detectCaptchaChallenge } from './page-checks';

/**
 * How long a form stays open for each picture, and for all of them together. An unanswered hCaptcha or reCAPTCHA closes
 * by itself after 120 seconds (measured on their demo pages, 26 December 2026).
 */
export const PICTURE_WAIT_MS = 115_000;
export const CHECK_WAIT_MS = 8 * 60_000;
const LOOK_EVERY_MS = 1_000;
/** Sites that don't trust this browser go on asking whatever the answer is. After this many answers we stop. */
export const MOST_ANSWERS = 3;
/** With the pictures that replace pressed squares, and the ones the user asked to change. */
const MOST_PICTURES = 8;

type Seen = Pick<CheckRecord, 'vendor' | 'shapes' | 'pictures' | 'answers' | 'answerSeconds'>;
export function checkVendor(page: Page): string {
  let urls = '';
  try {
    urls = page.frames().map((f) => f.url()).join(' ');
  } catch {
    return 'other'; // measuring never gets in the way of the check itself
  }
  return /hcaptcha\.com\/captcha/i.test(urls) ? 'hcaptcha' : /recaptcha\/(api2|enterprise)\/bframe/i.test(urls) ? 'recaptcha' : /challenges\.cloudflare\.com/i.test(urls) ? 'turnstile' : 'other';
}

/** passed: the user's answers were accepted. refused: the site asked again after each of them. Any other result leaves the check on the form, unanswered. */
export type HumanCheckResult = 'passed' | 'cannot_ask' | 'busy' | 'no_picture' | 'timed_out' | 'expired' | 'stopped' | 'refused';

/** How one check went, to measure it. Never what was picked. */
export interface CheckRecord { via: 'telegram'; vendor: string; shapes: string[]; pictures: number; answers: number; answerSeconds: number[]; seconds: number; result: HumanCheckResult }

/**
 * Keeps a form open at its CAPTCHA while the user answers it from a picture on Telegram. Every answer is the user's own.
 * A user is asked about one form at a time; other applications go on meanwhile.
 */
@Injectable()
export class HumanCheckService {
  private readonly logger = new Logger('HumanCheck');

  constructor(
    private readonly pictures: TelegramPicturesService,
    private readonly ephemeral: EphemeralStoreService,
  ) {}

  async ask(page: Page, who: { userId: string; applicationId: string; label: string; record?: (r: CheckRecord) => Promise<unknown> }, budgetMs = Infinity): Promise<HumanCheckResult> {
    const total = Math.min(CHECK_WAIT_MS, budgetMs);
    const chat = total >= 60_000 ? await this.pictures.chatOf(who.userId) : null;
    if (!chat) return 'cannot_ask';
    const lock = `captcha-chat:${who.userId}`;
    if (!(await this.ephemeral.acquireLock(lock, Math.ceil(CHECK_WAIT_MS / 1000) + 60))) return 'busy';
    let result: HumanCheckResult = 'no_picture';
    const began = Date.now();
    const seen: Seen = { vendor: checkVendor(page), shapes: [], pictures: 0, answers: 0, answerSeconds: [] };
    try {
      result = await this.rounds(page, who, chat, Date.now() + total, seen);
    } catch (err: any) {
      this.logger.warn(`Could not pass on the check for ${who.applicationId}: ${String(err?.message ?? err).split('\n')[0].slice(0, 160)}`);
    } finally {
      await this.pictures.close(who.userId, chat.chatId, result === 'passed' ? `${who.label}\n\nThe check is done. We’re finishing the application now.` : undefined).catch(() => undefined);
      await this.ephemeral.releaseLock(lock);
      await who.record?.({ via: 'telegram', ...seen, seconds: Math.round((Date.now() - began) / 1000), result }).catch(() => undefined);
    }
    return result;
  }

  private async rounds(page: Page, who: { userId: string; applicationId: string; label: string }, chat: { chatId: string; timezone: string }, end: number, seen: Seen): Promise<HumanCheckResult> {
    let note: string | undefined;
    let answered = false;
    let answers = 0;
    for (let pictures = 0; ; pictures++) {
      const view = await loadedCaptcha(page);
      if (!view) return answered ? 'passed' : 'expired';
      if (answers >= MOST_ANSWERS || pictures >= MOST_PICTURES) return 'refused';
      if (view.kind === 'unsupported') {
        this.logger.warn(`No picture for ${who.applicationId}: the check says "${view.prompt.slice(0, 120)}"`);
        return 'no_picture';
      }
      const png = await captchaPicture(page);
      if (!png) return 'no_picture';
      const until = Math.min(end, Date.now() + PICTURE_WAIT_MS);
      await this.pictures.show(who.userId, chat, png, { applicationId: who.applicationId, label: who.label, kind: view.kind, prompt: view.prompt, columns: view.columns, count: view.count, picked: view.picked, until: new Date(until), note });

      seen.pictures++;
      if (!seen.shapes.includes(view.kind)) seen.shapes.push(view.kind);
      const shownAt = Date.now();
      const answer = await this.wait(page, who.applicationId, view.prompt, until);
      // Without this a check that failed can't be told from one nobody saw. Never what was picked.
      this.logger.log(`Check for ${who.applicationId}: ${view.kind} picture ${pictures + 1}, ${answer === null ? 'no answer in time' : typeof answer === 'string' ? answer : answer.do}`);
      if (answer === 'gone') return 'expired';
      if (answer === null) return 'timed_out';
      if (answer === 'changed') {
        note = 'The site changed its question. Here is the new one.';
        continue;
      }
      if (answer.do === 'stop') return 'stopped';
      if (answer.do === 'another') {
        await anotherCaptcha(page);
        await page.waitForTimeout(1_000);
        note = undefined;
        continue;
      }
      const answeredAt = Date.now();
      const sent = await enterCaptchaAnswer(page, answer);
      answered = sent;
      note = 'New pictures came in. Press any that still fit, then Done.';
      if (!sent) continue;
      answers++;
      seen.answers++;
      seen.answerSeconds.push(Math.round((answeredAt - shownAt) / 1000));
      note = 'The site wants one more.';
      if (await this.closes(page)) return 'passed';
    }
  }

  private async wait(page: Page, applicationId: string, prompt: string, until: number) {
    let look = 0;
    while (Date.now() < until) {
      const answer = await this.pictures.take(applicationId);
      if (answer) return answer;
      await page.waitForTimeout(LOOK_EVERY_MS);
      if (++look % 3) continue;
      const now = await readCaptcha(page);
      if (!now) return 'gone' as const;
      if (now.prompt !== prompt) return 'changed' as const;
    }
    return null;
  }

  /** The check goes away once the site accepts the answer. */
  private async closes(page: Page): Promise<boolean> {
    for (let i = 0; i < 6; i++) {
      await page.waitForTimeout(1_000);
      if (!(await detectCaptchaChallenge(page))) return true;
    }
    return false;
  }
}
