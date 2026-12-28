# Video Feature Inventory
**Source Video:** `telegram-cloud-document-4-5827866846501544941.mp4` (Duration: 02:31, inspected directly via multimodal frame & audio analysis)

## Frame-by-Frame Extraction

| Timestamp | Observed Event / Screen | Extracted UI Elements & Labels | Requirement IDs |
| :--- | :--- | :--- | :--- |
| `00:00–00:02` | Key-Card Power Switch | Contactless RFID card inserted into wall power switch (`CONTACTLESS CARD INSERT TO GAIN POWER`, branded `smartcribs`). | REQ-044 |
| `00:03–00:05` | Room Power-On & TV Wake | Ambient wall/floor LEDs turn on; TV auto-powers on and displays OSD `HDMI3 1920*1080P @ 60Hz`. | REQ-001, REQ-044 |
| `00:05–01:10` | **Screen 1: Personalized Welcome** | **Left (~37%):** Full-bleed warm room photo fading horizontally into burgundy backdrop; bottom-left live clock (`7:58 PM`) & date (`WED 9 DEC`). | REQ-001, REQ-004, REQ-008 |
| `00:12–00:25` | Brand & Guest Greeting | Logo badge (`sf`), property name (`smartcribs apartments`), subtitle (`MINI DUPLEX · LAGOS`), headline (`Welcome, Olabisi`), welcome note with DND switch instruction. | REQ-002, REQ-003 |
| `00:26–00:39` | Stay Card & Amenities | Rounded frosted stay pill: `Your stay: Wed 9 Dec → Fri 11 Dec (2 nights)` \| `Checkout: Fri 11 Dec, 11:00 AM`. 5 amenity columns with icons: `Wi-Fi (Fast and free)`, `Smart TV (Apps & streaming)`, `Gym (Lift Weight)`, `Pool (Exciting)`, `Kitchen (Free Breakfast)`. | REQ-005, REQ-006 |
| `00:40–00:50` | House Rules & Guide Prompt | Bottom frosted bar: `No smoking`, `No loud visitors`, `No pets`, `Keep it quiet at night`, `Quiet hours 22:00–07:00`, `Press ▼ for the guest guide`. | REQ-010, REQ-011, REQ-015 |
| `00:51–01:05` | Wi-Fi QR & Weather Panel | Right column top: `Connect to Wi-Fi` card with scannable QR code, `Network`, `Password`. Right column bottom: Weather card (`28°`, `Now · Lagos State`, 3-day forecast `Today`, `Thu`, `Fri`, attributed to `MET Norway`). | REQ-007, REQ-009 |
| `01:11–01:50` | **Screen 2: Birthday Takeover** | Card-insert wake (`HDMI3 1920*1080P @ 60Hz`). Left photo replaced by high-res uploaded guest portrait. Headline becomes `Happy Birthday, Sharon` with custom message (`Plans have been made to make today a memorable one. More surprises are coming.`). Stay card, amenities, Wi-Fi QR, weather, and rules remain visible. | REQ-004, REQ-012, REQ-018 |
| `01:51–02:31` | **Screen 3: Checkout Day Screen** | Automatic switch on checkout date. Left photo changes to luggage/farewell room image. Headline: `Checkout today by 11:00 PM` (configurable time), thank-you message (`Thank you for staying with us, Olabisi! We hope you enjoyed your stay.`), numbered `Before you leave` card (1. check wardrobe, 2. drop room card at reception). Bottom bar becomes farewell message (`We are sad to see you leave but above all we truly appreciate your stay.`) + WhatsApp contact on right. | REQ-013, REQ-016, REQ-019 |

## Strict Data Separation Rule
All sample names (`Olabisi`, `Sharon`), property names (`smartcribs apartments`), passwords (`sweetandsour`), phone numbers (`08026037662`), and temperatures (`28°`) observed in the video are **reference fixtures only** and must never be treated as permanent production data.

## Comparison with the built TV page (REQ-043, 2026-12-13)
The owner supplied the video on 2026-12-13 (151.5 s, 576×1024 portrait phone recording, SHA-256 `67ac35ad8f13b0c6774a9303755c1f53b702a29a6cf1c9cc335b2dbe3ddc3a8d`). It is **not committed**, and no frames are: it shows a real person's portrait, guest names and a Wi-Fi password. The TV page was rendered at 1920×1080 with dev seed data in each mode and compared with frames taken every 3 s. Because the video is filmed at an angle, the comparison covers layout, hierarchy and content, not pixels. Screenshots: `docs/audit-evidence/2026-12-13-video/`.

