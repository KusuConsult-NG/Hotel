# AGENTS.md — Repository Engineering & Verification Rules

## Project Identity
**Smart Apartment Guest Experience and Hospitality TV Management System**  
Multi-tenant SaaS + TV Kiosk platform for hotels and short-let apartments, targeting Smart TVs (Android TV / Google TV / WebOS / Tizen) and Mini PCs (Linux / Windows).

## Authoritative Sources of Truth
1. Supplied reference video (`telegram-cloud-document-4-5827866846501544941.mp4`) — analyzed in `docs/VIDEO_FEATURE_INVENTORY.md`.
2. `docs/PRD.md`, `docs/SCREEN_SPECIFICATIONS.md`, `docs/ACCEPTANCE_CRITERIA.md`.
3. `docs/FEATURE_TRACEABILITY_MATRIX.md` — every requirement ID (`REQ-001`–`REQ-045`) must link to code, DB, API, tests, and evidence.

## Non-Negotiable Engineering Rules
1. **No Hallucinations:** Never mark a requirement `VERIFIED` without executed test evidence recorded in `docs/TEST_RESULTS.md`.
2. **No Hardcoded Production Data:** Video guest names (`Olabisi`, `Sharon`), property names (`smartcribs apartments`), passwords (`sweetandsour`), or static weather must NEVER be seeded in `NODE_ENV=production`. Development seed data must be gated behind an explicit seed script or `NODE_ENV=development`.
3. **Strict Tenant Isolation:** Every admin API endpoint must verify authentication, role permissions, and property scope (`canAccessProperty`).
4. **Guest Privacy:** Guest photos and PII must be protected from unauthenticated access and automatically purged upon checkout. Offline TVs must suppress expired guest data.
5. **TV-First Navigation:** Every TV interaction must work via D-pad arrow keys, Enter/OK, and Back/Escape with visible focus indicators and automatic return to main display after inactivity.
6. **Phase Gate Discipline:** Complete phases 0 → 8 in order. Run `npm run typecheck`, `npm test`, and `npm run build` at every phase gate, and update `docs/IMPLEMENTATION_STATUS.md` and `docs/FEATURE_TRACEABILITY_MATRIX.md`.
7. **Honest Blocker Reporting:** Hardware tests (physical TV remote, HDMI-CEC) or external APIs requiring unavailable credentials/network must be explicitly marked `BLOCKED`, never simulated as passed.
