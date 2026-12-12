# Product Requirements Document (PRD)
## Smart Apartment Guest Experience & Hospitality TV Management System

### 1. Executive Summary
This platform enables hotels and short-let apartments to transform standard commercial or consumer TVs (via Smart TV apps or Mini PCs connected over HDMI) into personalized, automated hospitality welcome displays managed centrally from a multi-tenant cloud administrative dashboard.

### 2. User Roles & Personas
1. **Super Administrator (`super_admin`):** Platform operator managing multiple properties, global templates, user roles, and system-wide monitoring.
2. **Property Administrator (`manager`):** Hotel/short-let owner or general manager configuring property branding, rooms, Wi-Fi, amenities, house rules, guest guide, integrations, and property staff.
3. **Reception / Front Desk (`receptionist`):** Daily operations staff managing guest profiles, reservations, check-in/check-out, birthday/special occasion setups, and guest service requests.
4. **Guest (In-Room TV & Mobile Companion):** Views personalized welcome/occasion/checkout screens on the room TV via remote control and optionally scans QR codes for Wi-Fi or mobile concierge services.
5. **Television Device (`device`):** Authenticated Smart TV or Mini PC client paired to a specific room via a revocable device token.

### 3. Core Functional Scope (Requirement IDs)
- **REQ-001 – REQ-015:** 16:9 Smart Television Interface, operational states (Welcome, Special Occasion, Checkout, Unoccupied, Offline, Maintenance, Pairing), and full D-pad remote navigation.
- **REQ-016 – REQ-021:** Full reservation lifecycle, conflict prevention, scheduled special occasions, deterministic screen priority engine, automatic checkout PII purge, and offline expired-data suppression.
- **REQ-022 – REQ-031:** Super Admin, Property Admin, and Reception dashboards; property/room/guest/reservation CRUD; live TV preview; templates, schedules, overrides; protected media library; device pairing & revocation; tenant-scoped audit logs.
- **REQ-032 – REQ-040:** Normalized relational database (19 core entities + migrations), strict server-side RBAC & property isolation, enforced device tokens, tokenized mobile concierge, upload security, SSE real-time sync, iCal/PMS webhooks, separated dev seed data.
- **REQ-041 – REQ-045:** Automated unit/integration/E2E tests (29 mandatory scenarios), 1920×1080 visual comparison against reference video, hardware verification tracking, Docker deployment verification.

### 4. Explicitly Demonstrated vs. Supporting Requirements
- **Explicitly Demonstrated in Reference Video:** Key-card power-on → HDMI3 1080p@60Hz welcome screen, personalized greeting (`Welcome, {Name}`), DND instructions, stay dates & night count, checkout date/time, amenities with icons, Wi-Fi QR + SSID/password, MET Norway 3-day weather, house rules & quiet hours, `Press ▼ for the guest guide`, Birthday takeover with uploaded portrait & custom message, automatic Checkout Day screen with numbered checklist & farewell banner.
- **Proposed Supporting Functionality:** Multi-tenant RBAC dashboards, standalone guest & reservation tables with conflict prevention, display templates & schedules, device pairing & revocation, Airbnb/Booking iCal & PMS webhooks, Mobile Guest Concierge QR portal, analytics telemetry, Docker & Android TV/Mini PC kiosk kits.

### 5. Documented Ambiguities & Clarifications Needed
- **AMB-01 (Hardware Key-Card Integration):** Video shows an RFID key-card power switch restoring room power and TV showing `HDMI3 1920*1080P @ 60Hz`. Confirm whether production sites will wire Mini PCs/Android boxes to unswitched power (instant wake) or switched power (cold boot).
- **AMB-02 (Target Production Database):** Local/on-premise deployments can run SQLite, while multi-hotel cloud SaaS requires PostgreSQL. Confirm whether PostgreSQL should be the primary runtime driver in Phase 1 remediation.
- **AMB-03 (Streaming App Launch Policy):** Confirm whether guests should launch native Netflix/YouTube apps from the Guest Guide and whether Android Device Owner auto-wipe on checkout is required for initial rollout.
