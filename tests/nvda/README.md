# NVDA on GitHub Actions

The [NVDA smoke workflow](../../.github/workflows/nvda-smoke.yml) runs a fixed [reading list](reading-list.html) in headed Chrome on a fresh GitHub-hosted Windows Server 2025 desktop. It requires read access to the repository and takes no inputs or secrets.

## Run the check

Select **Actions → NVDA smoke → Run workflow** and choose a trusted revision. To use the check in another repository, review and copy the workflow, this directory and `packages/voiceover-session` together.

Use disposable desktops only. Guidepup prepares the Windows environment and installs its automation build of NVDA. The test refuses to start on a desktop already running Chrome or NVDA. Keep the page synthetic because the Actions log contains spoken text.

## Read the results

Open **Read the fixture with NVDA and Chrome**. Each dispatched command clears the speech log and captures fresh English announcements. The focus IDs come from the fixture and must match Chrome's active element.

| Command | Required observation |
| --- | --- |
| Control+Home, then H three times | Reading list at level 1, Preferences and Reader at level 2 |
| Shift+H | Preferences at level 2 |
| Tab | Show finished books, unchecked checkbox, focus on `finished` |
| Space, then replay the same command ID | NVDA announces checked and Chrome confirms a single change |
| Tab | Name, blank edit field, focus on `name` |
| Attempt H | The test blocks the shortcut before dispatch and confirms the focused field stayed empty |

**Verify desktop cleanup** checks that Chrome and NVDA exited even if a speech assertion failed. A cancelled or timed-out run without this check leaves cleanup unverified.

## Interactive session boundary

The test uses the shared session polling loop, a real WebSocket connection and the runner's loopback HTTP proxy. A synthetic service on the runner supplies a job identity, lease, commands and the fixture. It checks the job audience, session token and tunnel subscription. No request goes to AccessLint. The test measures NVDA's speech log and does not check audible output.

The [interactive Windows workflow](../../packages/voiceover-session/windows/README.md) uses a separate job identity. The synthetic smoke exercises its browser launch, native foreground checks, command handler and process cleanup. An interactive launch additionally requires authorization, a registered workflow and a developer tunnel.

## Local checks

Use Node.js 24, installed Chrome and loopback access. The final check uses real headless Chrome with simulated NVDA input to verify that editable fields and passed-through heading keys cannot receive unintended text.

```sh
cd packages/voiceover-session
npm ci --ignore-scripts --workspaces=false
node --test
cd windows
npm ci --ignore-scripts --workspaces=false
node --test chrome-guards.mjs
```
