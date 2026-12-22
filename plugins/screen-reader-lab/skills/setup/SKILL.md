---
name: setup
description: Check VoiceOver availability, help users pair a Mac or connect the Screen Reader Lab GitHub App, and preview a workflow before opening an approved draft pull request.
metadata:
  internal: true
---

For VoiceOver, use only the hosted AccessLint connection at `https://mcp.accesslint.com/mcp`. Keep sign-in, pairing codes, permissions and website approvals under the user's control. Never ask for credentials in chat.

## Check the connection

Start with `voiceover_workers_list({})`. Report the workspace from `githubSetup.workspace` when present, relevant Mac names and statuses, the preferred Mac and available repositories in `cloud.repositories`. Without a URL, `cloud.approved: false` is expected. Never start a session during setup.

For a status request, check any named repository below, report the result and stop. For open-ended setup, offer **Use my Mac** and, when `githubSetup` or `cloud.enabled` indicates access, **Use a temporary Mac with GitHub Actions**. Honor an explicit choice. Skip GitHub entirely for personal Mac setup.

Check a requested page separately with `voiceover_workers_list` using only `url`. Keep secrets out of URLs. Share `cloud.approvalUrl` for `approval_required`. Stop on a blocked page or revoked access. Never switch routes to bypass a restriction.

