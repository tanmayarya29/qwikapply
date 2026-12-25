/** "I consent to receive recruiting SMS messages": the app always says no. Emails still arrive, and no is never held against anyone. */
const TEXTS = /\bsms\b|\btext messages?\b/;
const ASKS_LEAVE = /\bconsent\b|\bagree\b|\ballow\b|\bmay we\b|\bopt in\b|\breceive\b|\bpermission\b/;
/** The other way round, or folded in with something else that a plain no would refuse as well. */
const MORE = /\bopt(?:ing)? out\b|\b(?:not|dont|stop) (?:want to )?(?:receiv\w+|send\w*|text\w*)\b|\bprivacy\b|\bterms\b|\bemails?\b|\bcode\b/;
const NO = /^(?:no|i do not|i dont|do not|decline)\b/;
const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const asksToText = (label: string): boolean => {
  const text = plain(label);
  return TEXTS.test(text) && ASKS_LEAVE.test(text) && !MORE.test(text);
};

/** The choice that refuses text messages, or null when this is another question or offers no plain refusal. */
export function declineTexts(f: { label: string; fieldType: string; options?: string[] }): string | null {
  if (!asksToText(f.label) || !f.options?.length) return null;
  const no = f.options.filter((o) => NO.test(plain(o)));
  if (no.length !== 1 || f.options.length < 2) return null;
  return f.fieldType === 'checkbox' ? 'false' : ['select', 'radio'].includes(f.fieldType) ? no[0] : null;
}
