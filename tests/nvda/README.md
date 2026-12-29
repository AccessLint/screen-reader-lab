# NVDA on GitHub Actions

The [NVDA smoke workflow](../../.github/workflows/nvda-smoke.yml) runs a fixed [reading list](reading-list.html) in headed Chrome on a fresh GitHub-hosted Windows Server 2025 desktop. It requires read access to the repository and takes no inputs or secrets.

## Run the check

On the experiment branch, push to `codex/nvda-windows-smoke` or re-run an existing job. To use the check in another repository, copy the workflow, this directory and `packages/voiceover-session` together, remove the branch-specific push trigger and review the files before adding them to the default branch. Select **Actions → NVDA smoke → Run workflow** and choose a trusted revision.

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

The proposed Windows worker uses the `https://app.accesslint.com/nvda-cloud` audience and `/api/v1/nvda_cloud_workers/{request_id}/` endpoints for claim, poll and finish. A claim must specify `reader: nvda`, `browser: chrome` and one tunnel ID and path. The smoke workflow has no OIDC permission. The hosted service still needs separate NVDA authorization, workflow registration and command validation before accepting live jobs.

The supported commands are `heading` with direction `next` or `previous`, `tab`, `toggle` for a focused checkbox, and `read` for system focus. Silence returns a null speech value. A repeated command ID returns the previous receipt. Conflicting reuse ends the session. The worker disables navigation and live video. It checks DOM focus on the synthetic page. This does not establish Windows foreground ownership or NVDA browse mode for arbitrary applications.

Run `npm ci --ignore-scripts --workspaces=false` and `node --test` in `packages/voiceover-session` to check the protocol locally. The tests need loopback access.
