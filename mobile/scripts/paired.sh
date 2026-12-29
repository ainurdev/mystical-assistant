#!/usr/bin/env bash
# Runs a command beside two desktops made of a checkout's own code (paired-desktop.py), in a network
# with nothing else in it: no internet, no other computer, no phone, and none of this computer's
# own servers, a running Mystical included. The emulator reaches them at 192.168.77.2 and .3.
#
#   scripts/paired.sh CHECKOUT COMMAND...     the desktops, then COMMAND with PAIRED_CONTROL set
#   scripts/paired.sh CHECKOUT emulator COMMAND...    the same with the emulator started, and stopped after
#
# Linux only: it needs user namespaces and, for the emulator, /dev/kvm.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
if [ -z "${PAIRED_INSIDE:-}" ]; then
  source=$(cd "${1:?a checkout of the desktop to pair with}" && pwd); shift
  export PAIRED_INSIDE=1
  # A lock names a process of the space the last run had, where any number is somebody's in the next. So look here, where all are seen.
  if ! ps -eo comm=,args= | grep -q '^qemu.*-avd mystical-app'; then
    rm -f "$here"/../../.mystical/android/avd/mystical-app.avd/{hardware-qemu.ini,multiinstance,snapshot.lock}.lock
  fi
  unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
  # Mapped to root for as long as it takes to give loopback its addresses, then to the same person again.
  exec unshare --net --map-root-user --kill-child --pid --fork --mount-proc sh -c \
    'ip link set lo up && ip address add 192.168.77.2/32 dev lo && ip address add 192.168.77.3/32 dev lo && exec unshare --user --map-user="$1" --map-group="$2" "${@:3}"' sh "$(id -u)" "$(id -g)" "$here/paired.sh" "$source" "$@"
fi
source=$1; shift
export PAIRED_CONTROL=http://127.0.0.1:18793
mkdir -p "$here/../../.mystical"
log=$(mktemp "$here/../../.mystical/paired-desktop.XXXXXX.log")   # its own: another run may go beside this one
python3 -B "$here/paired-desktop.py" --source "$source" >"$log" 2>&1 &
desk=$!
emulator=
finish() {
  local code=$? left; set +e
  if [ -n "$emulator" ]; then
    # All in here is killed as this ends. An emulator killed half way keeps its lock, and the next one doesn't start.
    for size in "wm size reset" "wm density reset" "settings put system font_scale 1.0" "settings delete global captive_portal_mode"; do
      "$here/android.sh" adb shell $size >/dev/null 2>&1 || true
    done
    echo "put back: captive_portal_mode $("$here/android.sh" adb shell settings get global captive_portal_mode 2>&1 | tr -d '\r'), $("$here/android.sh" adb shell wm size 2>&1 | tr -d '\r' | tr '\n' ' ')"
    # Android writes its settings a moment later. Stopped before that, the next start has the old value again.
    sleep 12; "$here/android.sh" adb shell sync >/dev/null 2>&1 || true
    "$here/android.sh" stop >/dev/null 2>&1 || true
    for _ in $(seq 60); do ps -eo comm=,args= | grep -q '^qemu.*-avd mystical-app' || break; sleep 1; done
    if ps -eo comm=,args= | grep -q '^qemu.*-avd mystical-app'; then echo "the emulator still runs"; else echo "the emulator is stopped"; fi
  fi
  kill $desk 2>/dev/null || true
  wait $desk 2>/dev/null; left=$?
  grep '^fixture:' "$log" || echo "fixture: the desktops said nothing at their end"
  [ $left = 0 ] || { echo "the desktops didn't end cleanly ($left)"; [ $code != 0 ] || code=1; }
  exit $code
}
trap finish EXIT
for _ in $(seq 150); do
  grep -q '^ready$' "$log" && break
  kill -0 $desk 2>/dev/null || { cat "$log" >&2; exit 1; }
  sleep 0.2
done
grep -q '^ready$' "$log" || { echo "paired.sh: the desktop didn't start" >&2; cat "$log" >&2; exit 1; }
if [ "${1:-}" = emulator ]; then
  shift; emulator=1
  "$here/android.sh" emulator
  # Android gives up for good on a Wi-Fi without internet, which this one is meant to be. So it is told not to
  # look for the internet (finish puts that back), and asked to join, as somebody would by tapping its name.
  echo "as found: captive_portal_mode $("$here/android.sh" adb shell settings get global captive_portal_mode | tr -d '\r')"
  "$here/android.sh" adb shell settings put global captive_portal_mode 0
  up=
  for _ in $(seq 6); do
    "$here/android.sh" adb shell cmd wifi connect-network AndroidWifi open >/dev/null
    for _ in $(seq 10); do
      if "$here/android.sh" adb shell nc -w 3 -z 192.168.77.2 8792 </dev/null >/dev/null 2>&1; then up=1; break 2; fi
      sleep 1
    done
  done
  [ -n "$up" ] || { echo "paired.sh: the emulator can't reach the desktop" >&2; exit 1; }
  echo "the emulator reaches the desktop"
fi
# Before whoever started this loses patience: then nothing above would be put back.
timeout -k 20 "${PAIRED_LIMIT:-1380}" "$@"
