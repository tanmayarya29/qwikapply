/**
 * Prepares a user's own photo or signature for a government form, entirely in the browser: crop, size, and a JPEG within
 * the size limits. Nothing about the picture itself is changed. Drawing to a canvas also drops the camera's hidden data,
 * such as the place it was taken.
 */
export interface Preset {
  id: string;
  kind: 'photo' | 'signature' | 'thumb' | 'declaration';
  label: string;
  width: number;
  height: number;
  minKb: number;
  maxKb: number;
  dpi?: number;
  /** What the recruiter asks for beyond size. */
  tips: string[];
  source?: { label: string; url: string };
}

const UPSC = { label: 'UPSC upload instructions', url: 'https://upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf' };
const IBPS = { label: 'IBPS notification, June 2026', url: 'https://www.ibps.in/wp-content/uploads/Detailed-Notification_CRP-PO-XVI_Final_V1_30.06.2026.pdf' };

export const PRESETS: Preset[] = [
  { id: 'upsc-photo', kind: 'photo', label: 'UPSC photo', width: 400, height: 500, minKb: 20, maxKb: 200, source: UPSC, tips: ['Plain white background.', 'Your face fills about three quarters of the picture, with both ears visible.', 'Do not sign across the photo.', 'UPSC also takes a live photo and compares the two, so use a recent one.'] },
  { id: 'upsc-signature', kind: 'signature', label: 'UPSC signature', width: 400, height: 500, minKb: 20, maxKb: 100, source: UPSC, tips: ['Sign three times, one below the other, on plain white paper.', 'Use black ink.'] },
  { id: 'ibps-photo', kind: 'photo', label: 'IBPS bank exam photo', width: 200, height: 230, minKb: 20, maxKb: 50, source: IBPS, tips: ['Recent colour photo on a light, plain background.'] },
  { id: 'ibps-signature', kind: 'signature', label: 'IBPS signature', width: 140, height: 60, minKb: 10, maxKb: 20, source: IBPS, tips: ['Black ink on white paper.', 'Not in capital letters.'] },
  { id: 'ibps-thumb', kind: 'thumb', label: 'IBPS left thumb print', width: 240, height: 240, minKb: 20, maxKb: 50, dpi: 200, source: IBPS, tips: ['Left thumb on white paper, in black or blue ink.'] },
  { id: 'ibps-declaration', kind: 'declaration', label: 'IBPS handwritten declaration', width: 800, height: 400, minKb: 50, maxKb: 100, dpi: 200, source: IBPS, tips: ['Written by you, in English, not in capital letters.', 'Copy the exact words from your notice.'] },
  { id: 'custom-photo', kind: 'photo', label: 'Another form: photo', width: 350, height: 450, minKb: 20, maxKb: 50, tips: ['Type the size your notice asks for.'] },
  { id: 'custom-signature', kind: 'signature', label: 'Another form: signature', width: 280, height: 120, minKb: 10, maxKb: 20, tips: ['Type the size your notice asks for.'] },
];

/** Sites count a KB as 1,000 or 1,024 bytes; between these two numbers both agree. */
export const byteRange = (p: Pick<Preset, 'minKb' | 'maxKb'>) => ({ min: p.minKb * 1024, max: p.maxKb * 1000 });

/** Best quality that fits under the limit. */
export async function fitJpeg(encode: (quality: number) => Promise<Uint8Array>, range: { min: number; max: number }): Promise<Uint8Array> {
  let best = await encode(1);
  if (best.length > range.max) {
    let lo = 0.3;
    let hi = 1;
    best = await encode(lo);
    if (best.length > range.max) throw new Error('This cannot be made small enough without looking bad. Try fewer pixels, or a plainer background.');
    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) / 2;
      const out = await encode(mid);
      if (out.length <= range.max) [best, lo] = [out, mid];
      else hi = mid;
    }
  }
  return best.length < range.min ? padJpeg(best, range.min - best.length) : best;
}

/** Adds an empty comment to the file, for forms that refuse small files. The picture stays the same. */
export function padJpeg(jpeg: Uint8Array, extra: number): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let left = extra; left > 0; ) {
    const size = Math.min(Math.max(left, 4), 65_000);
    const seg = new Uint8Array(size).fill(0x20);
    seg.set([0xff, 0xfe, (size - 2) >> 8, (size - 2) & 255]);
    parts.push(seg);
    left -= size;
  }
  // After the first segment, which has to stay first.
  const at = jpeg[2] === 0xff && jpeg[3] === 0xe0 ? 4 + ((jpeg[4] << 8) | jpeg[5]) : 2;
  const out = new Uint8Array(jpeg.length + parts.reduce((n, p) => n + p.length, 0));
  out.set(jpeg.subarray(0, at));
  let i = at;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  out.set(jpeg.subarray(at), i);
  return out;
}

/** Writes the print density some notices ask for into the file's header. */
export function setDpi(jpeg: Uint8Array, dpi: number): Uint8Array {
  if (String.fromCharCode(...jpeg.subarray(6, 10)) !== 'JFIF') return jpeg;
  const out = jpeg.slice();
  out.set([1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255], 13);
  return out;
}

export interface Crop {
  /** 1 fits the frame; more zooms in. */
  zoom: number;
  /** -1 to 1, from one edge to the other. */
  x: number;
  y: number;
}

/** Where the picture lands on the output. A photo always fills the frame; writing may keep white space around it. */
export function place(img: { width: number; height: number }, out: { width: number; height: number }, crop: Crop, fill: boolean) {
  const scale = (fill ? Math.max : Math.min)(out.width / img.width, out.height / img.height) * crop.zoom;
  const width = img.width * scale;
  const height = img.height * scale;
  return { x: (out.width - width) / 2 + (crop.x * Math.abs(out.width - width)) / 2, y: (out.height - height) / 2 + (crop.y * Math.abs(out.height - height)) / 2, width, height, scale };
}

export function draw(canvas: HTMLCanvasElement, img: ImageBitmap, preset: Preset, crop: Crop) {
  canvas.width = preset.width;
  canvas.height = preset.height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, preset.width, preset.height);
  ctx.imageSmoothingQuality = 'high';
  const r = place(img, preset, crop, preset.kind === 'photo');
  ctx.drawImage(img, r.x, r.y, r.width, r.height);
}

export async function toFile(canvas: HTMLCanvasElement, preset: Preset): Promise<File> {
  const encode = (q: number) =>
    new Promise<Uint8Array>((ok, no) =>
      canvas.toBlob((b) => (b ? b.arrayBuffer().then((a) => ok(new Uint8Array(a)), no) : no(new Error('This picture could not be saved.'))), 'image/jpeg', q),
    );
  let bytes = await fitJpeg(encode, byteRange(preset));
  if (preset.dpi) bytes = setDpi(bytes, preset.dpi);
  return new File([bytes as BlobPart], `${preset.kind}.jpg`, { type: 'image/jpeg' });
}
