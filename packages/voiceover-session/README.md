# Interactive VoiceOver sessions

The [reusable workflow](../../.github/workflows/voiceover-session.yml) runs one approved session on a fresh GitHub-hosted Apple silicon Mac. Use the [Screen Reader Lab setup skill](../../plugins/screen-reader-lab/skills/setup/SKILL.md) to propose the caller workflow in a selected repository. Review the pinned revision before merging. Each launch uses that repository's GitHub Actions allowance.

The worker accepts an opaque request UUID from the workflow. AccessLint verifies the GitHub job identity before providing a short-lived lease and the approved URL. GitHub credentials are removed from the worker environment before loading the VoiceOver SDK. The job needs no repository secrets.

Keep test data public. The worker checks that every resolved address is public and uses Safari in an isolated automation window. AccessLint checks navigation requests and landing pages. Safari can contact redirect targets and subresources before a landing page check completes.

Commands support reading, moving, using the rotor, activating and navigating. AccessLint receives bounded VoiceOver text and the final URL of an approved navigation. The worker uploads no recordings or test artifacts to GitHub. Sessions end after five idle minutes or nine total minutes, including startup. The worker reserves time to close Safari and confirm cleanup before the ten-minute job timeout. Check the session status in AccessLint if the run fails. Start a new session only after confirming the previous one has ended.

When VoiceOver blocks a rotor command before sending input, the worker reports whether the cursor needs to move to a web item, another menu is visible, the rotor is already open, the rotor needs to be opened, or it closed unexpectedly. Unrecognized errors and uncertain input get a generic message to keep private diagnostics out of the chat.

## Live preview

Setup enables preview by default. Before opening Safari, the worker checks the signed VoiceOver observer’s Screen Recording permission without prompting or capturing an image. Each poll reports whether preview is available.

Only **Watch live** requests images. The observer verifies the Safari window before and after capture. Each JPEG includes the visible VoiceOver overlays within that window and the rotor while it is open in this session. **Stop preview** ends sharing. Watching leaves the session deadline unchanged.

## Development

Use Node.js 24 and run these commands in this directory. The tests simulate GitHub, AccessLint and Safari. They require no credentials or desktop access.

```sh
npm ci --workspaces=false --ignore-scripts --no-audit --no-fund
npm test --workspaces=false
```

Keep the npm lockfile pinned to the signed SDK release. The hosted job installs this package independently from the Bun workspace and verifies the observer using the [setup action](../../action.yml).
