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
