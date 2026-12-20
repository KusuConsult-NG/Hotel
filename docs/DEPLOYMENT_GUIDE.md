# Production Deployment Guide

> **Deployment gate (updated 2026-12-12, after the P0 stop-ship fixes).** The P0 security/privacy defects from `docs/INDEPENDENT_AUDIT_2026-12-12.md` are fixed and re-verified (`docs/audit-evidence/2026-12-12-p0-fixes/`). P1–P3 defects remain open (see `docs/KNOWN_ISSUES.md`); production use still requires owner sign-off on the guest-profile retention policy (AUD-042).

## 1. Environment Variables (`.env`)
Copy `.env.example` to `.env`:
- `PORT=3001`, `NODE_ENV=production`
- `JWT_SECRET` — **required**, 32+ random characters (`openssl rand -hex 32`). In production the server refuses to start with a short or placeholder value. If unset, a random secret is generated once and kept in `data/.jwt_secret` (persistent storage required).
- `DEFAULT_ADMIN_EMAIL` — initial super admin (created only when the users table is empty).
- `DEFAULT_ADMIN_PASSWORD` — optional; at least 12 characters and not a published default (e.g. `admin123`, `ChangeMeNow123!` are rejected and the server refuses to start). If empty, a random one-time password is printed **once** in the server log.
- `AUTO_CHECKOUT_GRACE_MINUTES` — optional, default `0`: minutes after the checkout deadline before a stay is purged automatically.
- `TRUST_PROXY` — set to the number of proxies in front of the server (usually `1`) when it runs behind Render, nginx, Caddy or Cloudflare; or a comma list of proxy addresses (`loopback`, `10.0.0.0/8`). Without it every visitor appears to come from the proxy, and the login lockout (10 failures in 5 minutes) then locks out **all** staff at once. Leave it empty when browsers connect to the server directly: trusting `X-Forwarded-For` without a proxy lets anyone pick their own address. `true` is refused for that reason. `render.yaml` sets `1`.
- `WEATHER_USER_AGENT` — your app name and contact for MET Norway, e.g. `YourHotelTV/1.0 ops@your-domain.example`. MET's terms ask each site to identify itself; without it requests use the project default.
- `BACKUP_DIR` (default `data/backups`) and `BACKUP_KEEP` (default 14) — see §6.
- At start-up in production the server prints a `[config]` warning for each of `TRUST_PROXY` / `WEATHER_USER_AGENT` that is missing, and for `ICAL_ALLOW_PRIVATE_HOSTS=1`. It also warns once if requests carry `X-Forwarded-For` while `TRUST_PROXY` is unset.
- Removed: `REQUIRE_DEVICE_TOKEN` (device tokens are always enforced) and `PMS_WEBHOOK_SECRET` (secrets are per property, generated in the dashboard: Room → Integrations → *Generate secret*; shown once, stored hashed).

### Account safety at boot
On every production boot, active accounts whose password is a published default are **deactivated** and logged. Re-enable an account with a new password:
```bash
npm run admin:reset-password -- admin@example.com
```
(in Docker: `docker compose exec smart-hotel-tv tsx scripts/reset-admin-password.ts admin@example.com`). The command prints a strong random password once, or uses `NEW_PASSWORD` if set.

### Upgrading an existing deployment
- Every TV must be **paired** (device tokens are mandatory). Screens that were opened as plain `/tv/<room>` URLs now redirect to `/pair`; claim the code in the dashboard.
- Generate a PMS webhook secret per property and update the PMS configuration; the old global secret no longer works.
- If the deployment ever ran with a committed or default credential (`admin123`, `ChangeMeNow123!`, the compose `JWT_SECRET` placeholder), rotate `JWT_SECRET` (this invalidates all sessions and device tokens, so re-pair TVs) and reset every admin password.

## 2. Docker Deployment
```bash
docker compose up -d --build
```
- Exposes HTTP API + built SPA on port `3001` (terminate TLS via Nginx / Caddy / Cloudflare Tunnel).
- Persists SQLite database and media uploads in `./data` (must be a persistent volume).
- `docker compose` refuses to start unless `JWT_SECRET` is set (no default value).
- The image's HEALTHCHECK probes `http://127.0.0.1:3001/api/health` (not `localhost`, which can resolve to IPv6 `::1` while the server listens on IPv4).
- The container runs as root so that a bind-mounted `./data` stays writable; run it with `--user` and a matching directory owner if your policy requires a non-root process.
- Verify an image with `npm run test:docker` (`tests/deploy/docker-smoke.sh`, needs Docker and Node 22): weak-secret refusal, health, SPA/API, no seed data, setup flow, restart persistence, backup in the running container and restore onto an empty volume, one-time admin password, compose check. CI runs it on every push.

