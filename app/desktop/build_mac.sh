#!/bin/sh
# Build "DamIT Desk.app" and its disk image on a Mac: dist/damit-desk-<version>-mac.dmg.
# Run it from anywhere, with Python 3.11 or 3.12 (3.12 preferred; the locked PyObjC needs 3.11, PyInstaller fails on
# 3.13). GitHub runs it for every
# release (.github/workflows/mac-app.yml).
# With the python.org Python the app is universal: one file for Apple silicon and Intel. With a one-chip Python
# (Homebrew, conda) it runs only on that kind of Mac, and the file name says which.
# The web desk bundle (damit_desktop/web/) is committed; rebuild it first with `npm run build:desktop` if you changed src/.
set -eu
cd "$(dirname "$0")"
PY="${PYTHON:-$(command -v python3.12 || command -v python3)}"
"$PY" -c 'import sys; v=sys.version_info[:2]; sys.exit(0 if (3,11) <= v <= (3,12) else "Need Python 3.11 or 3.12, found %d.%d" % v)'
VERSION=$("$PY" -c 'import json; print(json.load(open("../package.json"))["version"])')

rm -rf build dist
"$PY" -m venv build/venv
VPY="$PWD/build/venv/bin/python"
"$VPY" -m pip install -q --disable-pip-version-check --require-hashes -r requirements-mac.txt

ARCHS=$(lipo -archs "$("$VPY" -c 'import os, sys; print(os.path.realpath(sys.executable))')")
case "$ARCHS" in
  *x86_64*arm64*|*arm64*x86_64*) DAMIT_TARGET_ARCH=universal2; SUFFIX=mac ;;
  *) DAMIT_TARGET_ARCH=$ARCHS; SUFFIX="mac-$ARCHS" ;;
esac
export DAMIT_TARGET_ARCH
DAMIT_PACKAGED_LICENSES="$PWD/build/PACKAGED-APP-LICENSES.txt"
export DAMIT_PACKAGED_LICENSES
"$VPY" packaged_licenses.py "$DAMIT_PACKAGED_LICENSES"
"$VPY" -m PyInstaller --noconfirm damit_desk.spec

APP="dist/DamIT Desk.app"
codesign --verify --deep --strict "$APP"      # the ad-hoc signature PyInstaller made; Apple silicon needs one

STAGE=build/dmg
mkdir -p "$STAGE"
ditto "$APP" "$STAGE/DamIT Desk.app"
ln -s /Applications "$STAGE/Applications"
cp MAC-APP.txt "$STAGE/Read me first.txt"
DMG="dist/damit-desk-${VERSION}-${SUFFIX}.dmg"
# hdiutil sometimes answers "Resource busy" while the system is still indexing the new files
n=0
until hdiutil create -quiet -volname "DamIT Desk" -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$DMG"; do
  n=$((n + 1))
  [ "$n" -lt 5 ] || { echo "hdiutil could not make $DMG" >&2; exit 1; }
  sleep 5
done
hdiutil verify -quiet "$DMG"
echo "Built $DMG ($DAMIT_TARGET_ARCH, not signed with an Apple Developer ID)"
