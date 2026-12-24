export interface FileFacts {
  mimeType: 'image/jpeg' | 'application/pdf';
  width: number | null;
  height: number | null;
}

/** What a file really is, from its bytes and not its name. Null when it is neither a JPEG nor a PDF. */
export function inspectFile(b: Buffer): FileFacts | null {
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return { mimeType: 'application/pdf', width: null, height: null };
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    // A start-of-frame segment holds the size; C4, C8 and CC are other things.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { mimeType: 'image/jpeg', height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}
