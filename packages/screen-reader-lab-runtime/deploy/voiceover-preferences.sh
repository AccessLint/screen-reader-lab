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
done
