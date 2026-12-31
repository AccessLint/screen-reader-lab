# Interactive VoiceOver sessions

The [reusable workflow](../../.github/workflows/voiceover-session.yml) runs one approved session on a fresh GitHub-hosted Apple silicon Mac. Use the [Screen Reader Lab setup skill](../../plugins/screen-reader-lab/skills/setup/SKILL.md) to propose the caller workflow in a selected repository. Review the pinned revision before merging. Each launch uses that repository's GitHub Actions allowance.

Sign in with GitHub CLI and run `accesslint lab connect HTTPS_PAGE` for an approved website or `accesslint lab connect http://localhost:PORT` for a local server. Use `--repo OWNER/REPO` outside the repository. Keep the CLI open for one session. After confirmation, it starts the workflow using your GitHub login. The worker accepts an opaque request UUID from the workflow. AccessLint verifies the GitHub job identity before providing a short-lived lease for one approved HTTPS page or one explicitly shared development server. GitHub credentials are removed from the worker environment before loading the VoiceOver SDK. The job needs no repository secrets.

Use only non-sensitive test data. For HTTPS pages the worker checks that every resolved address is public and uses Safari in an isolated automation window. AccessLint checks navigation requests and landing pages. Safari can contact redirect targets and subresources before a landing page check completes.

Commands support reading, moving, using the rotor, activating and navigating. AccessLint receives bounded VoiceOver text and the final URL of an approved navigation. The worker uploads no recordings or test artifacts to GitHub. Sessions end after five idle minutes or nine total minutes, including startup. The worker reserves time to close Safari and confirm cleanup before the ten-minute job timeout. Check the session status in AccessLint if the run fails. Start a new session only after confirming the previous one has ended.

When VoiceOver blocks a rotor command before sending input, the worker reports whether the cursor needs to move to a web item, another menu is visible, the rotor is already open, the rotor needs to be opened, or it closed unexpectedly. Unrecognized errors and uncertain input get a generic message to keep private diagnostics out of the chat.

## Session adapters

The Mac runner opens one [`@accesslint/voiceover`](../voiceover/README.md) session. The SDK handles cursor reads, movement, activation, navigation, the rotor and live preview. It verifies the Safari window and manages the desktop lock. The setup action starts VoiceOver before the session, so a successful cleanup reports `voiceover: unchanged` and `browser: closed`.

The [Windows worker](windows/README.md) installs Guidepup and Playwright in its own directory. It runs NVDA with Chrome and verifies that both processes have stopped at the end of the session.

Both workers use [the same session loop](serve.mjs) for their connection, deadlines, polling and command receipts. Each adapter advertises its capabilities, validates commands with `parse` and sends accepted commands through `run({ id, command }, { signal })`. VoiceOver also handles preview requests during idle polls.

Each command ID can send input once. A repeated command with the same ID returns its original receipt. Conflicting reuse or uncertain delivery ends the session. Cursor text records what the reader is on. Use the receipt source to distinguish cursor text from speech evidence.

## Development server

Use a trusted test app on a dedicated port. The developer shares **the entire port** with AccessLint and the selected GitHub runner. Paths, queries, scripts, source maps, data and rendered content may be visible to those services. Avoid sensitive data, authenticated sessions and routes where GET performs a write.

The worker authenticates to AccessLint over Action Cable, starts a temporary listener on `127.0.0.1` and opens the approved entry path in Safari. The listener accepts GET and HEAD. It relays only a validated path including query and a content preference. The developer CLI makes GET requests with its own headers. Cookies, authorization headers, request bodies and redirects are rejected. Each session allows 512 requests, four in flight, 2 MiB per response and 32 MiB total. Disconnection, expiry or session cleanup stops the listener.

The page can run scripts and read same-origin resources. The browser policy denies form submissions, frames, hot reload sockets and fetches to other origins. Explicit navigation is disabled. The page must stay on the approved URL. Reloading or changing the document can interrupt the session. Safari may contact a navigation destination before a URL check detects the change. Use trusted code even with these restrictions.

For Vite, install dependencies inside the project root. Imports using `/@fs/` and hidden paths other than `.vite` are blocked. If dependencies outside the root prevent startup, use a built preview with assets served from the same port.

## Live preview

Setup enables preview by default. Before opening Safari, the worker checks the signed VoiceOver observer’s Screen Recording permission without prompting or capturing an image. Each poll reports whether preview is available.

Only **Watch live** requests images. The observer verifies the Safari window before and after capture. Each JPEG includes the visible VoiceOver overlays within that window and the rotor while it is open in this session. **Stop preview** ends sharing. Watching leaves the session deadline unchanged.

## Development

Use Node.js 24 and run these commands in this directory. The tests use real loopback HTTP and WebSocket listeners and simulate GitHub, Action Cable and Safari. They require no credentials or desktop access.

```sh
npm ci --workspaces=false --ignore-scripts --no-audit --no-fund
npm test --workspaces=false
```

Keep the npm lockfile pinned to the signed SDK release. The hosted job installs this package independently from the Bun workspace and verifies the observer using the [setup action](../../action.yml).
