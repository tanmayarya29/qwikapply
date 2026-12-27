# Handoff: Instahyre Loose Title + Experience Matching

- **Branch:** `antigravity/instahyre-loose-match`
- **Base:** `main` (`5b51c0d`)
- **Worktree:** `/Users/tannmaymishra/Developer/code/qwikapply-antigravity-instahyre-loose-match`
- **Migrations / OpenAPI:** None.

## What Changed
- `apps/extension/src/content/instahyre-flow.ts`:
  - Added `looseTitleMatches(title, facts)` (passes if `roleFit >= 1` OR any meaningful word from the user's configured roles appears in the job title; passes all titles if no roles are configured).
  - Added `looseExperienceMatches(title, description, facts)` (checks `maxYearsRequired` only when the user set one, ignoring graduation years and strict fit scoring).
  - Still skips already-seen jobs, companies already in Instahyre's Applied Jobs list, login/CAPTCHA/warning walls, and external-apply jobs.
- `apps/api/src/modules/extension/site-apply.service.ts`:
  - For `instahyre`, keeps `excludeCompanies` strictly enforced, and drops `excludeKeywords`, `includeCompanies`, and `jobs.concern()` (one-per-company / abroad-visa blocks) so Instahyre uses the loose title + experience check. Naukri and Foundit rules are unchanged.
- Updated `instahyre.spec.ts` and `site-apply.spec.ts`.