## 2b. Render Deployment
`render.yaml` declares a persistent disk mounted at `/app/data` (SQLite DB + uploads). Render disks are only available on paid instance types, so the blueprint uses `plan: starter`. On the free plan the filesystem is wiped on every deploy/restart, which loses all guests, pairings and uploads. `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` are `sync: false`: set them in the Render dashboard, never in git.
- Healthcheck polls `GET /api/health`.

### Render runbook (prepared 2026-12-20, not yet run)
Workspace: **Kusuconsult** (its other services, `ace-web` and `ace-api`, are unrelated and are left alone). There is no `smart-hotel-tv` service yet.

**Before you start.** Approve the cost (DEC-013): a paid `starter` instance plus a 1 GB disk, billed by Render. Render must be able to read the private repo `KusuConsult-NG/Hotel`: connect GitHub under Render → Account Settings → Git Deployment Credentials.

**1. Create the Blueprint.** Render dashboard → New → Blueprint → repo `KusuConsult-NG/Hotel`, branch `main`, file `render.yaml`. Render shows a plan: one web service `smart-hotel-tv` (Docker, Frankfurt) and one disk `smart-hotel-tv-data` at `/app/data`. Nothing is created or billed until you approve it. With auto-sync on, every later merge to `main` deploys automatically.

**2. Fill in the values Render asks for** (`sync: false` in `render.yaml`; never commit them):
| Variable | Value |
| :--- | :--- |
| `DEFAULT_ADMIN_EMAIL` | the owner's admin login email |
| `DEFAULT_ADMIN_PASSWORD` | leave empty: a one-time password is printed once in the first log (step 4). Or 12+ characters, not a published default |
| `WEATHER_USER_AGENT` | `<YourHotelName>TV/1.0 <ops contact email>` |

`JWT_SECRET` is generated by Render (`generateValue`) and passes the server's strength check. **Copy it into the password manager** right after the first deploy: backups are useless for paired TVs without it, and changing it signs every TV and staff member out. `NODE_ENV=production` and `TRUST_PROXY=1` come from the file.

**3. Approve and wait for the first deploy** (Docker build, a few minutes). The service is live when its health check (`/api/health`) passes.

**4. After the first deploy, check:**
- [ ] Service log: copy the one-time admin password if one was printed, sign in, and change it.
- [ ] Service log: no `[config]` warnings and no `Requests carry X-Forwarded-For` warning. **`TRUST_PROXY=1` has not been checked on a live Render service yet.** To check it, use a test account: on one computer enter a wrong password 10 times (that computer is now locked out for 5 minutes), then sign in correctly from a phone on mobile data. The phone must get in. If it is locked out too, every visitor looks like the same address, so the proxy setting is wrong; report it before going further.
- [ ] `https://<service>.onrender.com/api/health` returns OK; `/tv-check.html` opens on the owner's TV models.
- [ ] Restart the service (Manual Deploy → Restart) and confirm the property you created is still there (the disk is persistent).
- [ ] Note the HTTPS address: the signed Android release build needs it (`-PkioskServerUrl=https://…`, §4). A custom domain (Settings → Custom Domains) can be added before the TVs are paired; changing the address later means rebuilding the APK.

