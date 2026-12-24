/** Choosing the button that starts an application, by what it says and never by where it sits. */

export interface ClickCandidate {
  text: string;
  selector: string;
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Signing in, side actions and other people's profiles: never part of starting an application. */
const NEVER = /\b(?:sign|log) ?(?:in|up|on)\b|\b(?:join|register|create an? account|create account|save|share|report|follow|refer|dismiss|cancel|subscribe|alerts?|cookies?)\b|\bwith (?:google|apple|facebook|linkedin|indeed|seek|xing)\b|\bapply (?:filters?|coupon|code|changes)\b|\bhow to apply\b/;

/** 0 means "not a button that starts an application". */
export function applyScore(text: string): number {
  const t = tidy(text);
  if (!t || t.length > 80 || NEVER.test(t)) return 0;
  if (/^(?:apply manually|enter manually|fill (?:out |in )?manually)$/.test(t)) return 100;
  if (/^apply(?: now| here| today)?$/.test(t)) return 90;
  if (/^apply (?:for|to) (?:this|the) (?:job|role|position|opening)\b/.test(t)) return 85;
  if (/^(?:start|begin|continue(?: to)?)(?: your| my| the)? application$/.test(t)) return 80;
  if (/^(?:i'm|i’m|i am|im) interested$/.test(t)) return 75;
  if (/^apply\b/.test(t)) return 60;
  return 0;
}

/** The best apply button, or null when there is none or two different ones are equally good. */
export function pickApplyTarget(buttons: ClickCandidate[]): ClickCandidate | null {
  const ranked = buttons
    .filter((b) => b.selector)
    .map((b) => ({ b, score: applyScore(b.text) }))
    .filter((x) => x.score > 0)
    .sort((x, y) => y.score - x.score);
  if (!ranked.length) return null;
  const top = ranked.filter((x) => x.score === ranked[0].score);
  // The same button is often repeated at the top and bottom of a posting; either will do.
  return new Set(top.map((x) => tidy(x.b.text))).size === 1 ? top[0].b : null;
}
