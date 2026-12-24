---
name: setup
description: Check VoiceOver availability, pair a Mac or connect the Screen Reader Lab GitHub App.
metadata:
  internal: true
---

Give one step at a time. Never launch during setup or ask for credentials or pairing codes.

## Local setup

For an explicit local plugin or localhost request, share [local setup](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab#local-setup) and stop. The local plugin uses Tart on the host Mac and works without pairing. Its setup command creates the unpaired `lab-local` VM. Approve VoiceOver permissions inside the guest. Only **Watch live** requests Screen Recording.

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
| `not_connected` | If unsure, ask whether it was previously connected. Stop on lost or suspended access. Recheck pending requests. Otherwise guide the first connection. |
| `workflow_pending` | After a merge, wait and recheck. Otherwise offer **Preview workflow**. Read the [workflow instructions](references/workflow.md) only on request. Get approval before any write. Never merge. |

If `repository` is unsupported, recheck with `{}`. For an unlisted repository, check for lost access before sharing the guide.

Before sharing the [GitHub Actions guide](https://www.accesslint.com/help/test-with-voiceover/#github-actions), explain that the app needs Actions (read/write) across all workflows and Metadata (read). Eligible workspace members can see configured repository names and run tests without individual GitHub access. Launches use the owner’s Actions minutes and may incur charges.

Have the owner choose **Only select repositories** or edit the selection. For **Request**, wait for approval. Ask the user to return with “Check Screen Reader Lab setup for OWNER/REPO.”

## Page approval

Check `url` separately. Without it, `cloud.approved: false` is expected. Share `cloud.approvalUrl` for `approval_required`. Never bypass a block. Follow the [VoiceOver workflow](../voiceover/SKILL.md) only for a requested test.
