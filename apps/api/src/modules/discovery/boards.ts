import type { AtsId } from '../ats/ats.types';
import { STARTER_COMPANIES } from './starter-companies';
import * as found from './data/boards.json';

export interface Board { name: string; atsProvider: AtsId; atsBoardToken: string }

const key = (b: Board) => `${b.atsProvider}/${b.atsBoardToken.toLowerCase()}`;

/**
 * Every company career site read for everyone: the hand-picked ones, then those that scripts/survey-boards.ts found with
 * recent engineering jobs. data/boards.json holds [board, company name] pairs by board service; scripts/pick-boards.ts writes it.
 */
export const ALL_BOARDS: readonly Board[] = (() => {
  const out = new Map(STARTER_COMPANIES.map((c) => [key(c), c as Board]));
  for (const [ats, boards] of Object.entries(found.boards) as [AtsId, string[][]][]) {
    for (const [atsBoardToken, name] of boards) {
      const b = { name, atsProvider: ats, atsBoardToken };
      if (!out.has(key(b))) out.set(key(b), b);
    }
  }
  return [...out.values()];
})();
