export class GmailStatusDto {
  configured: boolean;
  mode: 'oauth' | 'imap' | 'none';
  email: string | null;
  status: string;
}

export class GmailAuthUrlDto {
  /** Google consent URL for the client to navigate to. */
  url: string;
}
