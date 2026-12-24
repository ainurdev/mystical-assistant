#!/bin/sh
# Checks the client's core on this computer: offline, loopback only, made-up desktops.
#   checks/run.sh android|ios [--source CHECKOUT] [--vectors FILE]
# CHECKOUT: a Mystical source tree with per-device networks (#60), whose own node port the
# client is then checked against as well, in a process and a state folder of its own.
#   android  JDK 17 and Gradle ($GRADLE, `gradle`, or one the Gradle wrapper left in ~/.gradle)
#   ios      swift, or Docker with the official Swift image. Not the Expo or Keychain half
set -eu
export NODE_LINK_FROM="$PWD"
cd "$(dirname "$0")"
what=${1:?android or ios}; shift
export NODE_LINK_BUILD="${NODE_LINK_BUILD:-${TMPDIR:-/tmp}/node-link-build}"
case $what in
  android)
    [ -d /usr/lib/jvm/java-17-openjdk ] && export JAVA_HOME="${NODE_LINK_JDK:-/usr/lib/jvm/java-17-openjdk}"
    gradle=${GRADLE:-$(command -v gradle || ls -d "$HOME"/.gradle/wrapper/dists/gradle-*/*/gradle-*/bin/gradle | tail -1)}
    exec python3 desktop.py "$@" -- "$gradle" --no-daemon -q --console=plain -p android \
      --project-cache-dir "$NODE_LINK_BUILD/gradle" test ;;
  ios)
    b=$NODE_LINK_BUILD/swift; mkdir -p "$b/Core" "$b/Tests"
    if command -v swift >/dev/null; then
      exec python3 desktop.py "$@" -- swift test --package-path ../ios --scratch-path "$b/.build"
    fi
    # The sources read-only, in a folder of the container's. The host's network, because the
    # desktops are on its loopback.
    src=$(cd ../ios && pwd)
    exec python3 desktop.py "$@" -- docker run --rm --network host -u "$(id -u):$(id -g)" -e HOME=/work -e NODE_LINK_CHECK \
      -v "$b:/work" -v "$src/Package.swift:/work/Package.swift:ro" -v "$src/Core:/work/Core:ro" \
      -v "$src/Tests:/work/Tests:ro" -w /work "${NODE_LINK_SWIFT:-swift:6.2-noble}" swift test 2>&1 ;;
  *) echo "android or ios" >&2; exit 2 ;;
esac
