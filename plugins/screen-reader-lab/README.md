# Screen Reader Lab

Check what VoiceOver announces as you move through a website in Safari. Ask Claude to list headings in reading order, check a form label or verify that a disclosure button announces its new state. The report separates the text under the VoiceOver cursor from the speech captured after a move.

You need an AccessLint account with VoiceOver enabled and a website you have permission to test. Use a paired Mac or run a temporary Mac through GitHub Actions in a repository you control. You can run Claude on another device.

## Connect to AccessLint

In Claude or Cowork, open **Screen Reader Lab** in [Your plugins](https://claude.ai/customize/plugins/yours). Under **Connectors**, connect AccessLint and sign in to the workspace you use for testing. If you have a plugin ZIP, choose **Add → Upload plugin** first.

In Claude Code, run these commands in your terminal to install from the repository.

```sh
claude plugin marketplace add AccessLint/screen-reader-lab
claude plugin install screen-reader-lab@accesslint-lab
```

From a checkout, use `claude plugin marketplace add ./` at the repository root for the first command. Start a new Claude Code session, open `/mcp` and select `plugin:screen-reader-lab:accesslint` to sign in through OAuth. The plugin connects to `https://mcp.accesslint.com/mcp` and runs no local installer.

## Set up a test

1. Ask “Which of my paired VoiceOver Macs are online?” or run `/screen-reader-lab:setup` in Claude Code. This check leaves sessions untouched.
2. In [Approved websites](https://app.accesslint.com/settings/voiceover_workers), save the exact page address, including the trailing slash. For the examples below, approve `https://www.accesslint.com/help/test-with-voiceover/`.
3. Choose where to run Safari and VoiceOver.

**Paired Mac.** Open [Screen Reader Lab for Mac](https://github.com/AccessLint/screen-reader-lab-mac/releases/latest) and follow the setup guide inside the virtual Mac. Choose **Connect to AccessLint** and enter the pairing code only in AccessLint. You’ll need Apple silicon, macOS 26 or later and an initial download of about 27 GB. Keep the Mac awake and the virtual Mac signed in.

**GitHub Actions.** Ask “Set up GitHub Actions for OWNER/REPO and open a draft workflow PR.” Install [Screen Reader Lab](https://github.com/apps/screen-reader-lab/installations/new) on that repository. The setup skill uses Python 3 and your local GitHub CLI account to preview a one-file change and open the PR after approval. It leaves your checkout untouched. In a chat without terminal access, save [workflow_pr.py](skills/setup/scripts/workflow_pr.py) and run `python3 -I workflow_pr.py OWNER/REPO` locally. Review the proposed workflow and rerun with `--create REVIEW_ID`. Setup stops if a verified runner release is unavailable. Review and merge the PR, then ask Claude to check the connection again.

Before each launch, confirm the repository and the approved public HTTPS page. The workflow uses the repository owner’s GitHub Actions minutes and may incur charges. Temporary Macs support navigation and activation. Use a paired Mac for text entry.

## Try these prompts

**Check an announcement**

> Use Screen Reader Lab to open https://www.accesslint.com/help/test-with-voiceover/ in Safari. Read the current item, move forward once and tell me what VoiceOver announced. Close the session and verify cleanup.

**Navigate by heading**

> On https://www.accesslint.com/help/test-with-voiceover/ use the VoiceOver rotor to find the second heading. Jump to it, read back where you landed and close the session.

**Verify a control’s state**

> On https://www.accesslint.com/help/test-with-voiceover/ find Toolkit in the main navigation. If it’s collapsed, expand it once. Report its state before and after. Leave the links alone and close the session.

In Claude Code, `/screen-reader-lab:voiceover` followed by the URL runs a short read, move and read check. A short test covers only the items visited.

## Data and control

- When you check a specific URL, Claude sends it to AccessLint to check approval, even if you never start a session. You can edit or clear your workspace’s website list in [Mac settings](https://app.accesslint.com/settings/voiceover_workers).
- AccessLint sends commands through Cloudflare Tunnel to a paired virtual Mac or exchanges them with the GitHub-hosted Mac running your repository’s workflow. Claude receives session status, page addresses, cursor text and announcements. People with access to your workflow runs can view job details and logs. Your GitHub repository and organization settings govern their retention.
- Safari contacts the website directly. A control can navigate or submit a form. On a paired Mac, you can also request sample text entry. The site may receive that text as you type. Use synthetic data and keep private information, credentials and pairing codes out of chat, URLs and forms.
- In supported clients, **Watch live** sends images of the test window and VoiceOver overlays to the preview. **Stop preview** ends screen sharing. Ask Claude to close the session to stop testing.
- AccessLint retains pairing records and typically removes paired Mac routing records after 24–48 hours. For temporary Macs, AccessLint encrypts the test URL and command exchanges and schedules session record deletion one hour after launch. Encrypted preview frames for temporary Macs expire from the cache after six seconds. Closing a session leaves the account connection and chat history in place.

## Troubleshooting

If a paired Mac is missing, verify the workspace in [Mac settings](https://app.accesslint.com/settings/voiceover_workers) and reconnect Claude. If a page is blocked, compare the exact URL and any redirect with your approved websites. If cleanup is unverified, stop and check the same session before starting another.

See the [testing guide](https://www.accesslint.com/help/test-with-voiceover/) or [contact support](mailto:support@accesslint.com). To disconnect Claude, [revoke its access](https://app.accesslint.com/settings/connections). To run a VM directly on your Mac, install the [local plugin](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab) with the ID `screen-reader-lab-local@accesslint`.

[Privacy policy](https://www.accesslint.com/privacy/#screen-reader-lab) · [Subprocessors](https://www.accesslint.com/subprocessors/#screen-reader-lab) · [Terms of service](https://www.accesslint.com/terms/)
