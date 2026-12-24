/**
 * Takes Connections.csv out of the download LinkedIn gives its members. Everything else in it, such as messages,
 * stays on the user's computer.
 */
export async function connectionsFrom(file: File): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (!isZip) return file;
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const entry = Object.values(zip.files).find((f) => !f.dir && /(^|\/)connections\.csv$/i.test(f.name));
  if (!entry) throw new NoConnectionsError();
  return new Blob([await entry.async('arraybuffer')], { type: 'text/csv' });
}

export class NoConnectionsError extends Error {
  constructor() {
    super('This download has no connections in it. Ask LinkedIn for one that includes Connections.');
  }
}
