#!/bin/bash
set -euo pipefail
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
umask 077

fail() {
  echo "VoiceOver setup: $*" >&2
  exit 1
}

case "${1:-}" in
  prepare-guest)
    [[ $# = 3 && "$2" =~ ^[0-9a-f]{64}$ && ( "$3" = standard || "$3" = preview ) ]] || exit 1
    account='admin'
    profile=$3
    package="$HOME/Library/Application Support/AccessLint/ScreenReaderLab/workers/$2/guest"
    ;;
  prepare-template)
    [[ $# = 1 ]] || exit 1
    account=admin
    profile=preview
    package="$HOME/Library/Application Support/AccessLint/ScreenReaderLab/guest"
    ;;
  prepare-runner)
    [[ ${GITHUB_ACTIONS:-} = true && ${RUNNER_ENVIRONMENT:-} = github-hosted &&
       ${RUNNER_OS:-} = macOS && ${RUNNER_ARCH:-} = ARM64 ]] ||
      fail 'Use a fresh GitHub-hosted Apple silicon macOS runner.'
    [[ $# = 2 && ( "$2" = true || "$2" = false ) ]] || fail 'Set preview to true or false.'
    source "$(dirname "${BASH_SOURCE[0]}")/start-voiceover.sh"
    account=runner
    profile=standard
    if [[ "$2" = true ]]; then profile=preview; fi
    [[ -n ${GITHUB_WORKSPACE:-} ]] || fail 'Missing GitHub workspace.'
    workspace=$(cd -- "$GITHUB_WORKSPACE" && pwd -P)
    project=$(pwd -P)
    [[ "$project" = "$workspace" || "$project" = "$workspace/"* ]] ||
      fail 'Use a working directory inside the checked-out repository.'
    package="$project/node_modules/@accesslint/voiceover"
    ;;
  *) fail 'Unsupported setup environment.' ;;
esac

[[ "$(/usr/sbin/sysctl -n hw.model)" = VirtualMac* && "$HOME" = "/Users/$account" &&
   "$(/usr/bin/id -un)" = "$account" && "$(/usr/bin/stat -f %Su /dev/console)" = "$account" ]] ||
  fail 'A dedicated virtual Mac with a logged-in desktop is required.'
if /usr/bin/pgrep -x VoiceOver >/dev/null; then
  fail 'Run setup once, before starting VoiceOver.'
else
  [[ $? = 1 ]] || fail 'Could not check whether VoiceOver is running.'
fi

observer="$package/native/darwin-arm64/Screen Reader Lab observer.app"
requirement='identifier "com.accesslint.voiceover.observer" and anchor apple generic'
requirement+=' and certificate 1[field.1.2.840.113635.100.6.2.6] exists'
requirement+=' and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
requirement+=' and certificate leaf[subject.OU] = "S67XH5G33M"'
if [[ "$1" = prepare-runner ]]; then
  [[ -x "$observer/Contents/MacOS/voiceover-observer" ]] ||
    fail 'Install @accesslint/voiceover 1.3 or later before setup. Check working-directory.'
  /usr/bin/xcrun stapler validate "$observer" >/dev/null || fail 'Observer notarization check failed.'
fi
/usr/bin/codesign --verify --deep --strict -R "=$requirement" "$observer" ||
  fail 'Expected the signed AccessLint VoiceOver observer.'
[[ "$(/usr/bin/csrutil status)" = 'System Integrity Protection status: disabled.' ]] ||
  fail 'This image does not support automatic permissions. Use a supported disposable image.'

case "$(/usr/bin/sw_vers -productVersion)" in
  26.*) user_db="$HOME/Library/Application Support/com.apple.TCC/TCC.db" ;;
  27.*)
    user_db=$(/usr/bin/sudo -n /usr/sbin/lsof -a -u "$(/usr/bin/id -u)" -c tccd -Fn |
      /usr/bin/sed -n 's|^n\(/private/var/containers/Data/ProtectedSystem/[^/]*/Data/Library/Application Support/com\.apple\.TCC/TCC\.db\)$|\1|p' |
      /usr/bin/sort -u)
    [[ -n "$user_db" && "$user_db" != *$'\n'* ]] || fail 'Could not identify one user privacy database.'
    ;;
  *) fail 'Use macOS 26 or 27.' ;;
esac
system_db='/Library/Application Support/com.apple.TCC/TCC.db'
for db in "$user_db" "$system_db"; do
  /usr/bin/sudo -n /bin/test -f "$db"
  /usr/bin/sudo -n /bin/test ! -L "$db"
done

directory=$(/usr/bin/mktemp -d)
trap '/bin/rm -f "$directory/observer.csreq" "$directory"/reply-*; /bin/rmdir "$directory"' EXIT
/usr/bin/csreq -r "=$requirement" -b "$directory/observer.csreq"
signature=$(/usr/bin/xxd -p "$directory/observer.csreq" | /usr/bin/tr -d '\n')
[[ "$signature" =~ ^[0-9a-f]+$ ]] || exit 1

domain=com.apple.VoiceOver4/default
group="$HOME/Library/Group Containers/group.com.apple.VoiceOver/Library/Preferences"
preferences=("$domain")
if [[ -d "$group" ]]; then
  /bin/mkdir -p "$group/com.apple.VoiceOver4"
  preferences+=("$group/$domain")
