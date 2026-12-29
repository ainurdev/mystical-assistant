#!/usr/bin/env bash
# Build and run the app on an Android emulator of its own (see README.md).
#
# Everything it creates lives in <repo>/.mystical/android, which git ignores. It never touches
# another virtual device, a phone, or the usual adb server:
#  - the emulator uses port 5640. The usual adb server only looks for emulators up to 5585,
#    so it never sees this one;
#  - this script has an adb server of its own (5138), which looks for no emulators and joins no
#    phones over Wi-Fi. Every command also names the emulator, because a phone on USB could
#    still show up in the list.
set -euo pipefail
cd "$(dirname "$0")/.."

export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}
export JAVA_HOME=${MYSTICAL_JDK:-/usr/lib/jvm/java-17-openjdk}
export EXPO_NO_TELEMETRY=1
unset ANDROID_SDK_ROOT ANDROID_SERIAL
state=$(cd .. && pwd)/.mystical/android
avd=mystical-app
app=com.ainurdev.mystical
port=5640
serial=emulator-$port
metro_port=8097
image=system-images/android-36/google_apis_playstore/x86_64
adb() {
  ANDROID_ADB_SERVER_PORT=5138 ADB_MDNS_AUTO_CONNECT=0 ADB_LOCAL_TRANSPORT_MAX_PORT=5553 \
    "$ANDROID_HOME/platform-tools/adb" "$@"
}
die() { echo "android.sh: $*" >&2; exit 1; }
running() { [ "$(adb -s $serial get-state 2>/dev/null)" = device ]; }

case ${1:-} in
sdk)  # says what is missing; installs nothing, because that can mean accepting a licence
  ok=1
  for d in "$JAVA_HOME/bin" "$ANDROID_HOME"/{platforms/android-37.0,build-tools/37.0.0,ndk/27.1.12297006,cmake/3.22.1,emulator,platform-tools,$image}; do
    if [ -d "$d" ]; then echo "ok       $d"; else echo "missing  $d"; ok=0; fi
  done
  [ $ok = 1 ] ;;

emulator)  # makes the virtual device the first time, starts it with no window, waits for Android
  running && { echo "$serial is already running"; exit 0; }
  mkdir -p "$state/avd/$avd.avd"
  [ -f "$state/avd/$avd.ini" ] || cat >"$state/avd/$avd.ini" <<EOF
avd.ini.encoding=UTF-8
path=$state/avd/$avd.avd
target=android-36
EOF
  [ -f "$state/avd/$avd.avd/config.ini" ] || cat >"$state/avd/$avd.avd/config.ini" <<EOF
AvdId=$avd
PlayStore.enabled=true
abi.type=x86_64
avd.ini.encoding=UTF-8
disk.dataPartition.size=6G
hw.cpu.arch=x86_64
hw.cpu.ncore=4
hw.keyboard=yes
hw.lcd.density=420
hw.lcd.height=2400
hw.lcd.width=1080
hw.ramSize=3072
image.sysdir.1=$image/
tag.id=google_apis_playstore
EOF
  adb start-server
  # It runs out of the usual 1024 open files within minutes, and then every new connection from the device fails as "network unreachable".
  ulimit -n "$(ulimit -Hn)"
  ANDROID_ADB_SERVER_PORT=5138 ANDROID_AVD_HOME=$state/avd ANDROID_EMULATOR_HOME=$state \
    setsid nohup "$ANDROID_HOME/emulator/emulator" -avd $avd -port $port -no-window -no-audio -no-boot-anim \
    -no-snapshot -no-metrics -gpu swiftshader_indirect >"$state/emulator.log" 2>&1 </dev/null &
  for _ in $(seq 180); do
    if [ "$(adb -s $serial shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; then
      echo "$serial is ready"; exit 0
    fi
    sleep 1
  done
  die "the emulator didn't start in 3 minutes; see $state/emulator.log" ;;

stop)  # the emulator and this script's adb server
  running && adb -s $serial emu kill
  adb kill-server 2>/dev/null || true ;;

build)  # build [debug|release|mock]. mock: a debug build with the sample desktops inside, which needs no Metro
  what=${2:-debug} variant=${2:-debug}
  case $what in debug | release) ;; mock) variant=debug ;; *) die "build debug, release or mock" ;; esac
  # android/ is generated from app.json every time and never edited by hand.
  CI=1 npx expo prebuild --platform android --clean --no-install
  if [ "$what" = mock ]; then
    mkdir -p android/app/src/main/assets
    EXPO_PUBLIC_MYSTICAL_MOCK=1 npx expo export:embed --platform android --dev true --reset-cache --entry-file index.ts \
      --bundle-output android/app/src/main/assets/index.android.bundle --assets-dest android/app/src/main/res
  fi
  cd android
  # sdkDownload=false: Gradle must not add packages to the SDK by itself.
  # MYSTICAL_GRADLE: an installed Gradle in place of the wrapper, which writes beside the one it finds.
  "${MYSTICAL_GRADLE:-./gradlew}" "app:assemble${variant^}" --no-daemon --console=plain -Pandroid.builder.sdkDownload=false \
    -PreactNativeArchitectures="${MYSTICAL_ABI:-x86_64}" -PreactNativeDevServerPort=$metro_port
  mkdir -p "$state/apk"
  cp "app/build/outputs/apk/$variant/app-$variant.apk" "$state/apk/app-$what.apk"
  echo "built $state/apk/app-$what.apk" ;;

install)  # install [debug|release|mock], then open it
  running || die "start the emulator first"
  adb -s $serial install -r "$state/apk/app-${2:-debug}.apk"
  adb -s $serial shell am force-stop $app
  if [ "${2:-debug}" = debug ]; then
    # On an emulator React Native asks for Metro at 10.0.2.2, and a Metro that listens on this
    # machine only refuses every name but localhost (against DNS rebinding). So forward the port
    # and save "localhost" as the dev server, the setting in the app's own developer menu.
    adb -s $serial reverse tcp:$metro_port tcp:$metro_port
    adb -s $serial shell "run-as $app sh -c 'mkdir -p shared_prefs && cat >shared_prefs/${app}_preferences.xml'" <<EOF
<?xml version="1.0" encoding="utf-8" standalone="yes" ?>
<map><string name="debug_http_host">localhost:$metro_port</string></map>
EOF
  fi
  adb -s $serial shell am start -W -n $app/.MainActivity ;;

metro)  # serves a debug build; EXPO_PUBLIC_MYSTICAL_MOCK=1 shows pretend desktops
  exec npx expo start --localhost --port $metro_port "${@:2}" ;;

adb) shift; adb -s $serial "$@" ;;

*) die "use one of: sdk, emulator, stop, build, install, metro, adb" ;;
esac