**Free plan for now (DEC-044, owner's choice 2026-12-20).** `render.yaml` currently uses `plan: free` with no disk, because the workspace has no payment method yet. Every deploy, restart and wake-up after idling wipes all properties, staff accounts, guests and pairings, and the server starts empty: **no real guests or real TVs until the paid plan.** It runs in production mode, so there is no sample data. Set `DEFAULT_ADMIN_PASSWORD` to keep the same login after each wipe; otherwise a new one-time password appears in the log after every wipe. Free services go to sleep when idle and take a while to wake up. In the steps above, skip the cost approval and the restart-persistence check until the paid plan.

**Moving to the paid plan later:** add a payment method, then in `render.yaml` change `plan: free` to `plan: starter` and uncomment the `disk:` block. The Blueprint updates the same service, so its `onrender.com` address and the Android build's server address stay the same. Data from the free period is not carried over (there is none to keep).

**Things specific to Render**
- **Brief downtime on each deploy.** Render does not run two copies of a service that has a disk, so each deploy stops the old one before starting the new one. Paired TVs keep showing their cached screen and reconnect by themselves. Deploy outside guest arrival times.
- **Backups.** The disk is attached only to this service, so `npm run backup` must run inside it: Render Shell → `npm run backup`. That copy is on the same disk, so it is lost with the disk. Check the disk's snapshot settings in the dashboard and copy backups off Render regularly (§6). No automatic off-site backup exists yet; that is still a go-live checklist item.
- **Old deployment.** `docs/KNOWN_ISSUES.md` asks for `JWT_SECRET` to be rotated on an earlier Render deployment. That deployment is not in the Kusuconsult workspace: if it lives in another Render account, delete it or rotate its secret there.

## 3. Mini PC Room Client Deployment
Follow `kiosk/SETUP_GUIDE.md` using `kiosk/mini-pc-kiosk.sh` and `kiosk/smart-hotel-tv.service` (Ubuntu/Debian) or Edge/Chrome `--kiosk` (Windows). Keep Mini PC on unswitched power behind the TV for 2–4 second wake latency when key card powers the TV.

## 4. Android TV box on HDMI (chosen set-up, DEC-043)
Each room gets an Android TV box on the TV's HDMI 3, as in the reference video. The TV remote's keys reach the box over HDMI-CEC, so "Press ▼ for the guest guide" works with the TV's own remote.

**Hardware per room**
- An Android TV box (Android 10 or newer) whose **home app can be changed**. Plain Android TV boxes usually allow it; Google TV devices may not without MDM/device-owner set-up. Run `provision.sh` on the pilot box before buying more: it reports whether the kiosk became the home screen.
- Power the box from an **unswitched wall socket with its own adapter, not from the TV's USB port**: the key card cuts the TV's power, and the box must stay on so the screen is ready 2–4 s after the card goes in.
- Ethernet if possible; otherwise staff Wi-Fi, not guest Wi-Fi.

**Build the app for your server** (once hosting is decided): `gradle :app:assembleRelease -PkioskServerUrl=https://tv.yourhotel.com`. Release builds refuse a non-HTTPS URL; debug builds point at `http://10.0.2.2:3001`, the emulator's host. A release build also needs a signing key, kept as a CI secret.

**Set up each box** from a laptop with `adb` (enable Developer options → USB/Network debugging on the box, then `adb connect <box-ip>:5555`):
```bash
bash android-tv-app/provision.sh app-release.apk
```
It installs the kiosk as the home screen, disables the stock launchers, turns off the screensaver, display timeout and sleep timer, keeps the box awake while powered, exempts the kiosk from battery saving, keeps HDMI-CEC on but stops the box switching itself off when the TV goes to standby, and turns on network time. It then reads every setting back and ends with `== result: PASS` or lists what failed. CI runs it on the Android TV emulator before the kiosk E2E.

**Clearing streaming-app logins at checkout (optional, needs device owner).** If guests may sign in to Netflix, YouTube or Prime Video on the box, the kiosk can clear those apps' data when the room is checked out, but only as Android *device owner* (Android 9+). Android allows that only on a box with **no Google account signed in**, so do it on a freshly reset box, before signing anything in:
```bash
DEVICE_OWNER=1 bash android-tv-app/provision.sh app-release.apk
```
It then reports `kiosk is device owner`. **Not every Android TV box allows this:** many Android TV builds do not declare the `android.software.device_admin` feature, and then Android refuses any device owner. `provision.sh` prints whether the feature is present; with `DEVICE_OWNER=1` on a box without it, provisioning fails with "this box does not support device owner". Check this on the pilot box before choosing a model if the checkout wipe matters to you. Device owner is removed only by a factory reset. Without it, provisioning still passes and only prints that checkout will not clear streaming-app logins. CI provisions the emulator this way and checks the bridge (`EMU-DEVICE-OWNER-WIPE`); clearing a real Netflix/Prime login needs a real box (BLOCKED until the pilot).

**On the TV** (hotel/service menu): power-on input = the box's HDMI port, power-on state = on, HDMI-CEC on (Samsung Anynet+, LG SimpLink, Sony Bravia Sync, Hisense/TCL CEC Control). Then pair the room from the dashboard. After pairing, the kiosk reopens its room after any restart (DEC-038).

**By hand on the box:** turn off automatic app updates in the Play Store, so an update does not interrupt a guest.

**Pilot checks** (real TV, real remote — REQ-044): key card in → welcome screen within ~4 s; ▼, arrows, OK and Back on the TV remote drive the guide; unplug the box's power and plug it back in → room screen returns by itself; network cable out → cached screen stays, guest data disappears after checkout; a full stay (check-in, occasion, checkout day).

## 5. Verifying the property's own booking calendars (REQ-038)
Calendar export links contain an access token: anyone with the link can read the bookings. Keep them out of chat, tickets and git.
1. Airbnb: Calendar → Availability → Connect calendars → Export calendar → copy the link. Booking.com extranet: Rates & Availability → Sync calendars → Export calendar → copy the link. Other OTAs: their "export iCal" link.
2. GitHub → repository → Settings → Secrets and variables → Actions → New repository secret, name `LIVE_ICAL_FEEDS`, value: the links, one per line.
3. Run the CI workflow (push or "Run workflow"). The `Live MET Norway weather and public iCal feed` job runs `LIVE-ICAL-OWNER` and prints only host, a short hash and counts.
4. To use a feed in production, paste the same link into the room's iCal field in the admin dashboard.

## 6. Backups and restore
Everything lives in `data/`: the SQLite database (`hotel-tv.db`) and `uploads/`. A backup is a consistent copy of both, taken while the server runs.

```bash
npm run backup
```
(in Docker: `docker compose exec smart-hotel-tv npm run backup`). It writes `data/backups/backup-<UTC time>/` with `hotel-tv.db` (an SQLite `VACUUM INTO` snapshot, safe during writes), `uploads/` and `manifest.json` (SHA-256 of the database, row counts, file counts, integrity check result). Folders are `0700` and files `0600`; the newest `BACKUP_KEEP` (14) are kept.

- **Run it on a schedule**, e.g. hourly or nightly cron on the host: `docker compose exec -T smart-hotel-tv npm run --silent backup`.
- **Copy backups off the server.** A backup on the same disk is lost with the disk. On Render, also check the service's disk snapshot settings.
- **Backups hold guest personal data and password hashes.** Store them encrypted, restrict who can read them, and delete old ones: guests erased at checkout are still in backups taken before their checkout.
- **Keep `JWT_SECRET` with the backups** (in your password manager, not next to the files). Paired TVs' device tokens are signed with it.

Restore (stop the server first):
```bash
npm run restore -- data/backups/backup-20261213T083024Z --verify-only
npm run restore -- data/backups/backup-20261213T083024Z            # refuses if a database exists
npm run restore -- data/backups/backup-20261213T083024Z --force    # replaces it
```
The backup is verified first (manifest, checksum, `PRAGMA integrity_check`, row counts); a damaged or edited backup is refused and nothing is changed. With `--force`, the current database (and its `-wal`/`-shm` files) and `uploads/` are moved aside to `*.pre-restore-<time>`, not deleted. Start the server with the **same `JWT_SECRET`** as when the backup was taken: TVs and staff carry on. With a different secret the data comes back, but staff sign in again and **every TV must be paired again**. `npm run test:docker` checks both cases.

## 7. Smart TVs (Samsung Tizen, LG webOS, Hisense VIDAA and others)
In the owner's reference video the TV shows "HDMI3 1920*1080P @ 60Hz" as it wakes: the screen comes from a device on HDMI 3 (Mini PC or Android TV box, §3–4), and the TV only has to switch on to that input when the key card powers the room. That set-up does not depend on the TV's own browser. The rest of this section applies only if the TV's built-in browser is used instead.

If the room screens are not Android TV, the TV page runs in the TV's own web browser (or a packaged web app). Before buying or installing, open **`https://<your server>/tv-check.html`** in that browser on one TV of each model. The page uses plain old JavaScript and CSS so it opens on old browsers, and shows:
- **Supported** (green), **Works, but looks wrong** (amber: the TV page runs but without its styling) or **Not supported** (red: missing features the TV page cannot do without);
- the browser engine and version, screen size, each feature checked, and a one-line summary code;
- the keys the remote sends (press the arrows, OK and Back). The TV page understands the standard keys plus Samsung's Back (`10009`) and LG's Back (`461`).

Send a photo of the screen (or the summary code) to whoever maintains the system. The TV page's styling needs Chromium 111 or newer (Tailwind CSS 4: `@layer`, `oklch()`, `color-mix()`). Many TVs sold before 2025 ship an older engine, so expect amber on older models; the fix is a compatibility build of the CSS, decided once a real TV model has been checked.

Also check on the real TV, because the page cannot: whether the browser can be made to open the TV page at power-on and stay in full screen (often needs the maker's hotel/"Pro" mode or a packaged app), whether Back leaves the browser instead of reaching the page, and screen sleep settings. An Android TV box on HDMI (§4, the chosen set-up) avoids all of this.

