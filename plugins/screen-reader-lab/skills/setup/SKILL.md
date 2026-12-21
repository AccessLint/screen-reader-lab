---
name: setup
description: Connect Screen Reader Lab to Claude, pair a Mac, check VoiceOver availability or set up GitHub Actions with a customer-authorized workflow pull request.
metadata:
  internal: true
---

Use the hosted AccessLint connection at `https://mcp.accesslint.com/mcp`. Keep sign-in, pairing codes, permissions and website approvals under the user's control. Never ask for credentials in chat or switch to the local VM plugin.

## Check the connection

Call `voiceover_workers_list` with `{}` or with `url` if the user supplied a specific test page. Keep secrets out of URLs. Report the returned Mac names, statuses, preferred Mac and any approval or cloud eligibility for that URL. For availability alone, report any repositories in `cloud.repositories` and stop here. Never open a session during setup.

- If tools are missing, have the user connect through OAuth under **Connectors** on the plugin page. In Claude Code, use `/mcp` and select `plugin:screen-reader-lab:accesslint`. Match the AccessLint account and workspace in [Mac settings](https://app.accesslint.com/settings/voiceover_workers), then reconnect. API keys cannot run VoiceOver.
- If only `voiceover_setup` is available, call it with `{}` for pairing help. For unknown inventory, check the connection before suggesting a new pairing. A legacy connection may already have a Mac.
- If a paired Mac is offline, check that the host is awake and the guest is signed in. For **Waiting for DNS**, wait a few minutes and choose **Check Again**. For a busy Mac, let the current session finish.

## Set up GitHub Actions

Use this path when the user wants a temporary Mac or a workflow PR. Keep setup separate from running a test. A status check, pairing request or website test never authorizes a repository change.

1. Confirm the exact GitHub.com `OWNER/REPO` and AccessLint workspace. Check `voiceover_workers_list` with `{}` when available. If `cloud.repositories` already lists the target, report it and stop. Otherwise have the repository owner install [Screen Reader Lab](https://github.com/apps/screen-reader-lab/installations/new) for the selected repository. The app uses Actions read/write and Metadata read. Leave installation and access decisions to the user.
2. For a requested workflow PR, use [the bundled helper](scripts/workflow_pr.py) only in the customer’s own terminal with Python 3 and GitHub CLI signed in to github.com. Confirm the intended account. If sign-in is needed, have the customer run `gh auth login --hostname github.com` locally. Never read, print, copy or request tokens. Never use an assistant service account, AccessLint’s credentials or a remote sandbox’s GitHub identity.
3. Preview with `python3 -I "<skill-directory>/scripts/workflow_pr.py" OWNER/REPO`, resolving the path relative to this skill and passing the repository as a single argument. Show the account, target, base, branch, one-file diff and pinned runner link. The PR adds only `.github/workflows/screen-reader-lab.yml`. The workflow accepts a request ID, uses GitHub OIDC and needs no customer secrets. Push and PR events can trigger existing CI. Future VoiceOver launches can cost the repository owner GitHub Actions minutes.
4. Once the customer approves that draft PR, repeat the same command with `--create REVIEW_ID` using the preview’s exact review ID. The helper uses the customer’s authenticated `gh api` to create a branch, commit and draft PR. Return its GitHub link. Never merge, trigger a workflow, broaden permissions or replace a file or branch. On a conflict, missing release, denied permission, changed preview or uncertain result, report it and stop. If a branch was created without a confirmed PR, point the customer to the branch for review.
5. After the customer merges, check `voiceover_workers_list` with `{}` again. Registration can refresh asynchronously. Only report readiness when the exact repository appears in `cloud.repositories`. Otherwise check the selected installation, workspace and release. Obtain separate permission for any test.

If this chat cannot use the customer's local terminal, offer the bundled Python file as a download or link to [the helper source](https://github.com/AccessLint/screen-reader-lab/blob/main/plugins/screen-reader-lab/skills/setup/scripts/workflow_pr.py). Show the same preview and create commands using the saved file path. The customer runs both locally and keeps the review ID there. Never claim a PR was created without a confirmed GitHub URL.

## Pair a Mac when requested

1. Before pairing, save the narrowest matching rule in **Approved websites** for the selected workspace. A full URL covers just that page, including the trailing slash. A hostname covers HTTPS on port 443 for that host alone. Paired and temporary Macs share these rules. Never broaden them to bypass a block.
2. On an Apple silicon Mac running macOS 26 or later, have the user download the app ZIP from [Screen Reader Lab for Mac](https://github.com/AccessLint/screen-reader-lab-mac/releases/latest). Open the app and choose **Download** (about 27 GB the first time). Complete the Automation, Accessibility, VoiceOver AppleScript and Screen Recording prompts inside the virtual Mac.
3. Choose **Connect to AccessLint**, copy the code and choose **Open AccessLint**. Enter the code only in AccessLint within ten minutes, select the workspace, name the Mac and approve the pairing.
4. Once connected, check `voiceover_workers_list` again. If the user also asked to test a page, continue with the [VoiceOver workflow](../voiceover/SKILL.md) on this connection.
