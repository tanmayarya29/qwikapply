import { afterAll, describe, expect, it } from 'vitest';
import { BrowserService } from './browser.service';

/** The browser that fills applications must not hide that a program drives it. */
describe('BrowserService (browser)', () => {
  const prisma: any = { browserSession: { findUnique: async () => null }, platformAccount: { findUnique: async () => null } };
  const service = new BrowserService({ get: () => undefined } as any, prisma, {} as any);
  afterAll(() => service.closeAll(true));

  it('shows sites that it is automated, with its own user agent and time zone', async () => {
    const page = await service.getPage('user:test', 'lever');
    const seen = await page.evaluate(() => ({
      webdriver: navigator.webdriver,
      agent: navigator.userAgent,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }));
    expect(seen.webdriver).toBe(true);
    expect(seen.agent).toContain(`Chrome/${page.context().browser()!.version().split('.')[0]}.`);
    expect(seen.agent).toContain('Headless');
    expect(seen.zone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it('types into a field so that the page sees each key', async () => {
    const page = await service.getPage('user:test', 'lever');
    await page.setContent('<input id="a" value="old"><script>window.keys=[];a.onkeydown=(e)=>window.keys.push(e.key)</script>');
    await service.typeInto(page, '#a', 'new');
    expect(await page.inputValue('#a')).toBe('new');
    expect(await page.evaluate(() => (window as any).keys)).toEqual(expect.arrayContaining(['n', 'e', 'w']));
  });
});
