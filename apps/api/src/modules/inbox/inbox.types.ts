export interface InboxQuestion {
  key: string;
  label: string;
  fieldType: string;
  options?: string[];
  required: boolean;
  /** The field's help text, as plain text. */
  description?: string;
  /** Links found in the question or its description. */
  links?: { text: string; url: string }[];
  /** Work permit, legal or personal: asked only with the user's permission, and the answer is kept encrypted. */
  personal?: boolean;
  /** For a work permit question: the country it is about. */
  country?: string | null;
}

export interface InboxResolvedEvent {
  userId: string;
  applicationIds: string[];
  kind: string;
  approved?: boolean;
}

export type InboxResolvedListener = (e: InboxResolvedEvent) => Promise<void> | void;
