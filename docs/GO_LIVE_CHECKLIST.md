# Go-live checklist

What must be true before the first real guest sees a TV. Written 2026-12-13. Each item says who can do it and how it is checked. Details are in `docs/DEPLOYMENT_GUIDE.md`; open defects and blockers in `docs/KNOWN_ISSUES.md`.

## 1. Decisions only the owner can make
| Item | Why it matters | Status |
| :--- | :--- | :--- |
| Hosting: Render paid instance with a persistent disk (DEC-013), or own server / Mini PC with Docker | On Render's free plan the database and uploads are wiped on every deploy | Waiting for owner |
| Room screen device | Decides how the TV page is installed | **Decided 2026-12-13: Android TV box on HDMI 3 (DEC-043).** Pilot box still to be bought and tested |
| Logo and real room photos (welcome, checkout) uploaded per property | The video's look depends on them; without them the TV shows drawn placeholders | Waiting for owner |
| Domain name and HTTPS | Release Android builds refuse a non-HTTPS server; staff log in over it | Waiting for owner |
| Booking feeds: Airbnb/Booking.com export links, PMS access | REQ-038 stays BLOCKED until a real feed passes `LIVE-ICAL-OWNER` | Waiting for owner: add the `LIVE_ICAL_FEEDS` repository secret (guide §5) |

## 2. Server setup
- [ ] `JWT_SECRET` generated (`openssl rand -hex 32`) and stored in a password manager. The server refuses weak values. Losing it means re-pairing every TV.
- [ ] `DEFAULT_ADMIN_EMAIL` set; admin password either set (12+ characters) or read once from the first start-up log, then changed.
- [ ] `TRUST_PROXY=1` if anything (Render, nginx, Caddy, Cloudflare) sits in front of the server. Check: the start-up log has no `[config] TRUST_PROXY` warning and no "Requests carry X-Forwarded-For" warning.
- [ ] `WEATHER_USER_AGENT` set to your app name and contact. Check: no `[config] WEATHER_USER_AGENT` warning.
- [ ] Data directory on persistent storage (Docker volume / Render disk). Check: restart the server and see the same properties.
- [ ] Each property's time zone and check-out time set correctly (they drive the checkout erase).

## 3. TVs
Chosen set-up: an Android TV box on each TV's HDMI 3 (DEC-043, guide §4).
- [ ] One pilot box bought (Android 10+, home app can be changed), powered from an unswitched wall socket — not the TV's USB port.
- [ ] `bash android-tv-app/provision.sh app-release.apk` on the pilot box ends with `== result: PASS` (it reports if the kiosk cannot become the home screen; then choose another box model before buying more).
- [ ] TV hotel/service menu: power-on input = the box's HDMI port, power-on state = on, HDMI-CEC on.
- [ ] Key card in → welcome screen within about 4 s; the TV remote's ▼, arrows, OK and Back drive the guide.
- [ ] Pair each TV from the dashboard; switch the TV off and on and confirm it returns to its room, not to the pairing code.
- [ ] Pilot one real room for a full stay: check-in greeting, guide navigation with the real remote, checkout at the deadline (guest name gone from the TV).

## 4. Backups
- [ ] `npm run backup` scheduled (hourly or nightly) — guide §6.
- [ ] Backups copied off the server to encrypted, access-controlled storage.
- [ ] A restore rehearsed once onto a spare machine with `npm run restore -- <backup> --verify-only` and then a full restore (`npm run test:docker` does this automatically on every CI run).
- [ ] Retention decided: backups keep guests who were erased at checkout until the backup is deleted.

## 5. Monitoring
- [ ] An uptime check on `GET /api/health` (any external uptime service), alerting someone by email or phone.
- [ ] Someone reads the server log after each deploy: `[config]` warnings, `[auth]` warnings, sync errors.
- [ ] The dashboard's device list is checked daily during the first weeks: a TV shown offline for more than a few minutes needs a look.

## 6. Already checked by automated tests (no action needed)
Every push runs: type check, 94 unit/API tests, audit suite, build, ten browser suites (including Samsung/LG remote Back keys), Docker production smoke with backup and restore, Android TV emulator, live MET Norway weather and a public iCal feed. See `docs/TEST_RESULTS.md`.

## 7. Still blocked — cannot be checked without the owner
- REQ-038: the property's own booking feeds and PMS credentials.
- REQ-044: physical TV, IR/Bluetooth remote, HDMI-CEC wake.
