import { describe, expect, it, vi } from 'vitest';
import { armFileChooser, installDeepQuery, setChooserResume } from './browser-guards';

/** Minimal fake of the bits of BrowserContext / Page the guard touches. */
function fakePage() {
  const handlers: Record<string, (arg: any) => void> = {};
  return { on: vi.fn((ev: string, fn: any) => { handlers[ev] = fn; }), handlers } as any;
}
function fakeContext(pages: any[] = []) {
  const handlers: Record<string, (arg: any) => void> = {};
  return {
    pages: () => pages,
    on: vi.fn((ev: string, fn: any) => { handlers[ev] = fn; }),
    addInitScript: vi.fn(async () => undefined),
    handlers,
  } as any;
}
const chooser = () => ({ setFiles: vi.fn(async () => undefined) });

describe('armFileChooser', () => {
  it('answers with no files when no resume path is set', () => {
    const page = fakePage();
    const ctx = fakeContext([page]);
    armFileChooser(ctx);
    const c = chooser();
    page.handlers.filechooser(c);
    expect(c.setFiles).toHaveBeenCalledWith([]);
  });

  it('answers with the resume path while set, and with [] again once cleared', () => {
    const page = fakePage();
    const ctx = fakeContext([page]);
    armFileChooser(ctx);
    setChooserResume(ctx, '/tmp/resume.pdf');
    const c1 = chooser();
    page.handlers.filechooser(c1);
    expect(c1.setFiles).toHaveBeenCalledWith('/tmp/resume.pdf');
    setChooserResume(ctx, null);
    const c2 = chooser();
    page.handlers.filechooser(c2);
    expect(c2.setFiles).toHaveBeenCalledWith([]);
  });

  it('guards pages opened later (popups) and is idempotent', () => {
    const existing = fakePage();
    const ctx = fakeContext([existing]);
    armFileChooser(ctx);
    armFileChooser(ctx);
    expect(ctx.on).toHaveBeenCalledTimes(1);
    expect(existing.on).toHaveBeenCalledTimes(1);
    const popup = fakePage();
    ctx.handlers.page(popup);
    ctx.handlers.page(popup); // same page announced twice: still one listener
    expect(popup.on).toHaveBeenCalledTimes(1);
    const c = chooser();
    popup.handlers.filechooser(c);
    expect(c.setFiles).toHaveBeenCalledWith([]);
  });

  it('does not throw when answering the chooser fails', async () => {
    const page = fakePage();
    armFileChooser(fakeContext([page]));
    expect(() => page.handlers.filechooser({ setFiles: vi.fn(async () => { throw new Error('closed'); }) })).not.toThrow();
  });
});

describe('installDeepQuery', () => {
  it('installs the init script once per context', async () => {
    const ctx = fakeContext();
    await installDeepQuery(ctx);
    await installDeepQuery(ctx);
    expect(ctx.addInitScript).toHaveBeenCalledTimes(1);
  });
});
