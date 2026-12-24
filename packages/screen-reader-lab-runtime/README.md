# Screen Reader Lab Runtime

Test Safari with VoiceOver using the [local plugin](#local-setup) or the [hosted MCP](#use-the-hosted-mcp). The local plugin runs the guest tools in an unpaired Tart VM. The hosted Mac app manages its own VM and connects it to AccessLint.

## Local setup

Start on an Apple silicon Mac running macOS 26 or later. [Install Tart](https://tart.run/quick-start/) and make sure your assistant can find `tart` on its `PATH`. You can start without a VM or an AccessLint account.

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

In a new local chat, ask “Set up the local Screen Reader Lab plugin on this Mac and check the VoiceOver cursor.” Follow [local setup](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab#local-setup) or run the steps below yourself.

### Prepare the VM

Check `tart list` on the host. If `lab-local` or `screen-reader-lab-local-template` exists, continue to the setup command. Otherwise choose the instructions for your installation.

- **Marketplace plugin** — [Build the local template](tart/README.md#build-the-local-template) with `--local` using the guest ZIP and checksum from the same [guest tools release](https://github.com/AccessLint/screen-reader-lab/releases?q=screen-reader-lab-guest), or [build the guest tools from source](#build-the-guest-tools).
- **Desktop ZIP** — The ZIP includes the guest tools and Tart recipe. The setup command builds the local template for you.

The first build downloads about 27 GB of macOS Tahoe and creates a 50 GB virtual disk. Follow the [permission prompts inside the VM](tart/README.md#build-the-local-template) for Automation, Accessibility and VoiceOver AppleScript control. On a blank guest desktop, open a Finder window so VoiceOver has an item to read.

From the installed plugin directory on the host, run these commands one at a time.

```sh
./scripts/screen-reader-lab local setup
./scripts/screen-reader-lab local doctor
```

Setup creates `lab-local` from the template if needed, starts the clone with clipboard sharing and audio passthrough disabled and runs `screen-reader-lab authorize` inside it. Complete any remaining approvals there. The doctor command checks the VoiceOver cursor without prompting.

Keep `lab-local` running, signed in and unpaired. Both clients run `./scripts/screen-reader-lab local mcp`, which connects with `tart exec -i lab-local /usr/local/bin/screen-reader-lab stdio`. For later sessions, run `./scripts/screen-reader-lab local start` first. If the tools are unavailable, reconnect the plugin once the guest is ready.

### Live preview

Only **Watch live** requests Screen Recording in the local VM. Follow the [guest instructions](tart/README.md#live-preview) if prompted. Denying or revoking access leaves text commands available. **Stop preview** ends sharing and leaves the session open.

`voiceover_session_view` returns the latest snapshot. Polling never captures a frame, renews the preview, navigates Safari or starts cleanup. The widget starts and renews capture separately through `voiceover_session_preview`.

## Run a VoiceOver session

Start a new chat. Use any HTTP or HTTPS URL the VM can reach.

> Open https://example.com/ with VoiceOver. Read the current item, move forward once, and tell me what VoiceOver says at each step. Close the session and confirm cleanup.

If the opened session lists `navigate` in `capabilities`, you can change pages in the same Safari tab. Call `voiceover_session_command` with the same `sessionId`, a fresh `commandId` and `command` set to `{"kind":"navigate","url":"https://example.com/contact"}`. A completed command returns the final URL and the current VoiceOver cursor text.

Local sessions can visit pages on the starting site, including sibling subdomains. Paired Macs follow the approved domain rules. Sessions pinned to one URL stay on that page. After cleanup, you can start a new session or run `./scripts/screen-reader-lab local stop`.

The local and hosted VM workers leave the page title intact. They use the native Safari window ID to check focus and capture previews. Let the worker open Safari and keep its window in front. The development CLI retains the title marker for shared desktops.

### Test a development server on your Mac

Enable Remote Login inside the guest. For an app running on port `3000`, run this from the installed plugin directory in a separate Terminal on your Mac.

```sh
./scripts/screen-reader-lab local forward 3000
```

Verify the guest’s SSH host key. Leave Terminal open and ask your agent to test `http://127.0.0.1:3000/`. After verified cleanup, press Ctrl-C to stop forwarding.

## Use the hosted MCP

Follow the [VoiceOver setup guide](https://www.accesslint.com/help/test-with-voiceover/) to approve websites and connect ChatGPT, Claude or Codex to `https://mcp.accesslint.com/mcp`. Pair your Mac for text entry. Eligible accounts can also run [tests on a temporary Mac](../../plugins/screen-reader-lab/README.md#temporary-mac-on-github-actions) through a selected GitHub repository. Each launch requires confirmation and uses the repository owner's GitHub Actions minutes.

For the hosted Mac app or standalone hosted CLI, see [Set up a Mac for hosted Screen Reader Lab](deploy/desktop/hosted-readme.md). The hosted runtime uses `./scripts/screen-reader-lab hosted setup` and `./scripts/screen-reader-lab hosted connect` on the host. To run the worker in the foreground in a VM you manage, [pair a separate Tart clone](tart/README.md#pair-a-clone-with-accesslint).

## Build the guest tools

Use an Apple silicon Mac, Node.js 24, the macOS 26 SDK and the Bun version in [package.json](../../package.json). Run these commands from the repository root.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run package:guest
node packages/screen-reader-lab-runtime/scripts/check-guest.ts tmp/guest/screen-reader-lab-guest-darwin-arm64.zip
```

The build creates a ZIP and SHA-256 checksum in `tmp/guest/` for the [Tart recipe](tart/README.md#build-the-template). It compiles a development observer by default. Use `--observer PATH` to supply a signed observer app. To assemble the local desktop plugin with the guest archive, follow the [desktop build instructions](https://github.com/AccessLint/skills/blob/main/desktop/screen-reader-lab/BUILD.md).

Run [Publish Tart guest tools](../../.github/workflows/publish-tart-guest.yml) on `main` and approve observer signing to publish the guest ZIP and checksum under `screen-reader-lab-guest-<commit>`.

## Build from the workspace

Run `bun run build:runtime` from the repository root, then use `packages/screen-reader-lab-runtime/lib/cli.js --help` for the development worker. Run `bun run format` separately to format sources.

For the hosted Mac app, `bun run package:desktop --hosted` builds the hosted ZIP and writes its SHA-256 alongside it in `tmp/desktop`. Use `--observer PATH` to supply a signed observer app and an optional final directory to choose where to write the ZIP.

`bun run release:desktop --hosted` produces release artifacts in `tmp/desktop-release`. It signs and notarizes the observer or validates the notarization of a supplied app. Use `--help` to inspect either task without starting a build.

### Initial guest configuration

The [local Tart build](tart/README.md#build-the-local-template) configures Safari rendering and VoiceOver reading preferences. It uses interactive prompts in the guest and verifies a cursor read without checking Screen Recording.

The hosted ZIP, the template for pairing with AccessLint and the [GitHub Action](../../action.yml) use [automatic permission setup](deploy/setup-voiceover.sh). It checks the observer’s Developer ID, team and bundle identifier before updating private macOS preferences and privacy databases. It requires System Integrity Protection to be disabled already on the disposable image and leaves existing permission decisions and host settings unchanged. The GitHub Action accepts `preview: false` to skip Screen Recording. The hosted ZIP advertises `provisionsGuestPermissions` so the Mac app can explain these changes before downloading.

### Mac app permission guide

The hosted runtime advertises `supportsPermissionSettings` in `release.json`. Over JSONL, `authorize NAME` requests one permission and `verify` checks again without prompting. The guide can send `settings NAME` to open the corresponding pane or VoiceOver Utility inside the guest. During a worker update, `sync` accepts `--request NAME` or `--settings NAME`. A shortcut opens only if the named permission is still the next one needed.

The observer calls `CGPreflightScreenCaptureAccess()` during passive checks. On an explicit Screen Recording request, it calls `CGRequestScreenCaptureAccess()` and stays open for three seconds if access is still pending. This gives macOS time to list the short-lived observer in System Settings.

## Publish a hosted runtime for the Mac app

Run [Publish hosted Screen Reader Lab runtime](https://github.com/AccessLint/screen-reader-lab/actions/workflows/publish-hosted-runtime.yml) on `main` and approve the observer signing job. A successful run publishes the hosted ZIP and checksum under `screen-reader-lab-runtime-<commit>`. The release leaves GitHub’s latest release selection unchanged.

Copy the JSON from the job summary into `runtime.lock.json` at the root of [the Mac app repository](https://github.com/AccessLint/screen-reader-lab-mac). Review that change before tagging an app release. The regular runtime workflow still produces CI artifacts only.

## Dependency updates

[Renovate](../../.github/renovate.json) checks weekly. Routine workspace and Actions updates can merge after VoiceOver CI passes and GitHub verifies the bot commits. Major upgrades and bundled tools require review.

Review the version and archive checksum together in [runtime-dependencies.json](deploy/runtime-dependencies.json). Bun must match the root `packageManager` version. The packager verifies upstream archives before extraction and checks the signing identities of Bun and cloudflared. Review any change to their license files before updating a license checksum.

Update the macOS image digest and its three size fields together after testing the new image. Check download progress when upgrading Tart.
