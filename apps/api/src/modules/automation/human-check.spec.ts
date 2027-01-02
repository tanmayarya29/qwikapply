import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as captcha from './captcha-page';
import { HumanCheckService } from './human-check.service';
import * as checks from './page-checks';

vi.mock('./captcha-page');
vi.mock('./page-checks');

const VIEW: captcha.CaptchaView = { kind: 'squares', prompt: 'buses', columns: 3, count: 9, picked: [] };
const WHO = { userId: 'u1', applicationId: 'a1', label: 'Engineer at Acme' };

function build(answers: any[], o: { chat?: any; locked?: boolean } = {}) {
  let now = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const page: any = { frames: () => [{ url: () => 'https://newassets.hcaptcha.com/captcha/v1/x' }], waitForTimeout: vi.fn(async (ms: number) => { now += ms; }) };
  const pictures: any = {
    chatOf: vi.fn(async () => (o.chat === undefined ? { chatId: '7', timezone: 'UTC' } : o.chat)),
    show: vi.fn(async () => undefined),
    take: vi.fn(async () => answers.shift() ?? null),
    close: vi.fn(async () => undefined),
  };
  const ephemeral: any = { acquireLock: vi.fn(async () => !o.locked), releaseLock: vi.fn(async () => undefined) };
  return { svc: new HumanCheckService(pictures, ephemeral), page, pictures, ephemeral, elapsed: () => now };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captcha.readCaptcha).mockResolvedValue(VIEW);
  vi.mocked(captcha.loadedCaptcha).mockImplementation((p) => captcha.readCaptcha(p));
  vi.mocked(captcha.captchaPicture).mockResolvedValue(Buffer.from('png'));
  vi.mocked(captcha.enterCaptchaAnswer).mockResolvedValue(true);
  vi.mocked(checks.detectCaptchaChallenge).mockResolvedValue(false);
});

describe('a check answered from its picture', () => {
  it('enters what the user pressed and nothing else', async () => {
    const t = build([null, { do: 'answer', squares: [1, 2] }]);
    expect(await t.svc.ask(t.page, WHO)).toBe('passed');
    expect(vi.mocked(captcha.enterCaptchaAnswer).mock.calls).toEqual([[t.page, { do: 'answer', squares: [1, 2] }]]);
    expect(t.ephemeral.releaseLock).toHaveBeenCalled();
  });

  it('records how it went, never what was picked', async () => {
    const t = build([null, null, { do: 'answer', squares: [1, 2] }]);
    const record = vi.fn(async () => undefined);
    await t.svc.ask(t.page, { ...WHO, record });
    expect(record).toHaveBeenCalledExactlyOnceWith({ via: 'telegram', vendor: 'hcaptcha', shapes: ['squares'], pictures: 1, answers: 1, answerSeconds: [2], seconds: 3, result: 'passed' });
  });

  it('gives up in under two minutes without an answer, having entered nothing', async () => {
    const t = build([]);
    expect(await t.svc.ask(t.page, WHO)).toBe('timed_out');
    expect(t.elapsed()).toBeLessThanOrEqual(120_000);
    expect(captcha.enterCaptchaAnswer).not.toHaveBeenCalled();
    expect(t.pictures.close).toHaveBeenCalled();
  });

  it('sends a fresh picture when the site asks again or changes its question', async () => {
    const t = build([{ do: 'answer', squares: [1] }, null, null, null, { do: 'answer', squares: [4] }]);
    vi.mocked(checks.detectCaptchaChallenge).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    vi.mocked(captcha.readCaptcha).mockResolvedValueOnce(VIEW).mockResolvedValueOnce(VIEW).mockResolvedValue({ ...VIEW, prompt: 'cars' });
    expect(await t.svc.ask(t.page, WHO)).toBe('passed');
    expect(t.pictures.show).toHaveBeenCalledTimes(3);
  });

  it('stops after a few answers when the site only ever asks for more', async () => {
    const t = build(Array.from({ length: 20 }, () => ({ do: 'answer', squares: [1] })));
    vi.mocked(checks.detectCaptchaChallenge).mockResolvedValue(true);
    expect(await t.svc.ask(t.page, WHO)).toBe('refused');
    expect(captcha.enterCaptchaAnswer).toHaveBeenCalledTimes(3);
    // The pictures that replace pressed squares are not new rounds, but they end too.
    const faded = build(Array.from({ length: 20 }, () => ({ do: 'answer', squares: [1] })));
    vi.mocked(captcha.enterCaptchaAnswer).mockResolvedValue(false);
    expect(await faded.svc.ask(faded.page, WHO)).toBe('refused');
    expect(faded.pictures.show).toHaveBeenCalledTimes(8);
  });

  it('stops when the user says not now, or the site closes the check', async () => {
    expect(await build([{ do: 'stop' }]).svc.ask({} as any, WHO)).toBe('stopped');
    const t = build([]);
    vi.mocked(captcha.readCaptcha).mockResolvedValueOnce(VIEW).mockResolvedValue(null);
    expect(await t.svc.ask(t.page, WHO)).toBe('expired');
  });

  it('does not hold the form open when nobody can be asked', async () => {
    expect(await build([], { chat: null }).svc.ask({} as any, WHO)).toBe('cannot_ask');
    expect(await build([], { locked: true }).svc.ask({} as any, WHO)).toBe('busy');
    vi.mocked(captcha.readCaptcha).mockResolvedValue({ ...VIEW, kind: 'unsupported' });
    expect(await build([]).svc.ask({} as any, WHO)).toBe('no_picture');
  });
});
