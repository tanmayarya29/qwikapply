# Generic GovApplyAgent (PR #101)

Retroactive handoff note for PR #101 (`b25a489`), which generalized the government jobs agent so no exam-specific wording or user data is hardcoded.

## Changes
- Made `GovApplyAgent` prompts, profile matching, and eligibility extraction generic across Indian and international government/public-sector postings.
- Removed exam-specific assumptions from user data and UI copy.

## Verification
- Verified on `main` CI checks for PR #101 (`api`, `web`, `extension`).
