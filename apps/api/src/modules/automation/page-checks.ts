import type { Page } from 'playwright';

/** Platforms whose apply flow needs the user's own logged-in browser session (handled by the extension). */
export const EXTENSION_PLATFORMS = ['linkedin', 'workday', 'indeed', 'smartrecruiters', 'instahyre', 'naukri', 'foundit'];

const EXTENSION_HOST_RE = /(^|\.)(linkedin\.com|indeed\.com|myworkdayjobs\.com|myworkdaysite\.com|smartrecruiters\.com|instahyre\.com|naukri\.com|foundit\.in)$/i;

/** True when this job can only be applied to from the user's own session (never from the server). */
export function requiresUserSession(platform: string | null | undefined, url: string | null | undefined): boolean {
  if (platform && EXTENSION_PLATFORMS.includes(platform.trim().toLowerCase())) return true;
  try {
    return !!url && EXTENSION_HOST_RE.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Where the services that check for humans serve their challenge from. */
export const CHALLENGE_SRC =
  'recaptcha/(api2|enterprise)/bframe|hcaptcha[.]com/captcha|challenges[.]cloudflare[.]com|captcha-delivery[.]com|arkoselabs|funcaptcha';

/**
 * True when a captcha CHALLENGE is visibly on screen. The invisible-reCAPTCHA badge and the hidden
 * challenge frame that reCAPTCHA keeps in the DOM do not count; we never solve a challenge.
 */
export async function detectCaptchaChallenge(page: Page): Promise<boolean> {
  try {
    return await page.evaluate((src) => {
      const challenge = new RegExp(src, 'i');
      const onScreen = (el: Element) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 100 && r.height >= 100 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight * 3;
      };
      return Array.from(document.querySelectorAll('iframe')).some(
        (f) => challenge.test(f.getAttribute('src') ?? '') && onScreen(f),
      );
    }, CHALLENGE_SRC);
  } catch {
    return false;
  }
}

/** True when the page is demanding a login (a visible password field). */
export async function detectLoginWall(page: Page): Promise<boolean> {
  try {
    return await page.evaluate(() =>
      Array.from(document.querySelectorAll('input[type="password"]')).some((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      }),
    );
  } catch {
    return false;
  }
}
