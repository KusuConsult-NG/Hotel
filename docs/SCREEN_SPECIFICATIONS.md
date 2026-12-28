# Screen Specifications (1920 × 1080 TV & Admin Interfaces)

## 1. Smart Television Display (16:9 Landscape, 1920 × 1080)
- **Scale:** Composed at 1920 × 1080 with `1rem = 16px`. While a TV page is open the root font size is `100vw / 120`, so a 1280 px or 960 px TV browser shows the same composition, smaller, instead of reflowing (DEC-047). Sizes below are at 1920.
- **Reading size:** Read from about 3 m. Nothing a guest needs to read is smaller than 20 px; body text 26 px; weather provenance line 16 px.
- **TV Safe Area:** 56px horizontal padding; 64px top and 40px bottom above the bottom band, so no text clips on overscanning hotel TVs.
- **3-Column Grid Layout** (columns `560px | flexible | 400px`, 56px gaps; one fixed row, so the bottom band can never push the columns down):
  - **Left Column:** Full-bleed hero image across 34% of the width (`object-cover`; `object-top` for guest portraits), feathered out before the text column starts at 672px (`VIDEO-HERO-CLEAR-OF-TEXT`), with a bottom shade for the live Clock (`96px` light, soft shadow) and Date (`26px`, sentence case, e.g. `Sun 27 Dec`).
  - **Center Column:** Property logo badge (`56×56`) beside the property name (`28px`) and wing · city line (`22px`); primary headline (`76px` bold, `64px` when longer than 26 characters); greeting/message (`26px`, at most 3 lines); stay dates as two label/value pairs (`20px` / `30px`, no card) OR the numbered checkout checklist (`26px` items); 5-column amenities strip (`36px` one-colour icon, `22px` title, `20px` subtitle). Content starts at the top, aligned with the right column.
  - **Right Column:** `Connect to Wi-Fi` panel (QR at least `156×156`, `200×200` at 1920, on a white quiet zone; network and password each on their own line at `24px`, the password in a monospace face; security type on the password label row) above the `Weather` panel (current temperature `56px`, location, today + 2 days at `20px`, `MET Norway` attribution).
  - **Bottom Band (Full Width):** Dark band with house rules and quiet hours (`20px`, wrapping to a second line when a property has many), the guide key (`▼` on a white circle + `Guest guide`, `22px`; accessible name "Press down for the guest guide"), or the farewell message (`24px`) in Checkout Mode; concierge contact and the online/offline dot on the right.
- **No decoration:** no glow, no uppercase tracked labels, no frosted card around the stay dates or amenity icons. Ground colours are mixed from the property accent in script, not with CSS `color-mix()`.

### Required TV States (Deterministic Priority Order)
1. **Unpaired / Initial Setup (`/pair`):** Centered 6-character pairing code (`XXX-XXX`), pairing instructions, auto-redirect upon claim.
2. **Maintenance Mode (Priority 1):** Branded full-screen maintenance notice; suppresses all guest PII.
3. **Manual Override (Priority 2):** Admin-forced screen state or message with optional expiry.
4. **Checkout Reminder Mode (Priority 3):** Activates automatically on reservation checkout date in property timezone; shows checkout time, personalized thank-you, numbered checklist, farewell bar.
5. **Special Occasion Mode (Priority 4):** Activates automatically during configured `start_at`–`end_at` schedule window; displays uploaded guest photo, occasion headline, and custom message.
6. **Active Stay Welcome Mode (Priority 5):** Default checked-in guest state with personalized greeting, stay dates, night count, amenities, Wi-Fi QR, weather, rules.
7. **Unoccupied / Vacant Mode (Priority 6):** Generic branded property welcome with zero guest PII.
8. **Offline Mode:** Displays cached non-expired state with subtle offline indicator; **must suppress guest name/photo if current local clock exceeds cached reservation checkout deadline**.

### Guest Guide Overlay (DEC-048)
- **Frame:** Covers the whole screen (near-opaque dark ground over the home screen), inside the same safe area as the home screen (56px sides, 64px top, 40px bottom). Same rem scale as § 1.
- **Header:** `Guest guide` (`48px` bold) with the property name below (`22px`); on the right a `Back to return` button (`20px`).
- **Tabs:** `Everything`, `In-Room`, `Dining`, `Concierge`, `Apps & Cast` as pills (`22px`, one-colour icon); the selected tab is white, and while focus is on the tab row it also carries the amber ring. A key hint line (`20px`) under the tabs changes with the layer: tab row, card grid, or open card.
- **Guide cards:** Two columns beside a `400px` concierge column (the same column as the home screen's Wi-Fi panel). Each card: plain category in sentence case (`In the room`, `Dining`, `Concierge`, `Nearby`) with the highlight in amber (`20px`), title (`28px`), description (`22px`, at most 3 lines), `Press OK for details` on the focused card.
- **Open card:** Replaces the grid in the same column: category and position (`3 of 3`, `20px`), title (`52px`), highlight (`26px` amber), full description (`26px`), `Back to guide`.
- **Mobile concierge:** Title (`26px`), one line on what it is for, the stay's QR at `200×200` on white, `This code works only for your stay`. Without an active stay the QR box is not drawn; the panel says `Available after check-in`.
- **Apps & Cast:** Four tiles in a row (`30px` name, `20px` subtitle; the focused tile reads `Press OK to open`). Launch messages appear in an amber line above the tiles (`22px`).
- **No decoration:** no uppercase eyebrow or category badges, no glow, no scaling of focused items; focus is the amber ring alone.

### TV Remote Navigation & Focus Rules
- `ArrowDown`: Opens Interactive Guest Guide overlay from main display.
- `ArrowLeft` / `ArrowRight` / `ArrowUp` / `ArrowDown`: Moves clearly visible high-contrast focus ring (`ring-2 ring-amber-300`) across tabs and interactive cards.
- `Enter` / `OK`: Activates focused tab, card, or native app launcher.
- `Escape` / `Backspace` / `Back`: Closes overlay and returns to main display.
- **Inactivity Auto-Return:** Guest Guide automatically closes and returns to the main welcome screen after configurable inactivity (default: 120 seconds).

## 2. Administrative Dashboards
- **Super Admin:** All properties, global templates, user/role management, system health, cross-property audit log.
- **Property Admin (`manager`):** Assigned property branding, logo/background uploads, rooms, Wi-Fi, amenities, house rules, guest guide, templates, schedules, integrations, property staff, property-scoped audit logs.
- **Reception (`receptionist`):** Guest directory, reservations (create/edit/extend/check-in/check-out), special occasion setups, live TV preview, guest service request queue, device wake.
