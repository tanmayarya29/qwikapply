/** The signed-in user (GET auth/me). */
export class UserDto {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: 'user' | 'admin';
  /** Terms version the user last accepted. */
  termsVersion: string | null;
  termsAcceptedAt: Date | null;
  /** True when the current terms version is newer than the one the user accepted. */
  needsTermsAcceptance: boolean;
}

export class AcceptTermsResultDto {
  termsVersion: string;
  termsAcceptedAt: Date;
  needsTermsAcceptance: boolean;
}

export class ForgotPasswordResultDto {
  /** False when this server has no email set up, so no link can be sent. */
  emailAvailable: boolean;
}
