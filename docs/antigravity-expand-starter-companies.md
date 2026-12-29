# antigravity/expand-starter-companies

## Goal
Expand the built-in direct-apply company career board set (`STARTER_COMPANIES`) with live-verified employers across India, UK/EU, Singapore/APAC, AI labs, and developer-tools companies.

## Changes
- `apps/api/src/modules/discovery/starter-companies.ts`: Added **45** verified live boards (**317 → 362** total):
  - **Greenhouse (+14):** Braze, Ripple, Gusto, Together AI, Chime, Twitch, Mixpanel, Wise, N26, Airtable, Groww, PlanetScale, JetBrains, Bird
  - **Ashby (+19):** Braintrust, Hex, Vanta, Deepgram, WorkOS, LiveKit, E2B, Pleo, Phantom, Composio, Warp, Resend, Alchemy, MotherDuck, Runway, Inngest, Mem0, Neon, Clerk
  - **Lever (+1):** Zoox
  - **SmartRecruiters (+9):** Bosch, Delivery Hero, Continental, Avery Dennison, Grab, Experian, Western Digital, Swiggy, ServiceNow
  - **Workable (+2):** Moonbug Entertainment, Hugging Face

*(SmartRecruiters syncs remain bounded by `MAX_POSTINGS = 300` and `DETAIL_CONCURRENCY = 5`.)*

## Verification
- Verified every added board returned HTTP 200 with active openings via its public ATS endpoint on 2026-12-29.
- `tsc -p apps/api/tsconfig.json --noEmit` and `src/modules/discovery/` Vitest suite passed.
