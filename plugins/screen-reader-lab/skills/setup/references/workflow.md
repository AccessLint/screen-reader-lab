# Preview a GitHub Actions workflow

Require a preview or draft PR request and confirmed `workflow_pending` status. Tell the user you’ll check GitHub with their local CLI and fetch AccessLint’s public runner revision.

Require `OWNER/REPO` matching `^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$` (maximum 256 characters). Reject `.` and `..` as repository names.

Use `gh api --hostname github.com` with the user’s account. Without terminal access, give them read-only commands first and write commands only after approval. Leave sign-in and permissions to them. Never use a sandbox identity, inspect credentials or send test data to GitHub.

## Read-only checks

1. Verify the login and ID with `user --include`. Stop if the returned OAuth scopes omit `workflow`. Confirm the canonical repository name, ID, push access and default branch commit and tree SHAs. Stop for archived or disabled repositories or a default branch named `screen-reader-lab/setup`. Quote arguments and URL-encode branch names.
2. GET `https://app.accesslint.com/api/v1/screen-reader-lab` without credentials or redirects. Send `Accept: application/json` and `User-Agent: ScreenReaderLab-Setup/1.0 (+https://github.com/AccessLint/screen-reader-lab)`. Require HTTP 200, a `workflow_sha` matching `^[0-9a-f]{40}$` and the [reusable workflow](https://github.com/AccessLint/screen-reader-lab/blob/WORKFLOW_SHA/.github/workflows/voiceover-session.yml) at that SHA on GitHub.
3. Check `.github/workflows/screen-reader-lab.yml` at the base commit, branch `screen-reader-lab/setup` and matching PRs in all states. Link existing work and stop. Flag disabled workflows or mismatched names or pins. Only a confirmed 404 on the file or ref counts as absent. Stop on uncertainty.

Show the account, repository, base branch and commit, proposed branch, runner link and one-file diff. Replace `WORKFLOW_SHA` in the link and template. Preserve the request expression.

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

Explain that CI may run. The workflow accepts only a request ID. AccessLint verifies the GitHub job via OIDC before sending the URL. The workflow uses no repository secrets and makes no recording. Readers can see logs. **Watch live** shares Safari on request. Each launch needs separate confirmation and may cost the repository owner GitHub Actions minutes.

## After explicit approval of this draft

Recheck the workspace, repository, `workflow_pending` status and read-only checks. Any change requires a new preview and approval. Leave the checkout untouched.

1. POST literal JSON via `gh api --hostname github.com --method POST --input -` under `repos/OWNER/REPO`. Create a tree from the reviewed base tree with only the approved file (blob, mode `100644`). Create a commit with the reviewed base as sole parent.
2. Create `refs/heads/screen-reader-lab/setup` at that commit. Never update or force a ref. Verify the head SHA and one-file diff against the approved base.
3. Use `gh pr create --draft` with explicit repo, base, head, title and body covering the pin, OIDC and potential charges. Verify repository, base, head SHA and draft status with `gh pr view` before sharing the link.

On failure, report confirmed work and stop. Never retry an uncertain write or merge. After the user merges, recheck setup.