- If tools are missing, have the user connect through OAuth under **Connectors** on the plugin page. In Claude Code, use `/mcp` and select `plugin:screen-reader-lab:accesslint`. Match the AccessLint account and workspace in [Mac settings](https://app.accesslint.com/settings/voiceover_workers), then reconnect. API keys cannot run VoiceOver.
- If only `voiceover_setup` is available or inventory is unknown, check the connection and workspace before suggesting a new pairing. A legacy connection may already have a Mac. For pairing requests, share the guide below.
- If a paired Mac is offline, check that the host is awake and the guest is signed in. For **Waiting for DNS**, wait a few minutes and choose **Check Again**. For a busy Mac, let the current session finish.

## Check a GitHub repository

Confirm the AccessLint workspace and GitHub.com `OWNER/REPO`. Ask for missing details. Require at most 256 characters matching `^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$` and reject `.` or `..` as the repository.

Check the tool’s input schema for `repository`. When supported, always call `voiceover_workers_list({"repository":"OWNER/REPO"})` without a URL, even if the workspace listing already showed that repository as ready. Repeat this exact check after the user returns from GitHub and after a merge. A workspace-wide status can refer to a different repository.

Stop if access was removed or suspended, a previously confirmed connection is now missing, or the workspace changed. Ask the user to verify the workspace and access with the owner. Never recommend reconnecting or proceed to a workflow preview while access is in doubt.

Only report **ready** when the exact repository appears in the latest `cloud.repositories` for the intended workspace. Skip setup and stop there. For an unlisted repository, use the targeted `githubSetup.status` to give one next step. Treat a missing status as `unknown`.

| Status | Next step |
| --- | --- |
| `unknown` | Check OAuth and the selected workspace, which may be missing from the reply. For a personal repository, verify the connected GitHub identity. For an organization, verify the linked GitHub owner. |
| `not_connected` | Stop if this repository was previously connected. If unclear, ask whether it was connected before. For a recent request or installation, offer **Check again**. Only offer **Connect Screen Reader Lab on GitHub** for a first connection. |
| `workflow_pending` | Access is connected. Allow time for registration after a merge. Otherwise offer **Preview workflow**. |
| `ready` without a matching listing | Stop and recheck the workspace and repository. |

If an older connector omits `repository` from its schema or rejects it as unsupported, use a fresh `voiceover_workers_list({})` result. If the exact repository is unlisted, check for prior access before sharing [AccessLint’s GitHub Actions guide](https://www.accesslint.com/help/test-with-voiceover/#github-actions). Never infer that the app is absent from missing fields or use an earlier listing after a failed check.

### Connect on GitHub

Before sharing the guide, explain that Actions read/write covers all workflows in the selected repository. The app also needs Metadata read. In a linked organization workspace, members with temporary Mac access can see configured repository names and launch tests even without individual GitHub access. Each launch uses the repository owner's GitHub Actions minutes and may incur charges. Connecting starts no test.

Share the AccessLint guide from `githubSetup.guideUrl`. Have the owner choose **Only select repositories** for the named repository, or edit the existing selection. If GitHub offers **Request**, wait for owner approval. Leave installation and permission changes to the owner. Ask the user to return with “Check Screen Reader Lab setup for OWNER/REPO.” A redirect alone cannot confirm access.

## Preview the workflow

Proceed only when the user requests a preview or workflow PR for a repository with confirmed access. Explain that setup contacts GitHub through the customer's local GitHub CLI and requests the runner revision from AccessLint’s public API. Keep test URLs, page content and session results out of GitHub requests, commits and PRs. A status check, pairing request or page test never authorizes a repository change. Never merge a PR.

Use `gh api --hostname github.com` for GitHub requests. Let `gh` handle authentication. Never inspect credentials, use a service account or send GitHub credentials to AccessLint. If sign-in is needed, ask the user to run `gh auth login --hostname github.com` locally. Without access to their terminal, give them the read-only checks to run locally, then the reviewed commands after approval. Never use a remote sandbox's GitHub identity.

### Read-only checks

1. Use `gh api --hostname github.com user --include --jq '{login, id}'` to confirm the account ID and login. If GitHub returns an X-OAuth-Scopes header without `workflow`, stop and explain the missing permission. Leave permission changes to the user.
2. Read `repos/OWNER/REPO`. Confirm the canonical name and ID. Stop if the repository is archived, disabled, lacks push access or uses `screen-reader-lab/setup` as its default branch. Read `commits/BASE` under that repository for the default branch's commit and tree SHAs. Quote arguments and URL-encode branch names.
3. Check `contents/.github/workflows/screen-reader-lab.yml?ref=BASE_SHA`, `git/ref/heads/screen-reader-lab/setup` and `pulls?state=all&head=OWNER:screen-reader-lab/setup` under that repository. Link any existing workflow, branch or matching PR, including closed PRs. Never overwrite them. Only a confirmed 404 on the file or ref in the accessible repository counts as missing. Stop on ambiguous results or denied access.
4. Fetch `https://app.accesslint.com/api/v1/screen-reader-lab` with a separate unauthenticated GET using `Accept: application/json` and `User-Agent: ScreenReaderLab-Setup/1.0 (+https://github.com/AccessLint/screen-reader-lab)`. Require HTTP 200 without redirects and a `workflow_sha` matching `^[0-9a-f]{40}$`. Verify `repos/AccessLint/screen-reader-lab/contents/.github/workflows/voiceover-session.yml?ref=WORKFLOW_SHA` is that file using `gh api`. Stop if either check fails. Never substitute a branch or tag.

If the workflow exists, compare its name and reusable workflow reference with the verified release and check `actions/workflows/screen-reader-lab.yml` for disabled status. Flag mismatches or disabled workflows for review. Stop if any existing workflow, setup branch or matching PR was found.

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

Recheck the exact repository in AccessLint. Stop unless the same workspace still reports `workflow_pending` for that repository. Repeat the read-only checks. If the account, repository, base, release or diff changed, stop and request fresh approval of the new preview. Leave the local checkout untouched.

1. Use `gh api --hostname github.com --method POST --input -` with literal JSON under `repos/OWNER/REPO`. Create a tree at `git/trees` with `base_tree` set to the reviewed tree SHA and one `tree` entry containing the approved path, mode `"100644"`, type `blob` and exact YAML as `content`. Create a commit at `git/commits` with `tree` set to the returned tree SHA, `parents` containing only the reviewed base commit and `message` “Set up Screen Reader Lab for GitHub Actions”.
2. POST `git/refs` with `ref` set to `refs/heads/screen-reader-lab/setup` and `sha` set to the new commit. Never update or force an existing ref. Read the ref back and verify its SHA and the one-file diff against the approved base before opening the PR.
3. Run `gh pr create --draft --repo github.com/OWNER/REPO --base BASE --head screen-reader-lab/setup` with explicit `--title` and `--body` values explaining the pinned runner, OIDC and charges. Verify the returned PR's repository, head SHA, base and draft status with `gh pr view` before sharing its URL.

On conflict, failure or uncertain outcome, stop and report any confirmed branch or PR for inspection. Never blindly retry a write. Leave review and merge to the user. After merge, repeat the repository check above. Ask separately before any test.

## Help the user pair a Mac

When the user asks to pair a Mac, share [AccessLint’s Mac pairing guide](https://www.accesslint.com/help/test-with-voiceover/#pair-your-mac). Leave installation, permissions and pairing to the user. Never provide a direct download link, run an installer or ask for a pairing code.

Recommend the narrowest matching rule in **Approved websites** for the selected workspace. A full URL covers just that page, including the trailing slash. A hostname covers HTTPS on port 443 for that host alone. Paired and temporary Macs share these rules. Never broaden them to bypass a block.

Wait for the user to confirm pairing. Then check `voiceover_workers_list` again. If the user also asked to test a page, continue with the [VoiceOver workflow](../voiceover/SKILL.md) on this connection.
