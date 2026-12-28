#!/usr/bin/env bash
# Intended for a clean macOS runner. Ad hoc previews have a separate filename and no updater entry.
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1:-preview}
[[ "$(uname -s)" == Darwin ]] || { echo "Run the Mac build on macOS."; exit 1; }
version=$(node -p "require('./package.json').version")
base=src-tauri/target/universal-apple-darwin/release/bundle
config=()
case "$mode" in
  release)
    for k in APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_SIGNING_IDENTITY APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID TAURI_SIGNING_PRIVATE_KEY; do
      [[ -n "${!k:-}" ]] || { echo "::error::Missing $k"; exit 1; }
    done
    [[ "$APPLE_SIGNING_IDENTITY" == "Developer ID Application: "* ]] || { echo "::error::Use a Developer ID Application certificate"; exit 1; }
    ;;
  preview)
    export APPLE_SIGNING_IDENTITY=-
    unset APPLE_CERTIFICATE APPLE_ID APPLE_API_KEY TAURI_SIGNING_PRIVATE_KEY
    config=(--config '{"bundle":{"createUpdaterArtifacts":false}}')
    ;;
  *) exit 2 ;;
esac
mkdir mac-output
npm run tauri build -- --ci --target universal-apple-darwin --bundles app,dmg ${config[@]+"${config[@]}"}
app="$base/macos/Flashki.app"
exe=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")
/usr/libexec/PlistBuddy -c 'Print :NSMicrophoneUsageDescription' "$app/Contents/Info.plist" >/dev/null
lipo "$app/Contents/MacOS/$exe" -verify_arch x86_64 arm64
codesign --verify --deep --strict --verbose=2 "$app"
images=("$base"/dmg/*.dmg)
[[ ${#images[@]} == 1 && -s "${images[0]}" ]] || { echo "Expected one DMG"; exit 1; }
suffix=""
if [[ "$mode" == preview ]]; then suffix="_preview"; fi
dmg="mac-output/Flashki_${version}_universal${suffix}.dmg"
cp "${images[0]}" "$dmg"
hdiutil verify "$dmg"
if [[ "$mode" == release ]]; then
  xcrun stapler validate "$app"
  spctl --assess --type execute --verbose=2 "$app"
  if ! xcrun stapler validate "$dmg"; then
    xcrun notarytool submit "$dmg" --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait
    xcrun stapler staple "$dmg"
  fi
  xcrun stapler validate "$dmg"
  bundle="$base/macos/Flashki.app.tar.gz"
  test -s "$bundle"
  test -s "$bundle.sig"
  cp "$bundle" "$bundle.sig" mac-output/
fi
