/** Version of the terms users must have accepted. Bump TERMS_VERSION to force re-acceptance. */
export const DEFAULT_TERMS_VERSION = '2026-11';

export function currentTermsVersion(env: NodeJS.ProcessEnv = process.env): string {
  return env.TERMS_VERSION?.trim() || DEFAULT_TERMS_VERSION;
}
