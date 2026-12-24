/** Builds a recipient-less mailto: link. We never send email; the user's mail app does. */
export function buildMailto(subject: string, body: string): string {
  // encodeURIComponent encodes spaces as %20 and newlines as %0A, which mail clients expect (not "+").
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
