#!/usr/bin/env bash
# Collect only expected artifacts from the four jobs, then verify the updater feed.
set -euo pipefail
input="${1:?input directory}"
output="${2:?new output directory}"
version="$(node -p "require('./package.json').version")"
mkdir "$output"
shopt -s nullglob
take() {
  local platform=$1 pattern=$2
  local files=()
  while IFS= read -r -d '' file; do files+=("$file"); done < <(find "$input/$platform-installers" -type f -name "$pattern" -print0)
  if [[ ${#files[@]} != 1 || ! -s "${files[0]}" ]]; then
    echo "::error::Expected one non-empty $platform $pattern" >&2
    exit 1
  fi
  local base="${files[0]##*/}"
  [[ "$base" =~ ^[a-zA-Z0-9._-]+$ && ! -e "$output/$base" ]]
  cp -- "${files[0]}" "$output/$base"
}
for ext in deb rpm AppImage AppImage.sig; do take linux "*.$ext"; done
for ext in exe exe.sig msi msi.sig; do take windows "*.$ext"; done
take android "flashki-android-v${version}.apk"
case "${MAC_MODE:?missing Mac build mode}" in
  release)
    take macos "Flashki_${version}_universal.dmg"
    take macos Flashki.app.tar.gz
    take macos Flashki.app.tar.gz.sig
    REQUIRE_MACOS=true node scripts/release.mjs "$output"
    ;;
  preview)
    # The preview disk is for manual testing. Never include a preview in latest.json.
    REQUIRE_MACOS=false node scripts/release.mjs "$output"
    take macos "Flashki_${version}_universal_preview.dmg"
    ;;
  *) exit 1 ;;
esac
(cd "$output" && sha256sum -- * > SHA256SUMS && sha256sum -c SHA256SUMS)
