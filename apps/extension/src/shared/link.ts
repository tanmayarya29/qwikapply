/** Request body for linking this browser. Linking is refused unless the person has given consent. */
export function buildLinkBody(code: string, consent: boolean): { code: string; name: string; consent: true } {
  const trimmed = code.trim();
  if (!trimmed) throw new Error('Enter the link code');
  if (consent !== true) throw new Error('Tick the box to allow QwikApply to fill forms in this browser.');
  return { code: trimmed, name: 'Chrome extension', consent: true };
}
