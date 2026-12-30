# Antigravity handoff: Rippling ATS form detection & portal combobox support

Branch: `antigravity/fix-rippling-form-detection`

## Root cause
API logs showed the extension popup loaded normally at 13:45 IST, but **zero** `POST /api/v1/extension/page/start` requests were sent when clicking **Fill this application** on `https://ats.rippling.com/.../apply?...`. That means `findApplicationForm(doc)` returned `null` before the server was even called.

## What changed
- `apps/extension/src/content/page.ts`:
  - `isContactInput()` now also checks `type="email"` / `type="tel"`, `data-testid`, `placeholder`, and `extractLabel(el)` (covers `aria-labelledby` and React labels rendered as sibling `<div>` text).
  - `isResumeInput()` includes `data-testid` alongside `aria-label`, `name`, and `id`.
  - Added `ats.rippling.com` to `HOSTED_FORM` so embedded Rippling iframes offer **Open the form**.
- `apps/extension/src/content/dom.ts`:
  - `fileContextText()` checks `data-testid` and walks up to 5 ancestors (300 chars each, up from 3 / 200) for deeply nested upload dropzones.
  - `comboOptions()` falls back to a single visible portal `[role="listbox"]` attached to `document.body` when `aria-controls`/`aria-owns` and local ancestors have no options.
- `apps/extension/src/content/apply-flow.ts`:
  - `attachResume()` includes `data-testid` when identifying resume file inputs.
- Note: `ats.rippling.com` remains fill-only (not added to `SUBMIT_HOSTS`) until its candidate terms are reviewed.

## Verification
- Extension `tsc --noEmit` and full `vitest run` suite (new tests for Rippling-style React forms, nested resume dropzones, embedded `ats.rippling.com` iframes, and body-portal `[role="listbox"]` comboboxes).
