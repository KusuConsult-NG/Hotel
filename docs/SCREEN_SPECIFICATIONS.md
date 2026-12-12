# Screen Specifications (1920 × 1080 TV & Admin Interfaces)

## 1. Smart Television Display (16:9 Landscape, 1920 × 1080)
- **TV Safe Area:** Minimum 40px–56px horizontal padding and 32px–40px vertical padding so no text clips on overscanning hotel TVs.
- **3-Column Grid Layout:**
  - **Left Column (~37%):** Full-bleed hero image (`object-cover`; `object-top` for guest portraits) with smooth right-edge gradient feather into property accent backdrop + bottom vignette for live Clock (`60px` light) and Date (`14px` tracked uppercase).
  - **Center Column (~40%):** Property logo badge (`44×44`), property name & wing/city subtitle, primary headline (`48–52px` bold), greeting/message (`16px`), frosted stay dates card OR numbered checkout checklist card, and 5-column amenities strip.
  - **Right Column (~23%):** Frosted `Connect to Wi-Fi` card (minimum `156×156` high-contrast QR on white background + SSID/Password) stacked above frosted `Weather` card (current temp, location, 3-day high/low forecast, `MET Norway` attribution).
  - **Bottom Bar (Full Width):** Frosted dark bar displaying house rules + quiet hours + `Press ▼ for the guest guide` (or farewell message in Checkout Mode) + concierge contact + subtle online/offline dot.

### Required TV States (Deterministic Priority Order)
1. **Unpaired / Initial Setup (`/pair`):** Centered 6-character pairing code (`XXX-XXX`), pairing instructions, auto-redirect upon claim.
2. **Maintenance Mode (Priority 1):** Branded full-screen maintenance notice; suppresses all guest PII.
3. **Manual Override (Priority 2):** Admin-forced screen state or message with optional expiry.
4. **Checkout Reminder Mode (Priority 3):** Activates automatically on reservation checkout date in property timezone; shows checkout time, personalized thank-you, numbered checklist, farewell bar.
5. **Special Occasion Mode (Priority 4):** Activates automatically during configured `start_at`–`end_at` schedule window; displays uploaded guest photo, occasion headline, and custom message.
6. **Active Stay Welcome Mode (Priority 5):** Default checked-in guest state with personalized greeting, stay dates, night count, amenities, Wi-Fi QR, weather, rules.
7. **Unoccupied / Vacant Mode (Priority 6):** Generic branded property welcome with zero guest PII.
8. **Offline Mode:** Displays cached non-expired state with subtle offline indicator; **must suppress guest name/photo if current local clock exceeds cached reservation checkout deadline**.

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
