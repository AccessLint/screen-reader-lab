# NVDA and Chrome on Windows

The [interactive worker](../../../.github/workflows/nvda-session.yml) uses one GitHub-hosted Windows Server 2025 desktop per approved session. The [synthetic smoke test](../../../tests/nvda/README.md) runs separately with a local relay and no GitHub identity.

The Windows package pins Guidepup, its setup tool and Playwright. Run the Guidepup setup commands from this directory on a disposable Windows desktop. The shared [session loop](../serve.mjs) handles command IDs, tunnel disconnections and deadlines. The Windows adapter validates each command and checks Chrome focus around input.

## Register a caller

Install [GitHub CLI](https://cli.github.com/) and use `gh auth login` with an account that has write access to the selected repository. In that checkout, preview the workflow with `accesslint lab init --dry-run`. Run `accesslint lab init` to create `.github/workflows/accesslint-lab.yml` at the Git root.

The workflow is named `accesslint-lab`. If `REVIEWED_SHA` appears, keep the draft local. Rerun the same command once both releases are available to fill in the revisions on an unmodified draft. Your assistant can show the pinned diff and, with explicit approval, open a draft PR for just this file. Review and merge it into the default branch. The CLI reads the NVDA job’s `uses` revision from that branch. It must match the AccessLint Windows release.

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

After one confirmed launch, the AccessLint CLI calls GitHub using your local `gh` credentials and reports the resulting run ID to AccessLint. Only its first attempt can claim a session. The workflow uses [GitHub.com's reusable workflow identity](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#job-context) to check out its own revision. Keep the request ID opaque. Never put a URL, port, token, page content or test instructions in the dispatch.

## Run a session

Use a separate server with trusted synthetic content. The developer authorizes supported GET requests to the whole service. Keep sensitive files, credentials, private APIs and privileged upstreams off it. Run this command in the foreground in a dedicated terminal for the selected workspace.

```sh
accesslint lab connect --reader nvda http://localhost:5173/demo --repo OWNER/REPO
```

Give the connector only the resulting `accesslint://tunnel/<uuid>` reference and repository. Confirm one Windows launch and any Actions charges. Keep the preview and CLI running until the session closes. Ctrl+C stops sharing and requests cancellation if the job is still waiting for a worker. A disconnected or expired tunnel needs a fresh launch.

The job exchanges a GitHub OIDC token for audience `https://app.accesslint.com/nvda-cloud` at `/api/v1/nvda_cloud_workers/{request_id}/claim`. A lease must identify NVDA and Chrome and one tunnel. Setup removes job token variables from package installation. The worker clears job credentials before starting Chrome and Guidepup. The interactive job suppresses command output and uploads no recordings, frames or transcripts. AccessLint receives bounded speech and focus evidence, which can include application data.

## Interpret results

- `read` reports system focus. `tab` moves to the next focusable target. `heading` supports `next` and `previous`. `toggle` requires a focused, enabled native checkbox.
- Every command checks the Chrome process, foreground window, NVDA process, exact page URL and document focus before and after input. A changed window, unexpected navigation or uncertain input ends the session. The desktop checks sample ownership and cannot prove uninterrupted focus between samples.
- Heading input is restricted to static page and heading targets. If NVDA passes H through to the page, the worker intercepts the keystroke and discards the observation. Guidepup exposes no independent browse-mode reading here. Use trusted pages only.
- An observed announcement describes NVDA's speech log. A completed command with null speech provides no announcement evidence. A blocked command sent no input. A repeated ID returns the prior result. Conflicting reuse stops the session.
- The session permits at most 256 distinct commands, five idle minutes and nine total minutes including startup. Close the session explicitly. Verified cleanup requires shutdown and a separate Windows process check. A cancelled job may leave cleanup unverified.
