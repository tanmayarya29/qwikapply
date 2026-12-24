export class GmailStatusDto {
  configured: boolean;
  mode: 'oauth' | 'imap' | 'none';
  email: string | null;
  status: string;
  /** Whether this server can sign in with Google. An app password always works. */
  googleSignIn: boolean;
}

export class GmailAuthUrlDto {
  /** Google consent URL for the client to navigate to. */
  url: string;
}