fi
/usr/bin/defaults write -g WebKit2GPUProcessForDOMRendering -bool true
[[ "$(/usr/bin/defaults read -g WebKit2GPUProcessForDOMRendering)" = 1 ]] ||
  fail 'Could not enable Safari GPU rendering.'
for preference in "${preferences[@]}"; do
  /usr/bin/defaults write "$preference" SCRCUserDefaultsAutomaticallySpeakWebPage -bool false
  [[ "$(/usr/bin/defaults read "$preference" SCRCUserDefaultsAutomaticallySpeakWebPage)" = 0 ]] ||
    fail 'Could not turn off automatic webpage reading.'
  /usr/bin/defaults write "$preference" SCREnableAppleScript -bool true
done
marker=/private/var/db/Accessibility/.VoiceOverAppleScriptEnabled
/usr/bin/sudo -n /bin/test ! -L "$marker"
if ! /usr/bin/sudo -n /bin/test -e "$marker"; then
  printf a | /usr/bin/sudo -n /usr/bin/tee "$marker" >/dev/null
fi

/usr/bin/sudo -n /usr/bin/sqlite3 -bail -cmd '.timeout 5000' "$user_db" <<SQL
ATTACH DATABASE '$system_db' AS system;
BEGIN IMMEDIATE;
INSERT INTO main.access (
  service, client, client_type, auth_value, auth_reason, auth_version, csreq,
  indirect_object_identifier_type, indirect_object_identifier, flags, last_modified, boot_uuid, last_reminded
) VALUES
  ('kTCCServiceAppleEvents','com.accesslint.voiceover.observer',0,2,3,1,X'$signature',
   0,'com.apple.VoiceOver',NULL,unixepoch(),'UNUSED',unixepoch()),
  ('kTCCServiceAccessibility','com.accesslint.voiceover.observer',0,2,3,1,X'$signature',
   NULL,'UNUSED',0,unixepoch(),'UNUSED',unixepoch())
ON CONFLICT (service, client, client_type, indirect_object_identifier) DO NOTHING;
WITH services(name) AS (
  SELECT 'kTCCServiceAccessibility'
  UNION ALL SELECT 'kTCCServiceScreenCapture' WHERE '$profile' = 'preview'
)
INSERT INTO system.access (
  service, client, client_type, auth_value, auth_reason, auth_version, csreq,
  indirect_object_identifier, flags, last_modified, boot_uuid, last_reminded
)
SELECT name,'com.accesslint.voiceover.observer',0,2,3,1,X'$signature',
       'UNUSED',0,unixepoch(),'UNUSED',unixepoch()
FROM services WHERE true
ON CONFLICT (service, client, client_type, indirect_object_identifier) DO NOTHING;
COMMIT;
SQL

if [[ "$1" != prepare-runner ]]; then exit 0; fi
/usr/bin/sudo -n /usr/bin/safaridriver --enable || fail 'Could not enable Safari WebDriver.'
start_voiceover

if [[ "$(/usr/bin/plutil -extract SRLWaitReady raw -expect bool -o - "$observer/Contents/Info.plist" 2>/dev/null)" = true ]]; then
  probe=(wait-ready)
  if [[ "$profile" = preview ]]; then probe+=(--preview); fi
  deadline=$((SECONDS + 65))
else
  probe=(permissions)
  if [[ "$profile" = preview ]]; then probe=(permissions-preview); fi
  deadline=$((SECONDS + 45))
fi
reply="$directory/reply-ready"
while :; do
  remaining=$((deadline - SECONDS))
  if (( remaining <= 0 )); then break; fi
  : > "$reply"
  /usr/bin/perl -e 'alarm shift; exec @ARGV' "$remaining" \
    /usr/bin/open -W -n -g -a "$observer" --stdout "$reply" --args --reply "${probe[@]}" ||
    fail 'The signed observer failed to launch or timed out.'
  code=$(/usr/bin/plutil -extract code raw -expect integer -o - "$reply" 2>/dev/null) ||
    fail 'Invalid observer reply.'
  result=$(/usr/bin/plutil -extract output raw -expect string -o - "$reply" 2>/dev/null) ||
    fail 'Invalid observer reply.'
  case "$code:$result" in
    0:verified) echo 'Safari WebDriver and VoiceOver are ready.'; exit 0 ;;
    0:automation) fail 'The observer cannot control VoiceOver.' ;;
    0:accessibility) fail 'The observer lacks Accessibility access.' ;;
    0:voiceover-applescript) fail 'VoiceOver AppleScript control is unavailable.' ;;
    0:screen-recording) fail 'The observer lacks Screen Recording access for preview.' ;;
    '1:VoiceOver did not finish launching within 30 seconds.'|\
    '1:VoiceOver did not return a cursor within 30 seconds.'|\
    '1:The VoiceOver process changed during startup.') fail "$result" ;;
    1:*)
      if [[ "${probe[0]}" = wait-ready ]]; then fail 'The observer could not verify VoiceOver readiness.'; fi
      if (( SECONDS + 2 >= deadline )); then break; fi
      /bin/sleep 2 ;;
    *) fail 'Invalid observer reply.' ;;
  esac
done
fail 'The observer could not read the VoiceOver cursor within 45 seconds.'
