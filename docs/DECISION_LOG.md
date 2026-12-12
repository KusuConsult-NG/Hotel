# Architecture & Engineering Decision Log

| ID | Date | Decision | Rationale | Status |
| :--- | :--- | :--- | :--- | :--- |
| DEC-001 | 2026-12-11 | Use HDMI player (Android TV / Mini PC) + standard TV instead of proprietary hospitality TV SDKs | Reference video explicitly shows `HDMI3 1920*1080P @ 60Hz`; works across all consumer/commercial TVs at ~$45–$80/room. | Active |
| DEC-002 | 2026-12-11 | Use Server-Sent Events (SSE) for Dashboard → TV real-time push | Simpler than WebSockets through hotel proxies/NAT, native auto-reconnect via `EventSource`. | Active |
| DEC-003 | 2026-12-11 | Use MET Norway Locationforecast 2.0 for weather | Matches the exact `MET Norway` attribution visible in the reference video; free, global, no secret API key required. | Active |
| DEC-004 | 2026-12-11 | Use Node's built-in `node:sqlite` for local runtime + `db/schema.sql` for PostgreSQL | Zero native build toolchain dependencies locally; needs schema normalization in Phase 1 remediation to match all 19 directive tables. | Needs Remediation |
| DEC-005 | 2026-12-12 | Gate all development seed data behind explicit dev script; never auto-seed video fixtures in production | Required by Directive Section 2 & 5 to prevent hardcoded video names/passwords from leaking into production. | Approved for Phase 1 Remediation |
