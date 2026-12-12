#!/usr/bin/env bash
# Smart Hotel TV — Linux Mini PC Kiosk Launcher
# Usage: SERVER_URL="https://tv.yourhotel.com" ROOM_ID="mini-duplex-1" ./mini-pc-kiosk.sh
# Leave ROOM_ID empty to boot directly into the 6-character /pair screen.

set -euo pipefail

SERVER_URL="${SERVER_URL:-http://localhost:3001}"
ROOM_ID="${ROOM_ID:-}"
DISPLAY="${DISPLAY:-:0}"
export DISPLAY

if [[ -n "$ROOM_ID" ]]; then
  TARGET_URL="${SERVER_URL%/}/tv/${ROOM_ID}?platform=mini-pc&wake=1"
else
  TARGET_URL="${SERVER_URL%/}/pair"
fi

# 1. Disable X11 screen saver & power blanking
xset s off || true
xset -dpms || true
xset s noblank || true

# 2. Hide mouse cursor when idle
if command -v unclutter >/dev/null 2>&1; then
  unclutter -idle 0.5 -root &
fi

# 3. Wake TV and switch HDMI input via HDMI-CEC (requires cec-utils or v4l-utils)
if command -v cec-ctl >/dev/null 2>&1; then
  cec-ctl -d /dev/cec0 --playback --image-view-on || true
  cec-ctl -d /dev/cec0 --playback --active-source phys-addr=3.0.0.0 || true
elif command -v cec-client >/dev/null 2>&1; then
  echo "on 0" | cec-client -s -d 1 || true
  echo "as" | cec-client -s -d 1 || true
fi

# 4. Launch Chromium in fullscreen 1080p kiosk mode
CHROME_BIN="$(command -v chromium-browser || command -v chromium || command -v google-chrome)"

exec "$CHROME_BIN" \
  --kiosk \
  --noerrdialogs \
  --disable-infobars \
  --disable-session-crashed-bubble \
  --disable-restore-session-state \
  --no-first-run \
  --autoplay-policy=no-user-gesture-required \
  --overscroll-history-navigation=0 \
  --check-for-update-interval=31536000 \
  "$TARGET_URL"
