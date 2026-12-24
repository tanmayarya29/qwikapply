/**
 * Object-key shapes. The retention job (modules/retention) parses screenshot keys as
 * screenshots/<userId>/<applicationId>/<file>, so this shape must not change.
 */
export const SCREENSHOT_ROOT = 'screenshots';

/** Prefix that lists every screenshot of one application. */
export const screenshotPrefix = (userId: string, applicationId: string): string =>
  `${SCREENSHOT_ROOT}/${userId}/${applicationId}/`;

/** screenshots/<userId>/<applicationId>/<timestamp>.png (ISO time with ':' and '.' made key-safe). */
export const screenshotKey = (userId: string, applicationId: string, at: Date = new Date()): string =>
  `${screenshotPrefix(userId, applicationId)}${at.toISOString().replace(/[:.]/g, '-')}.png`;
