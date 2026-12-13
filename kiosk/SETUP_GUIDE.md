# Smart TV & Mini PC Deployment Guide

This guide covers deploying the Smart Hotel TV display in real hotel rooms and short-let apartments across both **Smart TVs** and **Mini PCs**.

---

## 1. Mini PC Setup (Ubuntu / Debian / Windows)

### Hardware Wiring for Instant Key-Card Wake
1. Connect the Mini PC to the TV's **`HDMI 3`** (or any CEC-enabled HDMI port).
2. **Best Practice:** Keep the Mini PC plugged into **always-on (unswitched) power** behind the TV, while the TV itself is on the key-card power circuit.
   - When the guest inserts the key card, the TV powers on immediately onto `HDMI 3` and shows the already-loaded Welcome Screen in **2–4 seconds** (zero OS boot delay).
3. If the Mini PC shares the key-card circuit, configure BIOS **`Restore on AC Power Loss = Power On`** so it boots automatically into kiosk mode.

### Linux Mini PC Provisioning
```bash
sudo apt update && sudo apt install -y chromium-browser unclutter cec-utils
sudo mkdir -p /opt/smart-hotel-tv/kiosk
sudo cp kiosk/mini-pc-kiosk.sh /opt/smart-hotel-tv/kiosk/
sudo chmod +x /opt/smart-hotel-tv/kiosk/mini-pc-kiosk.sh
sudo cp kiosk/smart-hotel-tv.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now smart-hotel-tv.service
```

### Windows Mini PC Provisioning
Create a shortcut in `shell:startup` pointing to Chrome/Edge:
```bat
msedge.exe --kiosk https://YOUR-SERVER/pair --edge-kiosk-type=fullscreen --no-first-run
```

---

## 2. Smart TV Setup (Android TV / Google TV / LG / Samsung)

### A. Android TV / Google TV (Recommended for Smart TVs)
1. Install a lightweight **Kiosk Browser / WebView Launcher** (e.g., *Fully Kiosk Browser* or your custom Android TV WebView APK) and set it as the default Home Launcher.
2. Point the start URL to `https://YOUR-SERVER/pair?platform=smart-tv`.
3. Pair the room once from the Front-Desk Admin Dashboard (`/admin`) using the 6-character code shown on screen.
4. Enable **HDMI-CEC** in Android TV settings so the TV wakes and switches inputs automatically.

### B. TV Hotel Mode Settings (Samsung, LG, Hisense, TCL)
To ensure the TV always turns on to the Welcome Screen when the key card is inserted:
- **Enable CEC:** Samsung (`Anynet+`), LG (`SimpLink`), Sony (`Bravia Sync`), Hisense/TCL (`CEC Control`).
- **Power-On State:** In the TV's Hotel Mode / Service Menu, set **Power On Status = Always On** and **Power On Source = HDMI 3** (for Mini PCs) or **Home / App** (for native Smart TVs).

---

## 3. Remote Control & Keyboard Shortcuts
- `▼` (`ArrowDown`): Open the interactive **Guest Guide** (In-Room info, Dining, Concierge, Streaming Apps).
- `◀` / `▶` (`ArrowLeft` / `ArrowRight`): Switch Guest Guide tabs.
- `▲` (`ArrowUp`) or `Esc` / `Back`: Close Guest Guide.
- `K` (keyboard only): show the short "Welcome / Display ready" wake notice, for demos. The TV's own "HDMI3" banner comes from the TV, not from this page (AUD-038).
- Samsung (Back = 10009) and LG (Back = 461) remote keys are understood too (DEC-041).

> The chosen room set-up is an Android TV box on HDMI 3 (DEC-043): see `docs/DEPLOYMENT_GUIDE.md` §4 and `android-tv-app/provision.sh`. The Mini PC notes above stay for reference; a Mini PC needs a USB-CEC adapter before the TV remote can reach it.
