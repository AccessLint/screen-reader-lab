#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin

fail() {
  echo "Guest installation: $*" >&2
  exit 1
}

[[ "$(/usr/sbin/sysctl -n hw.model)" = VirtualMac* && "$HOME" = /Users/admin &&
   "$(/usr/bin/id -un)" = admin && "$(/usr/bin/stat -f %Su /dev/console)" = admin ]] || {
  echo 'Installation requires the admin desktop in a fresh virtual Mac.' >&2
  exit 1
}
upload=$1
checksum=$2
mode=$3
[[ "$mode" = local || "$mode" = paired ]] || fail 'Expected a local or paired template.'
[[ "$upload" =~ ^/tmp/screen-reader-lab\.[[:alnum:]]+$ && "$checksum" =~ ^[0-9a-f]{64}$ ]] || exit 1
printf '%s  %s\n' "$checksum" "$upload" | shasum -a 256 -c -
root="$HOME/Library/Application Support/AccessLint/ScreenReaderLab"
[[ ! -e "$root" && ! -L "$root" ]] || exit 1
mkdir -p "$root"
cd "$root"
tar -xzf -
unzip -q "$upload"
rm "$upload"
shasum -a 256 --status -c payload.sha256
codesign --verify --strict runtime/bun
codesign --verify --strict guest/bin/cloudflared
codesign --verify --strict --deep "guest/native/darwin-arm64/Screen Reader Lab observer.app"
version=$(plutil -extract worker raw -expect string -o - release.json)
[[ -n "$version" && "$(guest/voiceover-worker version)" = "$version" ]] || exit 1
(umask 022; sudo -n mkdir -p /usr/local/bin)
sudo -n install -m 755 screen-reader-lab /usr/local/bin/screen-reader-lab
[[ ! -e clone-mode && ! -L clone-mode ]] || exit 1
printf %s "$mode" > clone-mode
if [[ "$mode" = local ]]; then
  source ./voiceover-preferences.sh
elif ! /bin/bash setup-voiceover.sh prepare-template; then
  echo 'Check the requested permissions inside the VM.' >&2
fi
sudo -n /usr/bin/safaridriver --enable
/usr/local/bin/screen-reader-lab authorize
[[ ! -e enrollment.json && ! -L enrollment.json && "$(cat clone-mode)" = "$mode" ]] || exit 1
defaults write com.apple.loginwindow TALBlockSavingAndLaunch -bool true
sync
