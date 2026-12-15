#!/usr/bin/env bash
# Set up an Android TV box as a room screen (DEC-043). Run from a laptop with adb, with the box
# connected over USB or network (`adb connect <box-ip>:5555` after enabling Developer options →
# USB/Network debugging on the box). With several devices, set ANDROID_SERIAL.
#
#   bash android-tv-app/provision.sh path/to/app-release.apk
#
# What it does, then reads back and checks:
#   1. installs the kiosk app and makes it the home screen (it starts at boot and Home returns to it);
#   2. disables the stock launchers, so nothing else can take over the screen;
#   3. stops the box from sleeping: no screensaver, no display timeout, no sleep timer, stays awake
#      while powered, kiosk exempt from battery saving;
#   4. keeps HDMI-CEC on (the TV remote's keys reach the box) but stops the box switching itself off
#      when the TV goes to standby, so the room screen is ready the moment the key card powers the TV;
#   5. takes the time from the network (the TV clock and the welcome/checkout timing use it);
#   6. with DEVICE_OWNER=1, makes the kiosk device owner, so checkout can clear the guest's
#      Netflix / YouTube / Prime Video logins. Android allows this only on a box with no Google
#      account signed in (a freshly reset box); it cannot be undone without a factory reset.
# Exit code 0 only when every required check passes. Safe to run again.
set -uo pipefail

APK="${1:-}"
PKG=com.smarthoteltv.kiosk
LAUNCHERS="com.google.android.tvlauncher com.google.android.apps.tv.launcherx com.google.android.leanbacklauncher"
fail=0
ok() { printf 'PASS  %s\n' "$*"; }
bad() { printf 'FAIL  %s\n' "$*"; fail=1; }
info() { printf 'INFO  %s\n' "$*"; }
sh_() { adb shell "$@" 2>/dev/null | tr -d '\r'; }

if [ -z "$APK" ] || [ ! -f "$APK" ]; then echo "usage: $0 <kiosk.apk>" >&2; exit 2; fi
adb get-state >/dev/null 2>&1 || { echo "no device: connect the box with adb first" >&2; exit 2; }
info "device: $(sh_ getprop ro.product.manufacturer) $(sh_ getprop ro.product.model), Android $(sh_ getprop ro.build.version.release) (SDK $(sh_ getprop ro.build.version.sdk))"

# 1. Install and make it the home screen.
if adb install -r "$APK" >/dev/null 2>&1; then ok "kiosk installed"; else bad "kiosk install failed"; fi
sh_ cmd role add-role-holder android.app.role.HOME "$PKG" >/dev/null
sh_ cmd package set-home-activity "$PKG/.MainActivity" >/dev/null

# 2. Stock launchers off (only those present on this box).
for l in $LAUNCHERS; do
  if sh_ pm path "$l" | grep -q package:; then
    sh_ pm disable-user --user 0 "$l" >/dev/null
    if sh_ pm list packages -d | grep -qx "package:$l"; then ok "stock launcher $l disabled"; else bad "could not disable $l"; fi
  fi
done

# 3. Never sleep.
sh_ settings put secure screensaver_enabled 0
sh_ settings put secure screensaver_activate_on_sleep 0
sh_ settings put secure screensaver_activate_on_dock 0
sh_ settings put system screen_off_timeout 2147483647
sh_ settings put secure sleep_timeout -1
sh_ settings put global stay_on_while_plugged_in 7
sh_ cmd deviceidle whitelist "+$PKG" >/dev/null

# 4. CEC on, but the box does not follow the TV into standby.
sh_ settings put global hdmi_control_enabled 1
sh_ settings put global hdmi_control_auto_device_off_enabled 0

# 5. Network time.
sh_ settings put global auto_time 1

# 6. Device owner (optional; needed for the checkout wipe of streaming-app logins).
ADMIN="$PKG/.KioskAdminReceiver"
# Many Android TV builds do not declare the device-admin feature; on those boxes Android refuses
# any device owner, so the checkout wipe of streaming-app logins cannot work on that model.
if sh_ pm list features | grep -qx "feature:android.software.device_admin"; then admin_feature=1; else admin_feature=0; fi
info "device-admin feature (android.software.device_admin): $([ $admin_feature = 1 ] && echo present || echo absent)"
if [ "${DEVICE_OWNER:-0}" = "1" ] && [ $admin_feature = 1 ]; then
  if ! sh_ dpm list-owners | grep -q "$PKG"; then
    out="$(adb shell dpm set-device-owner "$ADMIN" 2>&1 | tr -d '\r')"
    info "dpm set-device-owner: $out"
  fi
fi

# Read everything back.
check() { # name namespace key expected
  local v; v="$(sh_ settings get "$2" "$3")"
  if [ "$v" = "$4" ]; then ok "$1 ($2 $3=$v)"; else bad "$1 ($2 $3=$v, expected $4)"; fi
}
check "screensaver off" secure screensaver_enabled 0
check "display never times out" system screen_off_timeout 2147483647
check "stays awake while powered" global stay_on_while_plugged_in 7
check "HDMI-CEC on" global hdmi_control_enabled 1
check "box ignores TV standby" global hdmi_control_auto_device_off_enabled 0
check "network time" global auto_time 1
# The sleep timer exists only on some Android TV builds; report it, do not fail on it.
info "sleep timer: secure sleep_timeout=$(sh_ settings get secure sleep_timeout) (-1 = never; 'null' = this box has none)"
if sh_ dumpsys deviceidle whitelist | grep -q "$PKG"; then ok "kiosk exempt from battery saving"; else bad "kiosk not exempt from battery saving"; fi

holders="$(sh_ cmd role get-role-holders android.app.role.HOME)"
resolved="$(sh_ cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN | tail -1)"
if [ "$holders" = "$PKG" ] || [ "$resolved" = "$PKG/.MainActivity" ]; then ok "kiosk is the home screen (role: ${holders:-none}, resolves: $resolved)"
else bad "kiosk is not the home screen (role: ${holders:-none}, resolves: $resolved) — on Google TV this may need MDM/device-owner set-up"; fi

owners="$(sh_ dpm list-owners)"
if printf '%s' "$owners" | grep -q "$PKG"; then ok "kiosk is device owner (checkout clears streaming-app logins)"
elif [ "${DEVICE_OWNER:-0}" = "1" ] && [ $admin_feature = 0 ]; then bad "this box does not support device owner (no android.software.device_admin): checkout cannot clear streaming-app logins on this model"
elif [ "${DEVICE_OWNER:-0}" = "1" ]; then bad "kiosk is not device owner — remove every account from the box (or factory reset it) and run again"
else info "kiosk is not device owner: checkout will not clear streaming-app logins (run with DEVICE_OWNER=1 on a reset box)"; fi

# Start it and confirm it is in front.
sh_ input keyevent KEYCODE_HOME >/dev/null
sleep 3
front="$(sh_ dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity')"
if printf '%s' "$front" | grep -q "$PKG/"; then ok "kiosk in front after Home"; else bad "kiosk not in front after Home: $front"; fi

echo "== result: $([ $fail = 0 ] && echo PASS || echo FAIL)"
echo "Next: on the TV, set power-on input to this HDMI port and turn CEC on (Anynet+ / SimpLink / Bravia Sync); then pair the room from the dashboard."
exit $fail
