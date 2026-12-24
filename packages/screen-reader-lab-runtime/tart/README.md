# Build a Tart template for VoiceOver tests

For [local setup](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab#local-setup), you can start without a VM. The desktop ZIP includes the guest tools and this recipe. If you installed that ZIP, [run the plugin setup command](#use-the-local-plugin) to build the template automatically.

Use this recipe for the local plugin, standalone guest tools or a VM paired with AccessLint. Local and paired testing use separate templates.

| What you need | Clone | How your assistant connects |
| --- | --- | --- |
| [Local plugin](#use-the-local-plugin) or [standalone guest tools](#run-the-guest-tools-directly) | `lab-local` | Codex, Claude Code or another MCP client runs the guest tools through Tart. No AccessLint account required. |
| [Testing through AccessLint](#pair-a-clone-with-accesslint), including text entry or private sites the VM can reach | `lab` | A foreground worker in the guest connects to AccessLint through Cloudflare Tunnel. |

## Build the template

Use an Apple silicon Mac running macOS 26 or later. The first build downloads about 27 GB of macOS Tahoe and creates a 50 GB virtual disk. [Install Tart](https://tart.run/quick-start/) on the host Mac.

```sh
brew install openai/tools/tart
git clone https://github.com/AccessLint/screen-reader-lab.git
cd screen-reader-lab
```

Download `screen-reader-lab-guest-darwin-arm64.zip` and its `.zip.sha256` file from the same [guest tools release](https://github.com/AccessLint/screen-reader-lab/releases?q=screen-reader-lab-guest). Use the recipe at the release commit and put both files in `tmp/guest/`. You can also [build the guest tools from source](../README.md#build-the-guest-tools). Tart obtains macOS separately.

From the repository root on the host, use the command below for [local testing](#build-the-local-template) or [pairing](#pair-a-clone-with-accesslint). The [build script](build.sh) verifies the archive, clones the [pinned macOS image](../deploy/runtime-dependencies.json) and starts a temporary VM. Inside the VM it installs the tools, enables Safari WebDriver and turns off automatic webpage reading. Once the observer can read the VoiceOver cursor and the required permissions are verified, the script shuts down the VM and names the template.

**Keep the template clean.** Never pair it, sign in to personal accounts, or run tests in it. Clone it before use.

## Build the local template

For the marketplace plugin or standalone guest tools, build `screen-reader-lab-local-template` with `--local`. If `tart list` already shows this template or the unpaired `lab-local` clone, you can [run plugin setup](#use-the-local-plugin) directly.

```sh
bash packages/screen-reader-lab-runtime/tart/build.sh --local tmp/guest/screen-reader-lab-guest-darwin-arm64.zip
```

Follow the macOS prompts **inside the VM** during the build. The default guest username and password are both `admin`.

1. In **System Settings → Privacy & Security → Automation**, allow **Screen Reader Lab observer** to control VoiceOver.
2. Under **Accessibility**, turn on the observer. If prompted, allow **Device Control and Data Access**.
3. In **VoiceOver Utility → General**, enable **Allow VoiceOver to be controlled with AppleScript**.

If the guest desktop is blank, open a Finder window so VoiceOver has an item to read. Setup verifies the cursor without requesting Screen Recording.

### Use the local plugin

[Install the plugin](../README.md#install-the-plugin) in Codex or Claude Code. Run setup from the installed plugin directory on the host.

```sh
./scripts/screen-reader-lab local setup
```

Setup creates `lab-local` from the local template if needed, starts it with clipboard sharing and audio passthrough disabled, and runs the guest’s `authorize` command. Approve any missing access inside the VM. Keep the clone running, signed in and unpaired. Reconnect the plugin if the client opened before the VM was ready.

For later sessions, use `./scripts/screen-reader-lab local start` and check the guest with `./scripts/screen-reader-lab local doctor`. To reach a development server, enable Remote Login in the guest. Run `./scripts/screen-reader-lab local forward 3000` in a separate Terminal, substitute your port and verify the SSH host key. After verified session cleanup, press Ctrl-C to stop forwarding and run `./scripts/screen-reader-lab local stop`.

### Run the guest tools directly

If you manage the VM yourself, create the clone once on the host Mac. Use both flags every time you start it to disable clipboard sharing and audio passthrough.

```sh
tart clone screen-reader-lab-local-template lab-local
tart run --no-clipboard --no-audio lab-local
```

Leave the clone running and signed in. On a blank desktop, open a Finder window inside the VM so VoiceOver has an item to read. Otherwise, the cursor check can time out even when the permissions are correct. In another host Terminal, check the guest without prompting.

```sh
tart exec lab-local /usr/local/bin/screen-reader-lab verify
```

If a permission is missing, run `screen-reader-lab authorize` in Terminal inside the clone. Keep this clone unpaired. Configure your MCP client to run `tart exec -i lab-local /usr/local/bin/screen-reader-lab stdio` on the host with `tart` on its PATH.

> Open https://example.com/ with VoiceOver. Read the current item, move forward once and report what changed. Close the session and verify cleanup.

If the first read returns no cursor text after you restore permissions, wait for Safari to finish loading and read again. If VoiceOver reports a scroll area, move into it before moving forward.

For a site running on the host, enable Remote Login in the guest and forward the port from a separate Terminal on the host. Replace `3000` with your port and `admin` with your guest username. Verify the guest’s SSH host key and keep the connection open during testing.

```sh
guest_ip=$(tart ip lab-local) &&
  ssh -NT -o ExitOnForwardFailure=yes -R 127.0.0.1:3000:localhost:3000 "admin@$guest_ip"
```

Once cleanup is verified, press Ctrl-C to stop forwarding and run `tart stop lab-local` on the host.

### Live preview

**Live preview is optional.** Only **Watch live** requests Screen Recording. If you want preview, allow **Screen Reader Lab observer** under **Privacy & Security → Screen & System Audio Recording** in the VM. macOS may also ask you to confirm access without the private window picker on the first capture. Bring Safari back to the front and choose **Watch live** again. If a prompt ended the session, verify cleanup and open a new session first. You can keep testing without preview if you deny or revoke Screen Recording.

## Pair a clone with AccessLint

On the host Mac, build `screen-reader-lab-template` with the default command. This build sets up permissions automatically and checks Screen Recording for live preview without taking a screenshot. If prompted, approve the requested permissions inside the VM.

```sh
bash packages/screen-reader-lab-runtime/tart/build.sh tmp/guest/screen-reader-lab-guest-darwin-arm64.zip
```

Create a separate clone and start it.

```sh
tart clone screen-reader-lab-template lab
tart run --no-clipboard --no-audio lab
```

1. In [VoiceOver settings](https://app.accesslint.com/settings/voiceover_workers), select your workspace. Under **Approved websites**, save the URLs you want to test before requesting a code.
2. Open Terminal **inside the lab VM** and run `screen-reader-lab connect`. Enter the eight-character code only in AccessLint under **Connect a Mac**. Choose the same workspace, name the Mac and select **Approve**. Keep the code out of chat.
3. Leave the command running. In a second guest Terminal, run `screen-reader-lab doctor` to check VoiceOver and the tunnel. If DNS is still updating, wait a few minutes and run the check again.
4. [Connect your assistant](https://www.accesslint.com/help/test-with-voiceover/#connect-your-assistant) in the same workspace. Ask for the paired Mac by name. Use synthetic test data. Your chat can receive page addresses, cursor text, announcements, typed text and optional preview images.

> Use my paired Mac named Lab to open https://example.com/ in Safari. Read the current item, move forward once, then close the session and verify cleanup.

When cleanup is verified, press Ctrl-C in the guest Terminal running `connect`. Run `tart stop lab` on the host. To revoke access, choose **Disconnect** in VoiceOver settings. After revocation, run `screen-reader-lab connect --renew` in the clone to pair again.

## Reuse or rebuild

Start an existing local clone with `tart run --no-clipboard --no-audio lab-local`. For a paired clone, run `tart run --no-clipboard --no-audio lab` and rerun `screen-reader-lab connect` inside it. To start clean, stop and rename the old clone with `tart rename` before cloning the template again. Never copy a paired VM or its credentials.

To upgrade, rename the stopped template, build a new one with the updated guest tools and create fresh clones. Existing VMs keep their permissions. If a build fails, the temporary VM keeps its build name. Check it with `tart list` before retrying.
