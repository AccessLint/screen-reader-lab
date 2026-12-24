#!/bin/bash
set -euo pipefail
umask 077
export TART_NO_AUTO_PRUNE=1

fail() {
  echo "Tart template: $*" >&2
  exit 1
}

mode=paired
template=screen-reader-lab-template
if [[ ${1:-} = --local ]]; then
  mode=local
  template=screen-reader-lab-local-template
  shift
fi
if [[ $# != 1 || $1 = -* ]]; then
  echo 'Usage: bash build.sh [--local] PATH/TO/screen-reader-lab-guest-darwin-arm64.zip'
  if [[ $# = 1 && ( $1 = -h || $1 = --help ) ]]; then exit 0; fi
  exit 2
fi

recipe=$(cd "$(dirname "$0")" && pwd -P)
deploy="$recipe/../deploy"
archive=$1
[[ "$(uname -sm)" = 'Darwin arm64' ]] || fail 'Use an Apple silicon Mac.'
command -v tart >/dev/null || fail 'Install Tart before building the template.'
[[ -f "$archive" && -f "$archive.sha256" ]] || fail 'Keep the guest ZIP and its .sha256 file together.'
read -r checksum filename < "$archive.sha256"
[[ "$checksum" =~ ^[0-9a-f]{64}$ && "$filename" = "${archive##*/}" ]] || fail 'Invalid guest checksum file.'
[[ "$(shasum -a 256 < "$archive" | cut -d ' ' -f1)" = "$checksum" ]] || fail 'Guest checksum mismatch.'
base=$(plutil -extract image.reference raw -o - "$deploy/runtime-dependencies.json")
[[ "$base" =~ @sha256:[0-9a-f]{64}$ ]] || fail 'Expected a pinned macOS image.'
if tart get "$template" >/dev/null 2>&1; then
  fail "A VM named $template already exists. Rename it before rebuilding."
fi

vm="screen-reader-lab-build-$(uuidgen)"
work=$(mktemp -d)
started=false
cleanup() {
  if $started; then
    tart stop "$vm" || true
    echo "Build incomplete. Inspect $vm with tart get before retrying." >&2
  fi
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

tart clone "$base" "$vm"
tart run --no-clipboard --no-audio "$vm" </dev/null &
pid=$!
started=true
deadline=$((SECONDS + 180))
until [[ "$(tart exec "$vm" /usr/bin/stat -f %Su /dev/console 2>/dev/null)" = admin ]]; do
  kill -0 "$pid" 2>/dev/null || fail 'Tart stopped during startup.'
  (( SECONDS < deadline )) || fail 'Timed out waiting for the guest agent and admin desktop.'
  sleep 2
done

upload=$(tart exec "$vm" /usr/bin/mktemp /tmp/screen-reader-lab.XXXXXXXX)
[[ "$upload" =~ ^/tmp/screen-reader-lab\.[[:alnum:]]+$ ]] || fail 'Invalid guest upload path.'
split -b 4m "$archive" "$work/part"
for part in "$work"/part*; do
  tart exec -i "$vm" /bin/sh -c "cat >> \"\$1\"" append "$upload" < "$part"
done

scripts=(start-voiceover.sh voiceover-preferences.sh)
if [[ "$mode" = paired ]]; then
  scripts+=(setup-voiceover.sh)
else
  echo 'Follow the permission prompts inside the virtual Mac. Keep this Terminal open.'
fi
COPYFILE_DISABLE=1 tar -czf - -C "$recipe" screen-reader-lab -C "$deploy" "${scripts[@]}" |
  tart exec -i "$vm" /bin/bash -c "$(cat "$recipe/install.sh")" install "$upload" "$checksum" "$mode"
tart exec "$vm" /usr/local/bin/screen-reader-lab verify
tart stop "$vm"
wait "$pid"
started=false
tart rename "$vm" "$template"
echo "Ready. Clone $template before use."