| Video | Built TV page | Result |
| :--- | :--- | :--- |
| 0:00–0:06 key card → room power → TV on, TV's own banner "HDMI3 1920*1080P @ 60Hz" | The picture comes from a device on HDMI 3 (Mini PC / Android box), not the TV's browser. The page does not imitate the TV's banner (AUD-038) | Hardware part: REQ-044 (BLOCKED) |
| Left: room photo, clock and date over it, fading into burgundy before the text | Same structure; welcome/checkout photos and logo are uploaded per property (Property Settings). **Defect found:** the picture faded out at 46% of the width while the text starts at 35%, so the dev placeholder drawings ran behind the headline, the stay card and "Thank you…" (`before-fix-*.png`). Now it is gone by 34% | **Fixed**; `VIDEO-HERO-CLEAR-OF-TEXT` fails on the old layout (hero right edge 883 px > text 672 px) and passes now (653 ≤ 672) |
| Logo, property name, "MINI DUPLEX · LAGOS", "Welcome, Olabisi", welcome note with DO NOT DISTURB | Same order and wording from property/guest data | Match |
| Stay card "Wed 9 Dec → Fri 11 Dec, 2 nights" \| "Checkout Fri 11 Dec, 11:00 AM" | Same two facts and wording ("Your stay · 2 nights", "Wed 9 Dec – Fri 11 Dec"; "Checkout"); since DEC-047 shown as large text without the frosted card | Match; no card |
| Five amenities with icon and subtitle | Same, from property settings | Match |
| Wi-Fi card with QR, network, password; weather card "Now · Lagos State", today + 2 days, MET Norway | Same right column; live MET Norway (checked in CI, REQ-009). Shown as "Weather unavailable" in the comparison screenshots only because this sandbox cannot reach MET | Match |
| Bottom bar: rules, quiet hours, "Press ▼ for the guest guide"; right: "Need this display?" / WhatsApp contact | Same rules; right side shows the property's WhatsApp contact. The bar spans the full width (video: from the text column). Since the 2026-12-27 redesign (DEC-047) the prompt reads "▼ Guest guide" with the ▼ key drawn as a button, accessible name "Press down for the guest guide" | Match; minor layout and wording difference |
| 1:11–1:50 "Happy Birthday, Sharon", guest portrait replaces the photo, rest unchanged | Occasion mode with an uploaded private portrait (REQ-012/018/019, verified earlier); dev seed uses a placeholder picture | Match |
| 1:51–2:31 "Checkout today by 11:00 PM", "Thank you for staying with us, Olabisi!", numbered "Before you leave", farewell line, WhatsApp | Checkout mode on the checkout date until the deadline, then vacant and erased (DEC-031); checklist items configurable (dev seed has 3) | Match |
| Clock "8:04 PM", "WED 9 DEC" | Same time format, property time zone. Since DEC-047 the date is in sentence case ("Wed 9 Dec") and both are larger | Match; date in sentence case |

Not compared: the room photos themselves (owner uploads them), and how the real TV behaves at power-on (REQ-044).

### Layout change on 2026-12-28 (DEC-049)
The owner asked for the home screen to be redesigned entirely, so it **no longer follows the video's layout**. What changed against the table above:
- The picture is now a framed panel on the right instead of a strip on the left fading into the background; the guest's portrait in Special Occasion Mode fills that panel.
- The clock and date are at the top right of the text column instead of over the picture; the weather sits under them.
- The Wi-Fi QR, network and password are a white card on the lower edge of the picture instead of a panel in a right-hand column.
- Stay dates, checkout and the five amenities stay in the text column, below the welcome message, as in the video.
Unchanged: every piece of content and its wording (greeting, DO NOT DISTURB note, stay and checkout facts, amenities, Wi-Fi, three-day MET Norway weather, rules and quiet hours, guide key, WhatsApp contact), the birthday and checkout screens' content, and the rule that the picture never runs behind the headline (`VIDEO-HERO-CLEAR-OF-TEXT`, now a no-overlap check). Screenshots: `docs/audit-evidence/2026-12-28-tv-home-layout/`.
