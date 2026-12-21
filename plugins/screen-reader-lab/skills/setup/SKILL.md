---
name: setup
description: Connect Screen Reader Lab to Claude, pair a Mac, check hosted VoiceOver availability or troubleshoot website approval. Leaves sessions untouched.
metadata:
  internal: true
---

Use the hosted AccessLint connection at `https://mcp.accesslint.com/mcp`. Keep sign-in, pairing codes, permissions and website approvals under the user's control. Never ask for credentials in chat or switch to the local VM plugin.

## Check the connection

Call `voiceover_workers_list` with `{}` or with `url` if the user supplied a specific test page. Keep secrets out of URLs. Report the returned Mac names, statuses, preferred Mac and any approval or cloud eligibility for that URL. For availability alone, stop here. Never open a session or run a sample during setup.

- If tools are missing, have the user connect through OAuth under **Connectors** on the plugin page. In Claude Code, use `/mcp` and select `plugin:screen-reader-lab:accesslint`. Match the AccessLint account and workspace in [Mac settings](https://app.accesslint.com/settings/voiceover_workers), then reconnect. API keys cannot run VoiceOver.
- If only `voiceover_setup` is available, call it with `{}` for pairing help. For unknown inventory, check the connection before suggesting a new pairing. A legacy connection may already have a Mac.
- If a paired Mac is offline, check that the host is awake and the guest is signed in. For **Waiting for DNS**, wait a few minutes and choose **Check Again**. For a busy Mac, let the current session finish.

## Check GitHub Actions setup when requested

The temporary Mac runs in a GitHub Actions workflow in the customer’s repository. Identify the configured repository from the connection or setup information. If you cannot verify it, direct the user to their repository administrator or [AccessLint support](https://www.accesslint.com/help/). Never add a workflow, change repository permissions or start a job as a setup check. Explain that each launch uses the repository owner’s Actions minutes and may incur charges. Leave launch approval to the [VoiceOver workflow](../voiceover/SKILL.md).

## Pair a Mac when requested

1. Before pairing, save the narrowest matching rule in **Approved websites** for the selected workspace. A full URL covers just that page, including the trailing slash. A hostname covers HTTPS on port 443 for that host alone. Paired and temporary Macs share these rules. Never broaden them to bypass a block.
2. On an Apple silicon Mac running macOS 26 or later, have the user download the app ZIP from [Screen Reader Lab for Mac](https://github.com/AccessLint/screen-reader-lab-mac/releases/latest). Open the app and choose **Download** (about 27 GB the first time). Complete the Automation, Accessibility, VoiceOver AppleScript and Screen Recording prompts inside the virtual Mac.
3. Choose **Connect to AccessLint**, copy the code and choose **Open AccessLint**. Enter the code only in AccessLint within ten minutes, select the workspace, name the Mac and approve the pairing.
4. Once connected, check `voiceover_workers_list` again. If the user also asked to test a page, continue with the [VoiceOver workflow](../voiceover/SKILL.md) on this connection.
