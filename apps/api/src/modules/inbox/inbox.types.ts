export interface InboxQuestion {
  key: string;
  label: string;
  fieldType: string;
  options?: string[];
  required: boolean;
  /** Signs / agrees to something (NDA, e-signature). Answered per application only, never reused. */
  signature?: boolean;
  /** The field's help text (e.g. the NDA text), as plain text. */
  description?: string;
  /** Links found in the question or its description. */
  links?: { text: string; url: string }[];
}

export interface InboxResolvedEvent {
  userId: string;
  applicationIds: string[];
  kind: string;
  approved?: boolean;
}

export type InboxResolvedListener = (e: InboxResolvedEvent) => Promise<void> | void;
