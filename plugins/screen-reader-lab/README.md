# Screen Reader Lab

Check what VoiceOver announces as you move through a website in Safari. Ask Claude to list headings in reading order, check a form label or verify that a disclosure button announces its new state. The report separates the text under the VoiceOver cursor from the speech captured after a move.

You need an AccessLint account with VoiceOver enabled and a website you have permission to test. Use a paired Mac or, if your account has GitHub Actions access in AccessLint, run a temporary Mac in a repository you control. You can run Claude on another device.

## Local setup

For local testing on an Apple silicon Mac running macOS 26 or later, use the separate [local plugin](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab#local-setup) which supplies Tart and builds the local template automatically. You can start without a VM or AccessLint account.

## Connect to AccessLint

In [Your plugins](https://claude.ai/customize/plugins/yours), open **Screen Reader Lab → Connectors** and sign in to AccessLint. In Claude Code, [install the plugin](https://github.com/AccessLint/screen-reader-lab#test-with-an-assistant), then select `plugin:screen-reader-lab:accesslint` in `/mcp`.

## Set up a test

Ask “Set up Screen Reader Lab” or run `/screen-reader-lab:setup`. Choose a Mac, then [approve your test page](https://app.accesslint.com/settings/voiceover_workers) in the same workspace.

### Paired Mac

Follow the [Mac pairing guide](https://www.accesslint.com/help/test-with-voiceover/#pair-your-mac). Enter the code only in AccessLint. Keep your Mac awake and the virtual Mac signed in.

### Temporary Mac on GitHub Actions

Run `accesslint lab init --dry-run` to preview the shared workflow for both readers, then `accesslint lab init` to create it locally. Keep a draft containing `REVIEWED_SHA` local. Rerun the command after release to complete it. Review and merge a pinned workflow into the default branch as described in the [GitHub Actions guide](https://www.accesslint.com/help/test-with-voiceover/#github-actions). Install [GitHub CLI](https://cli.github.com/) and sign in with `gh auth login`. In a separate terminal, run `accesslint lab connect --repo OWNER/REPO HTTPS_PAGE` in the foreground. Keep it open until the session ends or press Ctrl+C to stop. Back in chat, replace `OWNER/REPO` with your repository name.

> Check Screen Reader Lab setup for OWNER/REPO.

The same `.github/workflows/accesslint-lab.yml` runs NVDA on Windows with Chrome. See the [NVDA setup guide](../../packages/voiceover-session/windows/README.md) for the foreground command.

Initialization only creates a local file. If you want a pull request, ask your assistant to show the one-file diff and open a draft PR. Publishing requires your approval. Merge it yourself and repeat the check.

Confirm the repository and public HTTPS page before each launch. Tests use the repository owner’s Actions minutes and may incur charges. Use a paired Mac for typing.

## Try these prompts

**Check an announcement on a temporary Mac**

> Use Screen Reader Lab to open https://www.accesslint.com/help/test-with-voiceover/ in Safari on a temporary Mac. Read the current item, move forward once and tell me what VoiceOver announced. Close the session and verify cleanup.

**Navigate by heading**

> On https://www.accesslint.com/help/test-with-voiceover/ use the VoiceOver rotor to find the second heading. Jump to it, read back where you landed and close the session.

**Verify a control’s state**

> On https://www.accesslint.com/help/test-with-voiceover/ find Toolkit in the main navigation. If it’s collapsed, expand it once. Report its state before and after. Leave the links alone and close the session.

In Claude Code, `/screen-reader-lab:voiceover` followed by the URL runs a short read, move and read check. A short test covers only the items visited.

## Data and control

- **Website approval.** Claude sends the URL to AccessLint for approval checks even if you never start a session. You can edit or clear your workspace’s website list in [Mac settings](https://app.accesslint.com/settings/voiceover_workers).
- **Workflow setup.** When you request a workflow PR, the setup skill contacts GitHub directly through your local GitHub CLI to check your account and repository and, with approval, submit the change. It also requests the runner revision from [AccessLint’s public endpoint](https://app.accesslint.com/api/v1/screen-reader-lab) without GitHub credentials.
- **Temporary Mac.** Your CLI sends only the reader and request ID as workflow inputs using your local GitHub sign-in. After verifying the GitHub job’s identity, AccessLint gives the Mac the approved URL and exchanges commands and results with it. AccessLint encrypts the URL, commands and results and schedules the session record for deletion one hour after launch.
- **GitHub visibility.** Anyone with read access to the repository can see job details and logs. Your repository and organization settings govern their retention. The standard workflow runs without checking out your project or using repository secrets. It suppresses test output in the job log, makes no recording and uploads no test artifacts.
- **Live preview.** When you choose **Watch live** on a paired or temporary Mac, AccessLint relays images of the Safari test window and VoiceOver overlays to your chat. **Stop preview** ends sharing.
- **Paired Mac.** AccessLint sends commands through Cloudflare Tunnel. AccessLint retains pairing records and typically removes routing records after 24–48 hours.
- **Website traffic.** Safari contacts the website directly and can load redirects and other resources before AccessLint checks the landing page. Activating a control can submit a form. On a paired Mac, the site may receive sample text as you type.
- **Chat history.** Claude receives available Mac and repository names, session status, page addresses, cursor text and announcements. These can include personal information. Use synthetic data and keep private information, credentials and pairing codes out of chat, URLs and forms. Closing a session leaves the account connection and chat history in place.

## Troubleshooting

If a paired Mac is missing, verify the workspace in [Mac settings](https://app.accesslint.com/settings/voiceover_workers) and reconnect Claude. If a page is blocked, compare the exact URL and any redirect with your approved websites. If cleanup is unverified, stop and check the same session before starting another.

See the [testing guide](https://www.accesslint.com/help/test-with-voiceover/) or [contact support](mailto:support@accesslint.com). To disconnect Claude, [revoke its access](https://app.accesslint.com/settings/connections).

[Privacy policy](https://www.accesslint.com/privacy/#screen-reader-lab) · [Subprocessors](https://www.accesslint.com/subprocessors/#screen-reader-lab) · [Terms of service](https://www.accesslint.com/terms/)
