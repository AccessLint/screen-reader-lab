set -euo pipefail

if [[ "$RUNNER_ENVIRONMENT" != github-hosted || "$RUNNER_OS" != macOS || "$RUNNER_ARCH" != ARM64 ||
      "$GITHUB_EVENT_NAME" != workflow_dispatch || "$GITHUB_REPOSITORY" != AccessLint/screen-reader-lab ||
      "$GITHUB_REF" != refs/heads/main || "$(/usr/bin/sw_vers -productVersion)" != 27.* ]]; then
  echo "::error::Observer setup requires the manual smoke job on a GitHub-hosted macOS 27 runner."
  exit 1
fi

if /usr/bin/pgrep -x VoiceOver >/dev/null; then
  echo "::error::The smoke test needs a fresh desktop with VoiceOver stopped."
  exit 1
fi

sip=$(/usr/bin/csrutil status)
observer=$(/usr/bin/xxd -p "$RUNNER_TEMP/observer.csreq" | /usr/bin/tr -d '\n')
if [[ ! "$observer" =~ ^[0-9a-f]+$ ]]; then
  echo "::error::Missing observer signing requirement."
  exit 1
fi

user_db=$(sudo -n /usr/bin/find /private/var/containers/Data/ProtectedSystem -mindepth 6 -maxdepth 6 -type f \
  -path '*/Data/Library/Application Support/com.apple.TCC/TCC.db')
if [[ "$user_db" == *$'\n'* ]]; then
  user_db=$(sudo -n /usr/sbin/lsof -a -u "$(id -u)" -c tccd -Fn |
    sed -n 's|^n\(/private/var/containers/Data/ProtectedSystem/.*/com\.apple\.TCC/TCC\.db\)$|\1|p' |
    sort -u)
fi
if [[ -z "$user_db" || "$user_db" == *$'\n'* ]] || ! sudo -n test -f "$user_db"; then
  echo "::error::Could not identify one runner user privacy database."
  exit 1
fi
sudo -n /usr/bin/sqlite3 -bail -cmd '.timeout 5000' "$user_db" <<SQL
INSERT INTO access (
  service, client, client_type, auth_value, auth_reason, auth_version, csreq,
  indirect_object_identifier_type, indirect_object_identifier, flags, last_modified, boot_uuid, last_reminded
) VALUES
  ('kTCCServiceAppleEvents','com.accesslint.voiceover.observer',0,2,3,1,X'$observer',
   0,'com.apple.VoiceOver',NULL,unixepoch(),'UNUSED',unixepoch()),
  ('kTCCServiceAccessibility','com.accesslint.voiceover.observer',0,2,3,1,X'$observer',
   NULL,'UNUSED',0,unixepoch(),'UNUSED',unixepoch())
ON CONFLICT (service, client, client_type, indirect_object_identifier) DO NOTHING;
SQL

domain=com.apple.VoiceOver4/default
/usr/bin/defaults write "$domain" SCREnableAppleScript -bool true
/usr/bin/defaults write "$domain" SCRCUserDefaultsAutomaticallySpeakWebPage -bool false
marker=/private/var/db/Accessibility/.VoiceOverAppleScriptEnabled
if [[ "$sip" == 'System Integrity Protection status: disabled.' ]]; then
  system_db='/Library/Application Support/com.apple.TCC/TCC.db'
  if sudo -n test -f "$system_db"; then
    sudo -n /usr/bin/sqlite3 -bail -cmd '.timeout 5000' "$system_db" <<SQL || echo "::warning::System Accessibility setup unavailable."
INSERT INTO access (
  service, client, client_type, auth_value, auth_reason, auth_version, csreq,
  indirect_object_identifier, flags, last_modified, boot_uuid, last_reminded
) VALUES ('kTCCServiceAccessibility','com.accesslint.voiceover.observer',0,2,3,1,X'$observer',
          'UNUSED',0,unixepoch(),'UNUSED',unixepoch())
ON CONFLICT (service, client, client_type, indirect_object_identifier) DO NOTHING;
SQL
  fi
  if ! sudo -n test -e "$marker"; then
    printf a | sudo -n /usr/bin/tee "$marker" >/dev/null
  fi
fi
