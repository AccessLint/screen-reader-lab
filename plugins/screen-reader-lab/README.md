# Screen Reader Lab

Check what VoiceOver announces as you move through a website in Safari. Ask Claude to list headings in reading order, check a form label or verify that a disclosure button announces its new state. The report separates the text under the VoiceOver cursor from the speech captured after a move.

You need an AccessLint account with VoiceOver enabled and a website you have permission to test. Use a paired Mac or, if your account has GitHub Actions access in AccessLint, run a temporary Mac in a repository you control. You can run Claude on another device.

## Connect to AccessLint

In Claude or Cowork, open **Screen Reader Lab** in [Your plugins](https://claude.ai/customize/plugins/yours). Under **Connectors**, connect AccessLint and sign in to the workspace you use for testing. If you have a plugin ZIP, choose **Add → Upload plugin** first.

In Claude Code, run these commands in your terminal to install from the repository.

```sh
claude plugin marketplace add AccessLint/screen-reader-lab
claude plugin install screen-reader-lab@accesslint-lab
```

From a checkout, use `claude plugin marketplace add ./` at the repository root for the first command. Start a new Claude Code session, open `/mcp` and select `plugin:screen-reader-lab:accesslint` to sign in through OAuth. The plugin connects to `https://mcp.accesslint.com/mcp` and runs no local installer.

## Set up a test

1. Ask “Which Macs and GitHub repositories can I use?” or run `/screen-reader-lab:setup` in Claude Code. This check leaves sessions and repositories untouched.
2. In [Approved websites](https://app.accesslint.com/settings/voiceover_workers), save the exact page address, including the trailing slash. For the examples below, approve `https://www.accesslint.com/help/test-with-voiceover/`.
3. Choose where to run Safari and VoiceOver.

### Paired Mac

Open [Screen Reader Lab for Mac](https://github.com/AccessLint/screen-reader-lab-mac/releases/latest) and follow the setup guide inside the virtual Mac. Choose **Connect to AccessLint** and enter the pairing code only in AccessLint. You’ll need Apple silicon, macOS 26 or later and an initial download of about 27 GB. Keep the Mac awake and the virtual Mac signed in.

### Temporary Mac on GitHub Actions

If Claude lists your repository, go to step 3. Otherwise, install the [Screen Reader Lab GitHub App](https://github.com/apps/screen-reader-lab/installations/new) using **Only select repositories**. Ask “Set up GitHub Actions for OWNER/REPO. Show me the workflow before opening a draft pull request.”

The app requests Actions read/write and Metadata read. In a linked organization workspace, members with temporary Mac access can see configured repository names and start tests even in private repositories they cannot access directly on GitHub.

1. Claude checks the repository through your local [GitHub CLI](https://cli.github.com/) account and shows you a single workflow file pinned to a verified runner release. If Claude cannot use your terminal, it gives you the commands to run locally. Setup stops if a verified release is unavailable.
2. Review the change. Once you approve, Claude creates a branch and opens a draft pull request without changing your checkout. After you merge it, ask Claude to check the connection again.
3. Before **each launch**, confirm the listed repository and exact HTTPS destination. Each session uses the repository owner’s GitHub Actions minutes and may incur charges.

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

See the [testing guide](https://www.accesslint.com/help/test-with-voiceover/) or [contact support](mailto:support@accesslint.com). To disconnect Claude, [revoke its access](https://app.accesslint.com/settings/connections). To run a VM directly on your Mac, install the [local plugin](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab) with the ID `screen-reader-lab-local@accesslint`.

[Privacy policy](https://www.accesslint.com/privacy/#screen-reader-lab) · [Subprocessors](https://www.accesslint.com/subprocessors/#screen-reader-lab) · [Terms of service](https://www.accesslint.com/terms/)
