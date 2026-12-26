import type { ElementHandle, Frame, Page } from 'playwright';
import { CHALLENGE_SRC } from './page-checks';

/**
 * Reads the human check a form shows, so the user can answer it from a picture, and enters what they answered. Nothing
 * here looks at the picture or works out an answer, and it presses only what the user pressed.
 */
export interface CaptchaView {
  /** squares: the check's own picture tiles. points and drags: one large picture, which we divide into squares. */
  kind: 'squares' | 'points' | 'drags' | 'text' | 'unsupported';
  prompt: string;
  columns: number;
  count: number;
  /** Squares the check shows as picked already, such as after "select all matching images". */
  picked: number[];
  /** Its pictures have not all arrived yet. */
  loading?: boolean;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Found {
  view: CaptchaView;
  frame: Frame;
  element: ElementHandle;
  boxes: Box[];
}

const TILES = '.rc-imageselect-tile, .task-grid .task';
const VERIFY = '#recaptcha-verify-button, .button-submit';
const RELOAD = '#recaptcha-reload-button, .refresh.button';
const TEXT_BOX = 'input[type="text"], input:not([type])';
const POINT_COLUMNS = 8;
const DRAG = /\bdrag\b|\b(?:move|place|put)\b.*\b(?:into|onto|in|on|to)\b/i;
const NOT_BY_SQUARES = /\b(?:slide|slider|swipe|rotate|draw|connect|hold|arrows?)\b/i;
const TIMEOUT = { timeout: 5_000 };
/** A check opens empty and draws itself over the next seconds. */
const LOAD_WAIT_MS = 15_000;

/** Some forms, Lever's among them, show the check in a frame inside another, screen-sized one of the same service. */
async function find(parent: Page | Frame): Promise<Found | null> {
  const challenge = new RegExp(CHALLENGE_SRC, 'i');
  for (const element of await parent.$$('iframe')) {
    const [src, box, visible] = await Promise.all([element.getAttribute('src'), element.boundingBox(), element.isVisible()]);
    if (!src || !challenge.test(src) || !visible || !box || box.width < 100 || box.height < 100 || box.y + box.height < 0) continue;
    const frame = await element.contentFrame();
    if (!frame) continue;
    const inside = await find(frame);
    if (inside) return inside;
    // Boxes are read inside the frame, so they hold wherever the page is scrolled to.
    const read = await frame.evaluate(
      ({ tiles, textBox }) => {
        const boxOf = (e: Element) => {
          const r = e.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        const shown = (e: Element) => {
          const r = boxOf(e);
          return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
        };
        const found = [...document.querySelectorAll(tiles)].filter(shown);
        const area = (e: Element) => boxOf(e).width * boxOf(e).height;
        const drawing = [...document.querySelectorAll('canvas')].filter(shown).sort((a, b) => area(b) - area(a))[0];
        const canvas = drawing && boxOf(drawing);
        const empty = (c: HTMLCanvasElement) => {
          try {
            const data = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
            return !!data && data.every((v, i) => v === data[i % 4]);
          } catch {
            return false; // a canvas we may not read has a picture from another site on it
          }
        };
        const waiting = (tile: Element) =>
          [...tile.querySelectorAll('img')].some((i) => !i.complete || !i.naturalWidth) ||
          [...tile.querySelectorAll('.image')].some((i) => !i.querySelector('img') && getComputedStyle(i).backgroundImage === 'none');
        const prompt = document.querySelector<HTMLElement>('.rc-imageselect-instructions, .prompt-text');
        return {
          tiles: found.map(boxOf),
          picked: found.flatMap((e, i) => (e.classList.contains('rc-imageselect-tileselected') || e.getAttribute('aria-pressed') === 'true' ? [i] : [])),
          canvas: canvas && canvas.width >= 200 && canvas.height >= 150 ? canvas : null,
          loading: found.length ? found.some(waiting) : !!drawing && empty(drawing),
          text: [...document.querySelectorAll(textBox)].some(shown),
          prompt: (prompt?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
        };
      },
      { tiles: TILES, textBox: TEXT_BOX },
    );
    const base = { prompt: read.prompt, columns: 0, count: 0, picked: [] as number[], loading: read.loading };
    if (read.tiles.length >= 4) {
      const columns = read.tiles.filter((t) => Math.abs(t.y - read.tiles[0].y) < 5).length;
      return { frame, element, boxes: read.tiles, view: { ...base, kind: columns <= 8 ? 'squares' : 'unsupported', columns, count: read.tiles.length, picked: read.picked } };
    }
    if (read.canvas && !NOT_BY_SQUARES.test(read.prompt)) {
      const boxes = divide(read.canvas);
      return { frame, element, boxes, view: { ...base, kind: DRAG.test(read.prompt) ? 'drags' : 'points', columns: POINT_COLUMNS, count: boxes.length } };
    }
    return { frame, element, boxes: [], view: { ...base, kind: read.text && !read.canvas ? 'text' : 'unsupported' } };
  }
  return null;
}

function divide(c: Box): Box[] {
  const width = c.width / POINT_COLUMNS;
  const rows = Math.max(1, Math.round(c.height / width));
  const height = c.height / rows;
  return Array.from({ length: rows * POINT_COLUMNS }, (_, i) => ({
    x: c.x + (i % POINT_COLUMNS) * width,
    y: c.y + Math.floor(i / POINT_COLUMNS) * height,
    width,
    height,
  }));
}

/** The check on screen, or null when there is none. */
export async function readCaptcha(page: Page): Promise<CaptchaView | null> {
  return (await find(page))?.view ?? null;
}

/** The check once its pictures are there, or as far as it came in 15 seconds. */
export async function loadedCaptcha(page: Page): Promise<CaptchaView | null> {
  const end = Date.now() + LOAD_WAIT_MS;
  for (;;) {
    const view = await readCaptcha(page);
    if (!view || (view.kind !== 'unsupported' && !view.loading) || Date.now() >= end) return view;
    await page.waitForTimeout(500);
  }
}

/** The check as the site shows it, with a number on each square. Holds nothing of the form around it. */
export async function captchaPicture(page: Page): Promise<Buffer | null> {
  const found = await find(page);
  const box = await found?.element.boundingBox();
  if (!found || !box) return null;
  const shot = await found.element.screenshot({ type: 'png', timeout: 10_000 });
  if (!found.boxes.length) return shot;
  const sheet = await page.context().newPage();
  try {
    await sheet.setViewportSize({ width: Math.ceil(box.width), height: Math.ceil(box.height) });
    await sheet.setContent(numbered(shot, box, found.boxes, found.view.kind !== 'squares'));
    return await sheet.screenshot({ type: 'png', timeout: 10_000 });
  } finally {
    await sheet.close().catch(() => undefined);
  }
}

function numbered(shot: Buffer, size: Box, boxes: Box[], lines: boolean): string {
  const border = lines ? 'border:1px solid rgba(255,255,255,.75);outline:1px solid rgba(0,0,0,.35);' : '';
  const font = lines ? 10 : 14;
  const cells = boxes.map((b, i) => {
    const place = `position:absolute;box-sizing:border-box;left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px;${border}`;
    return `<div style="${place}"><b style="background:#000c;color:#fff;font:700 ${font}px sans-serif;padding:1px 3px">${i + 1}</b></div>`;
  });
  const picture = `<img style="display:block;width:${size.width}px;height:${size.height}px" src="data:image/png;base64,${shot.toString('base64')}">`;
  return `<body style="margin:0">${picture}${cells.join('')}</body>`;
}

/**
 * Enters the user's answer. True when it was sent off to be checked; false when the check put new pictures in place of
 * the pressed ones and waits for more.
 */
export async function enterCaptchaAnswer(page: Page, answer: { squares?: number[]; text?: string }): Promise<boolean> {
  const found = await find(page);
  if (!found) return true;
  const { frame, element, boxes, view } = found;
  const chosen = (answer.squares ?? []).filter((i) => i >= 0 && i < view.count);
  if (view.kind === 'text') {
    await frame.locator(TEXT_BOX).first().fill(answer.text ?? '', TIMEOUT);
  } else if (view.kind === 'points' || view.kind === 'drags') {
    const at = await element.boundingBox();
    if (!at) return true;
    const middle = (i: number): [number, number] => [at.x + boxes[i].x + boxes[i].width / 2, at.y + boxes[i].y + boxes[i].height / 2];
    for (let n = 0; n < chosen.length; n += view.kind === 'drags' ? 2 : 1) {
      await page.mouse.move(...middle(chosen[n]));
      await page.mouse.down();
      if (view.kind === 'drags' && chosen[n + 1] !== undefined) await page.mouse.move(...middle(chosen[n + 1]), { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(300);
    }
  } else if (view.kind === 'squares') {
    const press = [...chosen.filter((i) => !view.picked.includes(i)), ...view.picked.filter((i) => !chosen.includes(i))];
    for (const i of press) await frame.locator(TILES).nth(i).click(TIMEOUT);
    if (chosen.length && press.length && /recaptcha\//.test(frame.url())) {
      await page.waitForTimeout(1_000);
      const now = await readCaptcha(page);
      if (now?.kind === 'squares' && now.picked.length < chosen.length) {
        await page.waitForTimeout(3_500); // the new pictures fade in
        return false;
      }
    }
  }
  await frame.locator(VERIFY).first().click(TIMEOUT);
  return true;
}

/** Asks the site for another check. */
export async function anotherCaptcha(page: Page): Promise<void> {
  const found = await find(page);
  await found?.frame.locator(RELOAD).first().click(TIMEOUT);
}
