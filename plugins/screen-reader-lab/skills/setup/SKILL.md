---
name: setup
description: Set up VoiceOver or NVDA, create a local workflow or prepare a draft pull request for GitHub Actions.
metadata:
  internal: true
---

Give one step at a time. Never launch during setup or ask for credentials or pairing codes.

## Workflow setup

For a request to create a workflow, use the AccessLint CLI in the intended Git checkout. Preview with `accesslint lab init --dry-run`. For a requested local write, omit `--dry-run`. Show the resulting path and diff, including an untracked file. Local initialization requires no GitHub sign-in or MCP connection.

Keep drafts with `REVIEWED_SHA` local. Rerun the same initializer after a compatible release to complete an unchanged draft. Preserve developer edits. For a pinned workflow, offer a draft PR when useful. Follow the [PR instructions](references/workflow.md) only with the developer’s explicit approval to publish. Never stage unrelated changes or merge.

## NVDA on Windows

For NVDA, use the same workflow as VoiceOver. Run `accesslint lab doctor --reader nvda --format json` to check readiness. The workflow is named `accesslint-lab` at `.github/workflows/accesslint-lab.yml`. For a requested connection after merge, check GitHub CLI sign-in and write access to the selected repository. Explain that sharing the port exposes supported GET routes including source and data. Get permission before sharing. Have the developer run `accesslint lab connect --reader nvda --repo OWNER/REPO http://localhost:PORT` in the foreground in a dedicated terminal. Ctrl+C stops sharing. Check `nvda_workers_list({})` in the same workspace. Confirm the exact printed tunnel reference, repository and possible Actions charges before any separately requested launch. Skip Mac setup.

## Local setup

For an explicit local plugin request, share [local setup](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab#local-setup) and stop. The local plugin supplies Tart and creates or reuses the unpaired `lab-local` VM. Approve VoiceOver permissions inside the guest. Only **Watch live** requests Screen Recording.

## Hosted setup

Call `voiceover_workers_list({})` on `https://mcp.accesslint.com/mcp`. For missing tools or unknown inventory, check OAuth and the [workspace](https://app.accesslint.com/settings/voiceover_workers). For status requests, check the named Mac, repository or page, report and stop.

Honor the user’s choice. Otherwise offer **Use my Mac** and, when `githubSetup` or `cloud.enabled` is available, **Use a temporary Mac with GitHub Actions**.

## Use my Mac

Share the [Mac pairing guide](https://www.accesslint.com/help/test-with-voiceover/#pair-your-mac). Leave installation and permissions to the user. Recheck after pairing. Skip GitHub.

## Use GitHub Actions

Confirm `githubSetup.workspace` and `OWNER/REPO`. Call `voiceover_workers_list({"repository":"OWNER/REPO"})` even if listed. Repeat after connection or merge. Stop if the workspace changes.

| `githubSetup.status` | Next step |
| --- | --- |
| `ready` | Confirm the exact name in the latest `cloud.repositories` and stop. |
| `unknown`, missing or inconsistent | Stop and verify OAuth, workspace and GitHub owner. |
| `not_connected` | Run `accesslint lab doctor --reader voiceover --format json` and check GitHub CLI as described below. Verify repository write access and the pinned caller on the default branch. If the caller is missing, offer **Preview workflow** with `accesslint lab init --dry-run` or the [workflow instructions](references/workflow.md) for a draft PR. Get approval before any write. Never merge. |

For `not_connected`, check `gh --version` on the developer’s machine. If unavailable, share the [GitHub CLI installer](https://cli.github.com/) and pause. Check `gh auth status --active --hostname github.com`. If sign-in is needed, have the developer run `gh auth login` locally and recheck. Without local terminal access, give them these checks one at a time. Never ask them to paste authentication output.

Follow the workflow setup above for the selected VoiceOver repository. Wait for a pinned workflow on the default branch before starting the tunnel.

Share the [GitHub Actions guide](https://www.accesslint.com/help/test-with-voiceover/#github-actions). Once the reviewed workflow is present, have the developer run the appropriate command in the foreground in a dedicated terminal. Never start it as a background job. Use `accesslint lab connect --repo OWNER/REPO HTTPS_PAGE` for a public page or `accesslint lab connect --repo OWNER/REPO http://localhost:PORT` for a trusted local preview. Sharing a port exposes all supported GET routes, including source and data. Obtain approval first.

Keep that terminal open until the session ends. Ctrl+C stops the tunnel. Recheck the workspace and repository after the CLI connects. Each confirmed launch uses the repository owner's Actions minutes and may incur charges. Never request tokens or dispatch manually.

## Page approval

Check `url` separately. Without it, `cloud.approved: false` is expected. Share `cloud.approvalUrl` for `approval_required`. Never bypass a block. Follow the [VoiceOver workflow](../voiceover/SKILL.md) only for a requested test.
