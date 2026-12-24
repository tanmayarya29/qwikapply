import type { ResumeFile } from '../shared/types';

/** Sets a file on an <input type=file> the way a user pick would (DataTransfer + input/change events). */
export function setFileOnInput(input: HTMLInputElement, file: File): boolean {
  try {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return (input.files?.length ?? 0) === 1;
  } catch {
    return false;
  }
}

export function base64ToFile(r: ResumeFile): File {
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], r.name, { type: r.type });
}
