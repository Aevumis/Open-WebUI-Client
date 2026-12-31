#!/usr/bin/env bash
# Runs on EAS after installing packages. Leaves Expo's developer tools out of Android builds that
# people install: they bring a barcode scanner and fonts, even in release builds (about 6 MB).
# Only on Android: on iOS the pods are already installed by now, and release builds skip the tools.
set -euo pipefail
if [ "${APP_WITHOUT_DEV_TOOLS:-}" != 1 ] || [ "${EAS_BUILD_PLATFORM:-}" != android ]; then exit 0; fi
cd "$(dirname "$0")/.."
rm -rf node_modules/expo-dev-{client,launcher,menu,menu-interface}
echo "Left out Expo's developer tools"
