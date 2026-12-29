# NVDA on GitHub Actions

The [NVDA smoke workflow](../../.github/workflows/nvda-smoke.yml) runs a fixed [reading list](reading-list.html) in headed Chrome on a fresh GitHub-hosted Windows Server 2025 desktop. It requires read access to the repository and takes no inputs or secrets.

## Run the check

On the experiment branch, push to `codex/nvda-windows-smoke` or re-run an existing job. To use the check in another repository, copy the workflow and this directory together, remove the branch-specific push trigger and review the files before adding them to the default branch. Select **Actions → NVDA smoke → Run workflow** and choose a trusted revision.

Use disposable desktops only. Guidepup prepares the Windows environment and installs its automation build of NVDA. The test refuses to start on a desktop already running Chrome or NVDA. Keep the page synthetic because the Actions log contains spoken text.

## Read the results

Open **Read the fixture with NVDA and Chrome**. Each step clears the speech log, sends one command and waits for a matching English announcement. The focus IDs come from the fixture and must match Chrome's active element.

| Command | Required observation |
| --- | --- |
| Control+Home, then H three times | Reading list at level 1, Preferences and Reader at level 2 |
| Shift+H | Preferences at level 2 |
| Tab | Show finished books, unchecked checkbox, focus on `finished` |
| Space | NVDA announces checked and Chrome confirms the change |
| Tab | Name, blank edit field, focus on `name` |
| Attempt H | The test blocks the shortcut before dispatch and confirms the focused field stayed empty |

**Verify desktop cleanup** checks that Chrome and NVDA exited even if a speech assertion failed. A cancelled or timed-out run without this check leaves cleanup unverified.

This experiment measures NVDA's speech log. It does not verify audible output, accept arbitrary sites, connect to a preview tunnel or open an interactive MCP session.
