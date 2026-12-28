# Opt-In Total Experience Fallback for Skill/Tool Years Questions

Branch: `antigravity/total-experience-fallback`

## Changes
- `apps/api/src/modules/profile/derived-answers.ts`: when `profile.extra.useTotalExperienceForSkills === true` and `profile.yearsExperience` is set, `techExperience()` yields instead of returning `None`/`0` or blocking the question.
- `apps/api/src/modules/profile/answer-resolver.ts`: when `profile.extra.useTotalExperienceForSkills === true`, non-yes/no `"how many years ... experience"` questions fill `profile.yearsExperience` directly (plain number string for text/number inputs, matching bucket for select/radio options). Default remains `false` so existing open-source behavior is unchanged for other users.
- `apps/api/src/modules/profile/derived-answers.spec.ts`: tests covering Dynatrace, Amazon CloudWatch, Go select range, number inputs, yes/no guard, and default-off behavior.

## Verification
- `npx --workspace=apps/api tsc --noEmit`
- `npx --workspace=apps/api vitest run src/modules/profile/`
- Enabled `extra.useTotalExperienceForSkills = true` on local user profile in Postgres.
