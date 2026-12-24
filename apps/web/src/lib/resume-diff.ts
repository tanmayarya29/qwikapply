export interface BulletDiff {
  /** In both versions (same words, ignoring case and punctuation) */
  kept: string[];
  /** Only in the original (left out or reworded in the tailored version) */
  removed: string[];
  /** Only in the tailored version (new wording) */
  added: string[];
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Compares two lists of bullets. A bullet that only changed in case or punctuation counts as kept. */
export function diffBullets(original: string[], tailored: string[]): BulletDiff {
  const orig = new Map<string, string>();
  for (const b of original) if (key(b)) orig.set(key(b), b);
  const seen = new Set<string>();
  const kept: string[] = [];
  const added: string[] = [];
  for (const b of tailored) {
    const k = key(b);
    if (!k) continue;
    if (orig.has(k)) {
      kept.push(b);
      seen.add(k);
    } else added.push(b);
  }
  const removed = [...orig.entries()].filter(([k]) => !seen.has(k)).map(([, b]) => b);
  return { kept, removed, added };
}

/** Pairs experience entries by company + title so each tailored role is compared with the same original role. */
export function pairExperience<T extends { company: string; title: string }>(original: T[], tailored: T[]): { tailored: T; original: T | null }[] {
  const k = (e: T) => `${key(e.company)}|${key(e.title)}`;
  const map = new Map(original.map((e) => [k(e), e]));
  return tailored.map((e) => ({ tailored: e, original: map.get(k(e)) ?? null }));
}
