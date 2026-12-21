# Screen Reader Lab Runtime

Test Safari with VoiceOver locally or [through AccessLint](#use-the-hosted-mcp).

Each runtime ZIP includes one `./scripts/screen-reader-lab` CLI. The plugin uses `local` to manage the VM and serve MCP over stdio. The Mac app uses `hosted` to manage a dedicated VM and connect it to AccessLint. Run `./scripts/screen-reader-lab --help` to see the commands in your installation.

## Local VoiceOver testing

[Screen Reader Lab](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab) runs Safari and VoiceOver in a dedicated virtual machine on an Apple silicon Mac running macOS 26 or later. New VMs use macOS Tahoe 26. Setup reuses existing VMs. The local runtime includes Tart, Bun, the MCP server and the `voiceover-worker` guest executable.

### Install the plugin

Install from the AccessLint marketplace on the host Mac. If you already added the marketplace, refresh it before installing.

**Codex**

```sh
codex plugin marketplace add AccessLint/skills
codex plugin add screen-reader-lab@accesslint
```

**Claude Code**

```sh
claude plugin marketplace add AccessLint/skills
claude plugin install screen-reader-lab-local@accesslint
```

Both plugins download the same 64 MB runtime on first launch and verify its SHA-256 before extracting it. For a standalone installation, follow the instructions included in your [desktop ZIP](https://github.com/AccessLint/skills/releases).

Choose setup after installation or ask in a new local chat.

> Set up Screen Reader Lab on this Mac and verify VoiceOver in Safari.

For manual setup, run the following commands from the plugin directory in Terminal. Use `./scripts/screen-reader-lab local --help` for the command list or `./scripts/screen-reader-lab local setup --help` for an example. Help and `--version` work offline. Creating a VM downloads about 27 GB and expands to a 50 GB virtual disk. [Grant permissions inside the VM](#grant-permissions-in-the-vm) when prompted.

```sh
./scripts/screen-reader-lab local setup
./scripts/screen-reader-lab local doctor
```

Setup starts `accesslint-voiceover-local`, installs the matching worker, enables Safari WebDriver and checks the VoiceOver cursor. It includes Screen Recording access for live preview by default. Setup does not capture any frames.

To skip Screen Recording, run `./scripts/screen-reader-lab local setup --no-preview`. The same option works with `local reset`. It skips the permission request and check for that run and leaves any existing approval in place.

On a fresh VM, setup turns off automatic webpage reading and tries to enable VoiceOver scripting, Automation, Accessibility and live preview for the signed observer. Setup checks the result even when stdin is closed. If it reports missing access, repeat the same command in Terminal to finish those steps.

MCP clients run `./scripts/screen-reader-lab local mcp` over stdio. Discovery lists the available tools without starting the VM.

### Grant permissions in the VM

Follow only the steps setup requests **inside the VM**. Existing VMs keep their settings, so you may see a prompt when adding preview later. The default guest username and password are both `admin`. In Terminal, setup advances automatically after each approval. If access is still missing after a few seconds, setup tries to open the relevant settings in the guest.

1. Allow **Screen Reader Lab observer** to control VoiceOver. If you missed the prompt, check **System Settings → Privacy & Security → Automation**.
2. In **Privacy & Security → Accessibility**, turn on **Screen Reader Lab observer**. If prompted, allow **Device Control and Data Access**.
3. In **VoiceOver Utility → General**, enable **Allow VoiceOver to be controlled with AppleScript**.
4. Unless you used `--no-preview`, allow the observer under **Privacy & Security → Screen & System Audio Recording**.

If setup times out, rerun the same command to resume. Run `./scripts/screen-reader-lab local doctor` to diagnose an existing VM without requesting permissions.

## Run a VoiceOver session

Start a new chat. Use any HTTP or HTTPS URL the VM can reach.

> Open https://example.com/ with VoiceOver. Read the current item, move forward once, and tell me what VoiceOver says at each step. Close the session and confirm cleanup.

If the opened session lists `navigate` in `capabilities`, you can change pages in the same Safari tab. Call `voiceover_session_command` with the same `sessionId`, a fresh `commandId` and `command` set to `{"kind":"navigate","url":"https://example.com/contact"}`. A completed command returns the final URL and the current VoiceOver cursor text.

Local sessions can visit pages on the starting site, including sibling subdomains. Paired Macs follow the approved domain rules. Sessions pinned to one URL stay on that page. After cleanup, you can start a new session or run `./scripts/screen-reader-lab local stop`.

### Test a development server on your Mac

For an app running on port `3000`, run this in a separate terminal on your Mac.

```sh
./scripts/screen-reader-lab local forward 3000
```

Leave it open and ask your agent to test `http://127.0.0.1:3000/`. Press Ctrl-C to stop forwarding.

## Use the hosted MCP

For manual setup, use `screen-reader-lab-hosted-runtime-darwin-arm64.zip` from the [Screen Reader Lab Runtime workflow](https://github.com/AccessLint/screen-reader-lab/actions/workflows/screen-reader-lab-runtime.yml). Verify the archive against its SHA-256 file and extract it to a permanent folder. In that folder on your Mac, run these commands one at a time.

```sh
./scripts/screen-reader-lab hosted setup
./scripts/screen-reader-lab hosted connect
```

Hosted setup includes Screen Recording for live preview. Approve any remaining requests inside `accesslint-voiceover-hosted`. Run `connect` in Terminal and keep the pairing code private. Enter it in AccessLint under **Settings → Connect a Mac** and approve your test websites. Add `https://mcp.accesslint.com/mcp` to the client. See `./scripts/screen-reader-lab hosted --help` and the [hosted setup guide](deploy/desktop/hosted-readme.md) for service controls and diagnostics.

## Build from the workspace

Run `bun run build:runtime` from the repository root, then use `packages/screen-reader-lab-runtime/lib/cli.js --help` for the development worker. Run `bun run format` separately to format sources.

On an Apple silicon Mac, `bun run package:desktop` builds the local ZIP and writes its SHA-256 alongside it in `tmp/desktop`. Add `--hosted` for the hosted ZIP. Use `--observer PATH` to supply a signed observer app and an optional final directory to choose where to write the ZIP.

`bun run release:desktop` produces release artifacts in `tmp/desktop-release`. It signs and notarizes the observer or validates the notarization of a supplied app. Use `--help` to inspect either task without starting a build.

### Initial guest configuration

Both ZIPs bundle the [setup script](deploy/setup-voiceover.sh) used by the [GitHub Action](../../action.yml). The host sends it through Tart once, immediately after installing the worker in a newly cloned VM. The action runs it on the disposable runner with the project's installed observer. Both paths share the [VoiceOver startup checks](deploy/start-voiceover.sh). Tart needs no GitHub workflow or token.

The script sets Safari GPU rendering and VoiceOver reading preferences before launch. The default preview profile includes Screen Recording. The GitHub Action with `preview: false` and local setup with `--no-preview` use the standard profile to skip Screen Recording. The hosted ZIP advertises `provisionsGuestPermissions` so the Mac app can explain these changes before downloading.

This image customization uses private macOS preferences and privacy databases. It requires the guest’s System Integrity Protection to be disabled already and checks the observer’s Developer ID, team and bundle identifier. It never disables protection or replaces an existing privacy decision. Development builds with an ad hoc signature use the guide. A successful script exit alone does not establish readiness. The worker must read the VoiceOver cursor and check Screen Recording when preview is requested.

### Mac app permission guide

The hosted runtime advertises `supportsPermissionSettings` in `release.json`. Over JSONL, `authorize NAME` requests one permission and `verify` checks again without prompting. The guide can send `settings NAME` to open the corresponding pane or VoiceOver Utility inside the guest. During a worker update, `sync` accepts `--request NAME` or `--settings NAME`. A shortcut opens only if the named permission is still the next one needed.

The observer calls `CGPreflightScreenCaptureAccess()` during passive checks. On an explicit Screen Recording request, it calls `CGRequestScreenCaptureAccess()` and stays open for three seconds if access is still pending. This gives macOS time to list the short-lived observer in System Settings. To test this fallback, create a local VM with `local setup --no-preview` and rerun `local setup` in Terminal.

## Publish a hosted runtime for the Mac app

Run [Publish hosted Screen Reader Lab runtime](https://github.com/AccessLint/screen-reader-lab/actions/workflows/publish-hosted-runtime.yml) on `main` and approve the observer signing job. A successful run publishes the hosted ZIP and checksum under `screen-reader-lab-runtime-<commit>`. The release leaves GitHub’s latest release selection unchanged.

Copy the JSON from the job summary into `runtime.lock.json` at the root of [the Mac app repository](https://github.com/AccessLint/screen-reader-lab-mac). Review that change before tagging an app release. The regular runtime workflow still produces CI artifacts only.

## Dependency updates

[Renovate](../../.github/renovate.json) checks weekly. Routine workspace and Actions updates can merge after VoiceOver CI passes and GitHub verifies the bot commits. Major upgrades and bundled tools require review.

Review the version and archive checksum together in [runtime-dependencies.json](deploy/runtime-dependencies.json). Bun must match the root `packageManager` version. The packager verifies upstream archives before extraction and checks the signing identities of Bun and cloudflared. Review any change to their license files before updating a license checksum.

Update the macOS image digest and its three size fields together after testing the new image. Check download progress when upgrading Tart.
