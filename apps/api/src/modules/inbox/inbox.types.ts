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
}

export interface InboxResolvedEvent {
  userId: string;
  applicationIds: string[];
  kind: string;
  approved?: boolean;
}

export type InboxResolvedListener = (e: InboxResolvedEvent) => Promise<void> | void;
