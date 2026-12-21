start_voiceover() {
  local deadline
  if ! "$@" /usr/bin/pgrep -x VoiceOver >/dev/null; then
    "$@" /usr/bin/defaults write com.apple.VoiceOverTraining doNotShowSplashScreen -bool true
    "$@" /usr/bin/open -b com.apple.VoiceOver
  fi
  deadline=$((SECONDS + 30))
  until "$@" /usr/bin/lsappinfo find bundleID=com.apple.VoiceOver | /usr/bin/grep -q '^ASN:'; do
    if (( SECONDS >= deadline )); then
      fail 'VoiceOver did not start within 30 seconds. Check the desktop and run setup again.'
    fi
    /bin/sleep 1
  done
}
