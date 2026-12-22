---
name: setup
description: Connect Screen Reader Lab to Claude, pair a Mac, check VoiceOver availability or set up GitHub Actions with a customer-authorized workflow pull request.
metadata:
  internal: true
---

Use the hosted AccessLint connection at `https://mcp.accesslint.com/mcp`. Keep sign-in, pairing codes, permissions and website approvals under the user's control. Never ask for credentials in chat or switch to the local VM plugin.

## Check the connection

Call `voiceover_workers_list` with `{}` or with `url` if the user supplied a specific test page. Keep secrets out of URLs. Report the returned Mac names, statuses, preferred Mac and repositories in `cloud.repositories`. Without a URL, `cloud.approved: false` is expected. With a URL, report its eligibility and share `cloud.approvalUrl` if `cloud.reason` is `approval_required`. For availability alone, stop here. Never open a session during setup.

- If tools are missing, have the user connect through OAuth under **Connectors** on the plugin page. In Claude Code, use `/mcp` and select `plugin:screen-reader-lab:accesslint`. Match the AccessLint account and workspace in [Mac settings](https://app.accesslint.com/settings/voiceover_workers), then reconnect. API keys cannot run VoiceOver.
- If only `voiceover_setup` is available, call it with `{}` for pairing help. For unknown inventory, check the connection before suggesting a new pairing. A legacy connection may already have a Mac.
- If a paired Mac is offline, check that the host is awake and the guest is signed in. For **Waiting for DNS**, wait a few minutes and choose **Check Again**. For a busy Mac, let the current session finish.

## Set up GitHub Actions

Use the customer's local GitHub CLI only when they request a workflow PR. Explain that setup contacts GitHub directly through the CLI and requests the runner revision from AccessLint’s public API. Keep test URLs, page content and session results out of GitHub requests, commits and PRs. A status check, pairing request or page test never authorizes a repository change. Never merge a PR or start a session during setup.

Confirm the AccessLint workspace and exact GitHub.com `OWNER/REPO`. Accept only a repository name matching `^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$` and reject `.` or `..` as the repository. Check `voiceover_workers_list` with `{}` when available. If `cloud.repositories` already includes that repository, report it and stop.

Explain that members with temporary Mac access in a linked organization workspace can see configured repository names and launch tests even without individual access to those repositories on GitHub. Have the owner install [Screen Reader Lab](https://github.com/apps/screen-reader-lab/installations/new) using **Only select repositories** with Actions read/write and Metadata read.

Use `gh api --hostname github.com` for GitHub requests. Let `gh` handle authentication. Never inspect credentials, use a service account or send GitHub credentials to AccessLint. If sign-in is needed, ask the user to run `gh auth login --hostname github.com` locally. Without access to their terminal, give them the read-only checks to run locally, then the reviewed commands after approval. Never use a remote sandbox's GitHub identity.

### Preview without writing

1. Use `gh api --hostname github.com user --include --jq '{login, id}'` to confirm the account ID and login. If GitHub returns an X-OAuth-Scopes header without `workflow`, stop and explain the missing permission. Leave permission changes to the user.
2. Read `repos/OWNER/REPO`. Confirm the canonical name and ID. Stop if the repository is archived, disabled, lacks push access or uses `screen-reader-lab/setup` as its default branch. Read `commits/BASE` under that repository for the default branch's commit and tree SHAs. Quote arguments and URL-encode branch names.
3. Check `contents/.github/workflows/screen-reader-lab.yml?ref=BASE_SHA`, `git/ref/heads/screen-reader-lab/setup` and `pulls?state=all&head=OWNER:screen-reader-lab/setup` under that repository. Stop and link any existing workflow, branch or matching PR, including closed PRs. Only a confirmed 404 on the file or ref in the accessible repository counts as missing. Stop on ambiguous results or denied access.
4. Fetch `https://app.accesslint.com/api/v1/screen-reader-lab` with a separate unauthenticated GET using `Accept: application/json` and `User-Agent: ScreenReaderLab-Setup/1.0 (+https://github.com/AccessLint/screen-reader-lab)`. Require HTTP 200 without redirects and a `workflow_sha` matching `^[0-9a-f]{40}$`. Verify `repos/AccessLint/screen-reader-lab/contents/.github/workflows/voiceover-session.yml?ref=WORKFLOW_SHA` is that file using `gh api`. Stop if either check fails. Never substitute a branch or tag.

Show the account, repository, default branch and commit, proposed branch `screen-reader-lab/setup`, runner link `https://github.com/AccessLint/screen-reader-lab/blob/WORKFLOW_SHA/.github/workflows/voiceover-session.yml` and full one-file diff for `.github/workflows/screen-reader-lab.yml`. Replace every `WORKFLOW_SHA` in the link and template with the verified SHA. Preserve the request expression literally.

```yaml
name: Screen Reader Lab @ WORKFLOW_SHA
on:
  workflow_dispatch:
    inputs:
      request_id:
        description: Screen Reader Lab request ID
        required: true
        type: string
permissions:
  contents: read
  id-token: write
jobs:
  voiceover:
    uses: AccessLint/screen-reader-lab/.github/workflows/voiceover-session.yml@WORKFLOW_SHA
    with:
      request_id: ${{ inputs.request_id }}
```

Explain that the workflow accepts only a request ID. AccessLint verifies the GitHub job through OIDC before sending the approved URL to the Mac. The workflow needs no repository secrets. People with access to the run can see job details and logs. The standard workflow returns text and makes no recording. It shares images of the Safari test window through AccessLint only when the user chooses **Watch live**.

Existing CI may run on push or PR. Each later launch requires separate confirmation and uses the repository owner's macOS Actions minutes, which may incur charges. Wait for explicit approval of this draft PR before any write.

### Create the approved draft

Repeat the read-only checks. If the account, repository, base, release or diff changed, stop and request fresh approval of the new preview. Leave the local checkout untouched.

1. Use `gh api --hostname github.com --method POST --input -` with literal JSON under `repos/OWNER/REPO`. Create a tree at `git/trees` with `base_tree` set to the reviewed tree SHA and one `tree` entry containing the approved path, mode `"100644"`, type `blob` and exact YAML as `content`. Create a commit at `git/commits` with `tree` set to the returned tree SHA, `parents` containing only the reviewed base commit and `message` “Set up Screen Reader Lab for GitHub Actions”.
2. POST `git/refs` with `ref` set to `refs/heads/screen-reader-lab/setup` and `sha` set to the new commit. Never update or force an existing ref. Read the ref back and verify its SHA and the one-file diff against the approved base before opening the PR.
3. Run `gh pr create --draft --repo github.com/OWNER/REPO --base BASE --head screen-reader-lab/setup` with explicit `--title` and `--body` values explaining the pinned runner, OIDC and charges. Verify the returned PR's repository, head SHA, base and draft status with `gh pr view` before sharing its URL.

On conflict, failure or uncertain outcome, stop and report any confirmed branch or PR for inspection. Never blindly retry a write. After the customer merges, check `voiceover_workers_list` again. Only report readiness once the repository appears in `cloud.repositories`. Registration can take time. Ask separately before any test.

## Pair a Mac when requested

1. Before pairing, save the narrowest matching rule in **Approved websites** for the selected workspace. A full URL covers just that page, including the trailing slash. A hostname covers HTTPS on port 443 for that host alone. Paired and temporary Macs share these rules. Never broaden them to bypass a block.
2. On an Apple silicon Mac running macOS 26 or later, have the user download the app ZIP from [Screen Reader Lab for Mac](https://github.com/AccessLint/screen-reader-lab-mac/releases/latest). Open the app and choose **Download** (about 27 GB the first time). Complete the Automation, Accessibility, VoiceOver AppleScript and Screen Recording prompts inside the virtual Mac.
3. Choose **Connect to AccessLint**, copy the code and choose **Open AccessLint**. Enter the code only in AccessLint within ten minutes, select the workspace, name the Mac and approve the pairing.
4. Once connected, check `voiceover_workers_list` again. If the user also asked to test a page, continue with the [VoiceOver workflow](../voiceover/SKILL.md) on this connection.
