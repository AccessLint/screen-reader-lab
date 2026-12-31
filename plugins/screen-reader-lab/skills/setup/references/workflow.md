# Preview a GitHub Actions workflow

Use this procedure for the optional draft PR. A request to generate a local file only authorizes local setup. Confirm the reader and repository, then use the user's GitHub CLI to prepare a preview. Never use `gh pr create --dry-run` for a local preview because it can push changes.

The shared caller is `.github/workflows/accesslint-lab.yml`. Use `accesslint/setup-lab` as the proposed branch.

| Reader | Release field | Reusable workflow |
| --- | --- | --- |
| NVDA | `nvda_workflow_sha` | `nvda-session.yml` |
| VoiceOver | `workflow_sha` | `voiceover-session.yml` |

Require `OWNER/REPO` matching `^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$` (maximum 256 characters). Reject `.` and `..` as repository names.

Use `gh api --hostname github.com` with the user’s account. Without terminal access, give them read-only commands first and write commands only after approval. Leave sign-in and permissions to them. Never use a sandbox identity, inspect credentials or send test data to GitHub.

## Read-only checks

1. Verify the login and ID with `user --include`. Check workflow write permission. For OAuth tokens with a reported scope list, require the `workflow` scope. Confirm the canonical repository name, ID, push access and default branch commit and tree SHAs. Stop for archived or disabled repositories or a default branch matching the proposed branch. Quote arguments and URL-encode branch names.
2. GET `https://app.accesslint.com/api/v1/screen-reader-lab` without credentials or redirects. Send `Accept: application/json` and `User-Agent: ScreenReaderLab-Setup/1.0 (+https://github.com/AccessLint/screen-reader-lab)`. Require HTTP 200, `dispatch` set to `cli`, both release fields matching `^[0-9a-f]{40}$` and each corresponding reusable workflow at its commit under `AccessLint/screen-reader-lab/.github/workflows/`. Stop if any of these checks fail.
3. Check the selected file at the base commit, the proposed branch and matching PRs in all states. Link existing work and stop. Flag disabled workflows or mismatched names or pins. Only a confirmed 404 on the file or ref counts as absent. Stop on uncertainty.

Generate the exact file with `accesslint lab init --dry-run`. Compare the output with the local file if it exists. Stop for local edits, a different revision, or `REVIEWED_SHA`. The shared workflow name is `accesslint-lab`. Verify each job’s `uses` pin against its release field. Show the account, repository, base branch and commit, proposed branch, runner link and one-file diff. Ask for explicit approval to publish this change as a draft PR.

Use the two published revisions in the generated file. This unpinned example is for local review only.

```yaml
name: accesslint-lab

on:
  workflow_dispatch:
    inputs:
      reader:
        description: Screen reader
        required: true
        type: choice
        options:
          - voiceover
          - nvda
      request_id:
        description: Screen Reader Lab request ID
        required: true
        type: string

permissions:
  contents: read
  id-token: write

jobs:
  voiceover:
    if: inputs.reader == 'voiceover'
    uses: AccessLint/screen-reader-lab/.github/workflows/voiceover-session.yml@REVIEWED_SHA
    with:
      request_id: ${{ inputs.request_id }}
  nvda:
    if: inputs.reader == 'nvda'
    uses: AccessLint/screen-reader-lab/.github/workflows/nvda-session.yml@REVIEWED_SHA
    with:
      request_id: ${{ inputs.request_id }}
```

The workflow accepts the selected reader and a request ID. Exactly one job runs per session. Explain that CI may run. AccessLint verifies the GitHub job via OIDC before sending the URL. The workflow uses no repository secrets and makes no recording. Readers can see logs. **Watch live** shares Safari on request. Each launch needs separate confirmation and may cost the repository owner GitHub Actions minutes.

## After explicit approval of this draft

Recheck the workspace, repository and read-only checks. Any change requires a new preview and approval. Leave the checkout untouched.

1. POST literal JSON via `gh api --hostname github.com --method POST --input -` under `repos/OWNER/REPO`. Create a tree from the reviewed base tree with only the approved file (blob, mode `100644`). Create a commit with the reviewed base as sole parent.
2. Create the selected branch under `refs/heads/` at that commit. Never update or force a ref. Verify the head SHA and one-file diff against the approved base.
3. Use `gh pr create --draft` with explicit repo, base, head, title and body covering the pin, OIDC and potential charges. Verify repository, base, head SHA and draft status with `gh pr view` before sharing the link.

On failure, report confirmed work and stop. Never retry an uncertain write or merge. After the developer merges, follow the [setup instructions](../SKILL.md) for the selected reader and recheck the connection.
