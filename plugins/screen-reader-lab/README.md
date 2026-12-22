# Screen Reader Lab

Check what VoiceOver announces as you move through a website in Safari. Ask Claude to list headings in reading order, check a form label or verify that a disclosure button announces its new state. The report separates the text under the VoiceOver cursor from the speech captured after a move.

You need an AccessLint account with VoiceOver enabled and a website you have permission to test. Use a paired Mac or, if your account has GitHub Actions access in AccessLint, run a temporary Mac in a repository you control. You can run Claude on another device.

## Connect to AccessLint

In Claude or Cowork, open **Screen Reader Lab** in [Your plugins](https://claude.ai/customize/plugins/yours). Under **Connectors**, connect AccessLint and sign in to the workspace you use for testing. If you have a plugin ZIP, choose **Add → Upload plugin** first.

For Claude Code, follow the [installation instructions in the project README](https://github.com/AccessLint/screen-reader-lab#test-with-an-assistant). Start a new session, open `/mcp` and select `plugin:screen-reader-lab:accesslint` to sign in through OAuth. The plugin connects to `https://mcp.accesslint.com/mcp` and runs no local installer.

## Set up a test

Ask “Which Macs and GitHub repositories can I use?” or run `/screen-reader-lab:setup` in Claude Code. This check leaves sessions and repositories untouched. Choose **Use my Mac** or, if available, **Use a temporary Mac with GitHub Actions**. A paired Mac needs no GitHub access.

Before testing, save the exact page address in [Approved websites](https://app.accesslint.com/settings/voiceover_workers) for your workspace. For the examples below, approve `https://www.accesslint.com/help/test-with-voiceover/`, including the trailing slash.

### Paired Mac

Follow [AccessLint’s Mac pairing guide](https://www.accesslint.com/help/test-with-voiceover/#pair-your-mac) on your Mac. You’ll need Apple silicon, macOS 26 or later and about 27 GB for the initial download. Enter the pairing code only in AccessLint. Once paired, keep the Mac awake and the virtual Mac signed in.

### Temporary Mac on GitHub Actions

Replace `OWNER/REPO` with the repository you want to use. Start with this check, including when you return from GitHub.

> Check Screen Reader Lab setup for OWNER/REPO.

- **Repository available.** Skip setup. Each launch uses the repository owner’s GitHub Actions minutes. Confirm the listed repository, exact HTTPS destination and possible charges before each launch.
- **Connection unclear or lost.** Check the AccessLint workspace and the GitHub account or organization that owns the repository. If a previously connected repository disappears, stop and ask the owner to check access.
- **First connection.** Follow [AccessLint’s GitHub Actions guide](https://www.accesslint.com/help/test-with-voiceover/#github-actions). The Screen Reader Lab GitHub App needs Metadata read and Actions read/write across all workflows in the selected repository. In a linked organization workspace, members with temporary Mac access can see configured repository names and start tests even without individual GitHub access. If you requested owner approval, wait for approval and check again.
- **Connected, workflow pending.** If you just merged the workflow, give GitHub time to register it and repeat the check. Otherwise ask “Preview the Screen Reader Lab workflow for OWNER/REPO.”

For a preview, Claude uses your local [GitHub CLI](https://cli.github.com/) account to check for existing work. It links any existing workflow, setup branch or pull request for review. Otherwise it shows one workflow file pinned to a verified release. If Claude cannot use your terminal, it gives you the commands to run locally. Setup stops if a verified release is unavailable.

After you approve the change, Claude creates a branch and opens a draft pull request without changing your checkout. Review and merge it, then repeat the check. Setup never launches a test.

AccessLint upgrades HTTP to HTTPS before checking approval. The requested page and any redirect destination must use approved public HTTPS URLs with simple paths and no credentials, explicit ports, query strings or fragments.

On a temporary Mac you can move the VoiceOver cursor, use the rotor, activate controls and navigate to other approved pages when available. Use a paired Mac for text entry. Temporary sessions last up to nine minutes from launch, including startup, and expire after five idle minutes once ready.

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
- **Temporary Mac.** AccessLint sends only a request ID as workflow input. After verifying the GitHub job’s identity, AccessLint gives the Mac the approved URL and exchanges commands and results with it. AccessLint encrypts the URL, commands and results and schedules the session record for deletion one hour after launch.
- **GitHub visibility.** Anyone with read access to the repository can see job details and logs. Your repository and organization settings govern their retention. The standard workflow runs without checking out your project or using repository secrets. It suppresses test output in the job log, makes no recording and uploads no test artifacts.
- **Live preview.** When you choose **Watch live** on a paired or temporary Mac, AccessLint relays images of the Safari test window and VoiceOver overlays to your chat. **Stop preview** ends sharing.
- **Paired Mac.** AccessLint sends commands through Cloudflare Tunnel. AccessLint retains pairing records and typically removes routing records after 24–48 hours.
- **Website traffic.** Safari contacts the website directly and can load redirects and other resources before AccessLint checks the landing page. Activating a control can submit a form. On a paired Mac, the site may receive sample text as you type.
- **Chat history.** Claude receives available Mac and repository names, session status, page addresses, cursor text and announcements. These can include personal information. Use synthetic data and keep private information, credentials and pairing codes out of chat, URLs and forms. Closing a session leaves the account connection and chat history in place.

## Troubleshooting

If a paired Mac is missing, verify the workspace in [Mac settings](https://app.accesslint.com/settings/voiceover_workers) and reconnect Claude. If a page is blocked, compare the exact URL and any redirect with your approved websites. If cleanup is unverified, stop and check the same session before starting another.

See the [testing guide](https://www.accesslint.com/help/test-with-voiceover/) or [contact support](mailto:support@accesslint.com). To disconnect Claude, [revoke its access](https://app.accesslint.com/settings/connections).

[Privacy policy](https://www.accesslint.com/privacy/#screen-reader-lab) · [Subprocessors](https://www.accesslint.com/subprocessors/#screen-reader-lab) · [Terms of service](https://www.accesslint.com/terms/)
