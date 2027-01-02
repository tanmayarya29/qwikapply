import { asksForSeveral } from '../../common/form-rules/multi-choice';

export interface InboxQuestion {
  key: string;
  label: string;
  fieldType: string;
  options?: string[];
  /** Takes several of its options: the answer has one per line. */
  multiple?: boolean;
  /** The most options the form takes. */
  max?: number;
  required: boolean;
  /** The field's help text, as plain text. */
  description?: string;
  /** Links found in the question or its description. */
  links?: { text: string; url: string }[];
  /** Work permit, legal or personal: asked only with the user's permission, and the answer is kept encrypted. */
  personal?: boolean;
  /** For a work permit question: the country it is about. */
  country?: string | null;
  /** An employer's own terms: the answer holds for this text at this employer. Not refusable: a no ends the application. */
  terms?: { id: string; company: string; refusable: boolean };
  /** An answer AI wrote from the resume, for the user to check. Never sent unless they use it. */
  draft?: string;
  /** The draft goes on the form as it is, for a user who lets the app answer by itself: nothing to ask. */
  written?: boolean;
  /** How often a draft was tried without one worth keeping, and when last. */
  draftTries?: number;
  draftTriedAt?: string;
  /** What the user said before, when it was too short to use. */
  tooShort?: string;
}

/** Questions stored before `multiple` was kept say it only in their text. */
export const takesSeveral = (q: InboxQuestion): boolean => !!q.multiple || (q.fieldType === 'select' && (q.options?.length ?? 0) > 1 && asksForSeveral(`${q.label}\n${q.description ?? ''}`));

export interface InboxResolvedEvent {
  userId: string;
  applicationIds: string[];
  kind: string;
  approved?: boolean;
}

export type InboxResolvedListener = (e: InboxResolvedEvent) => Promise<void> | void;
