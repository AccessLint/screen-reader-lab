# AccessLint VoiceOver

`@accesslint/voiceover` runs VoiceOver sessions in Safari or a foreground macOS app. Use `withVoiceOver()` to move the VoiceOver cursor and read its speech from TypeScript.

## Requirements

- Apple silicon Mac running macOS 26 or later, in a logged-in desktop session.
- Node.js 22 or later. The npm package includes the native observer and runs without developer tools.
- Start VoiceOver before opening a session. In VoiceOver Utility, enable **Allow VoiceOver to be controlled with AppleScript**. Grant **Screen Reader Lab observer** Accessibility access and permission to automate VoiceOver.
- URL targets require Safari WebDriver. Run `/usr/bin/safaridriver --enable` or enable remote automation in Safari's Developer settings. [Safari WebDriver setup](https://developer.apple.com/documentation/safari-developer-tools/macos-enabling-webdriver)

> **Keep the test window in the foreground.** The runner stops the session and starts cleanup if that window loses focus, even between commands. Runs use the desktop and can affect its focus and audio.

## Run locally

```sh
npm install @accesslint/voiceover
```

The SDK, Playwright, Vitest, and MCP all use the same Apple Events observer. Run your script in the logged-in desktop session. You can omit the `backend` option. Existing calls with `{ backend: 'apple-events' }` still work.

To request permissions the first time, run this with VoiceOver on. For subsequent checks, call `checkAppleEvents()` without options.

```ts
import { checkAppleEvents } from '@accesslint/voiceover';

await checkAppleEvents({ prompt: true });
```

For a passive startup check, call `await checkVoiceOverPermissions({ waitReady: true, preview: true })`. Omit `preview` to skip Screen Recording. The observer waits up to 30 seconds for VoiceOver to finish launching and become enabled, then allows another 30 seconds for a cursor read. It returns `verified` or the first missing permission. It rejects the check if VoiceOver exits or restarts, or if readiness times out. Request missing permissions separately.

Completed Apple Events reads and moves expose both `cursorText` and `lastPhrase` through `session.run()`. VoiceOver can report `Reviews link` under the cursor while speaking `link Reviews`. The SDK preserves each order.

- A read returns `cursorText` as `speech` with source `cursor-text`. A matching `lastPhrase` may predate the read.
- A move returns `lastPhrase` as `speech` with source `move-announcement`. If no fresh phrase matches a cursor change, both are `null`. The receipt still includes the final `cursorText` when available.

Safari URL sessions accept two `act` commands. Use `{ kind: 'act', action: 'vo-activate' }` to perform the default action under the VoiceOver cursor. The observer checks that the center of the cursor is over web content in the verified window. Use `{ kind: 'act', action: 'type-test-text', text: 'Ada' }` to send printable ASCII test data to the focused editable field through Safari WebDriver. The receipt includes the baseline and the sample after input. Never use credentials or other sensitive data.

Safari URL sessions stay on the exact starting URL by default. Pass `navigation: 'same-site'` to allow other pages on the same registrable domain, including sibling subdomains. A navigation outside that domain returns `blocked` and leaves the session open. Keep the automation window in front. For agent-driven tests in a local VM, see [Screen Reader Lab](../screen-reader-lab-runtime/README.md#install-the-plugin). You can also [connect a Mac through AccessLint](../screen-reader-lab-runtime/README.md#use-the-hosted-mcp).

### Open a session

Pass an absolute HTTP or HTTPS URL as a string or `URL` object, with credentials omitted. `withVoiceOver()` opens a dedicated Safari automation window, runs your callback, and closes the window when the callback finishes or throws. It returns the callback's result after verified cleanup.

```ts
import { withVoiceOver } from '@accesslint/voiceover';

const speech = await withVoiceOver('https://example.com', async (session) => {
  const initial = await session.currentSpeech();
  const next = await session.move('forward');
  return { initial, next };
});

console.log(speech);
```

`currentSpeech()` returns the text under the VoiceOver cursor. `move(direction)` moves the cursor `forward`, `backward`, `in`, or `out` and samples the response. Either method can return `null`. Use `session.run()` to inspect cursor text when a move yields no matching announcement. Both methods accept `{ signal }` for command cancellation and throw a `VoiceOverCommandError` with a `receipt` when a command is blocked or interrupted.

For test runner integrations, see the [Playwright](../voiceover-playwright/README.md) and [Vitest](../voiceover-vitest/README.md) fixtures.

### Preserve page titles in an isolated VM

Pass `{ isolated: true }` to `openVoiceOver()` or `withVoiceOver()` for a Safari URL when the session has exclusive use of the VM. Leave Safari's automation window as the only visible Safari window. The SDK keeps the page's original title and accepts title changes during loading and navigation.

`session.window()` returns the Safari process ID and a numeric `windowId`. The observer checks those IDs before input and preview capture. WebDriver checks the original window handle, page focus and URL policy. A different foreground window, an ambiguous window match or a modal sheet interrupts the session.

On shared desktops, omit `isolated`. The SDK uses a unique page title to locate the automation window among other Safari windows.

### Change pages in Safari

When `session.capabilities` includes `navigate`, supply an absolute HTTP or HTTPS URL to load a page in the same tab. Select or cancel any open rotor first.

```ts
await withVoiceOver(
  'https://example.com/',
  async (session) => {
    const receipt = await session.run({
      id: 'contact',
      command: { kind: 'navigate', url: 'https://example.com/contact' },
    });
    if (receipt.outcome === 'completed') {
      console.log(receipt.url, receipt.cursorText);
    }
  },
  { navigation: 'same-site' },
);
```

With `{ domains: ['example.com', '*.example.org'] }`, the SDK upgrades HTTP destinations to HTTPS before loading them. The host must match a rule and the HTTPS port must be 443. Local `'same-site'` sessions and `{ domains: ['*'] }` still support HTTP.

The receipt includes the verified URL after redirects and a cursor read. `session.url` tracks the last verified page. A destination outside the session’s rules returns `blocked` with `dispatch: 'not-sent'`. With `'same-site'` or domain rules, a redirect outside the approved sites makes Safari attempt to return to the previous page. The receipt reports `blocked` with `dispatch: 'sent'`.

### Approve individual pages

Pass `navigation.approve` to control each explicit page change. Return `true` to allow a URL. The SDK calls the function before opening Safari, before sending each `navigate` command, and again if Safari lands on a different URL.

```ts
const pages = new Set(['https://example.com/', 'https://docs.example.org/help/']);
const session = await openVoiceOver('https://example.com/', {
  navigation: { approve: (url) => pages.has(url) },
});
try {
  await session.run({
    id: 'help',
    command: { kind: 'navigate', url: 'https://docs.example.org/help/' },
  });
} finally {
  await session.close();
}
```

The callback receives `(url, { signal, commandId, redirectedFrom })` and can return a promise. Forward `signal` to asynchronous checks. Startup has no command ID. A redirect includes the requested URL in `redirectedFrom` and keeps the same command ID. The SDK passes the original command URL for approval and uses absolute, normalized URLs for startup and landing pages.

Safari stays on the approved page between commands. An unapproved redirect ends the session before the SDK returns any text from the new page. Safari may already have contacted intermediate destinations and loaded subresources. Use trusted pages.

### Navigate the web rotor

In a Safari URL session, check that `session.capabilities` includes `rotor`. Move to an item on the page and call `session.run({ id: 'open', command: { kind: 'rotor', action: 'open' } })`. The observer uses the default Control-Option-U shortcut. Keep Safari in front and leave the keyboard idle during the session.

Check `rotorOpen` on the observed receipt. While it is true, use `next-list` or `previous-list` to change lists and `next-item` or `previous-item` to browse items. Each action needs its own command ID. The highlighted item can appear in `after.phrase` while the VoiceOver cursor still points at the page. Lists and their order depend on the page and VoiceOver settings.

Use `select` to jump to the highlighted item or `cancel` to dismiss the menu. Read the cursor after the menu closes to confirm the destination. The session blocks ordinary movement, activation and typing while the rotor is open. Closing the session also dismisses its open rotor.

### Test a foreground macOS app

Bring the intended app window to the foreground, then pass its application bundle identifier to `withVoiceOver()` or `openVoiceOver()`. Both accept a bundle ID string or an object such as `{ applicationId: 'com.apple.TextEdit' }`.

```ts
const speech = await withVoiceOver('com.apple.TextEdit', (session) => session.currentSpeech());
```

The SDK attaches to the existing window and returns a session with `applicationId`. It checks the frontmost app and original window throughout the session. The focused window must have a unique, nonempty title in that app. Cleanup leaves the window open and VoiceOver running.

### Manage the session yourself

Use `openVoiceOver()` to keep a session across calls. Its optional `{ signal }` cancels startup. Call `close()` in a `finally` block and check the cleanup receipt before starting another session.

```ts
import { openVoiceOver } from '@accesslint/voiceover';

const session = await openVoiceOver('https://example.com');
try {
  console.log(await session.currentSpeech());
  console.log(await session.move('forward'));
} finally {
  const cleanup = await session.close();
  if (cleanup.status !== 'verified') {
    throw new Error(`Check VoiceOver cleanup in ${cleanup.diagnostics}`);
  }
}
```

`session.window()` returns the verified bundle ID, PID, and window title. `session.signal` aborts when the session closes.

### Cancel a session

Pass `{ signal }` as the third argument to `withVoiceOver()`. This example gives startup and the speech command 60 seconds combined.

```ts
import { withVoiceOver } from '@accesslint/voiceover';

const signal = AbortSignal.timeout(60_000);

const speech = await withVoiceOver(
  'https://example.com',
  (session) => session.currentSpeech({ signal }),
  { signal },
);
```

The session stops on cancellation and the promise rejects after cleanup. For manual cancellation, pass an `AbortController`'s signal and call `controller.abort()` when you want to stop. Sessions expire after 60 seconds idle or five minutes from startup by default. Pass `idleMs` and `lifetimeMs` to `openVoiceOver` or `withVoiceOver` to change these limits. Both accept positive integer milliseconds, up to 330,000 for inactivity and 540,000 for the entire session. The first deadline reached closes the session.

### Command receipts

Use `session.run({ id, command }, { signal })` to track a command by ID. Repeating the same ID and command retrieves its receipt without sending the command again. Use `session.receipt(id)` to look up a command and `session.status()` to inspect the session.

Commands in a session run one at a time, in the order you submit them. If you cancel a queued command or close the session before it starts, `run()` returns an interrupted receipt with `dispatch: 'not-sent'`.

- A move reports `cursorProgress: 'changed'` and `cursorProgressSource: 'cursor-sample'` when the cursor text changes to a nonempty value. Otherwise it reports `unknown`. Adjacent items may have identical labels.
- Successful actions and rotor commands return `outcome: 'observed'` and `source: 'action-sample'`. The SDK and MCP report the same `cursorText`, `lastPhrase`, and `speech`. A blank phrase or a repeat of the baseline yields `null` for the last two fields. Local receipts also include the baseline and subsequent samples.
- An interrupted receipt reports why the command stopped and whether it reached VoiceOver. If delivery is uncertain, the session closes with `dispatch: 'unknown'`. A move can also report `dispatch: 'sent'` and omit speech if the target check fails after the move. If an idle session loses focus, `session.status().cleanup` records why it closed, and `withVoiceOver()` reports the interruption even if the callback issues no further commands.

### Guarded actions and observations

Use `session.run({ id, command: { kind: 'observe' } })` to sample the last phrase, VoiceOver cursor text, and keyboard cursor text without sending input. These values can differ. For a local `act` command, set `observationMs` to collect samples for a specific interval or `expectedPhrase` to stop once fresh speech contains that text.

For keyboard input, attach to a foreground app. The SDK exports `voiceOverActions`, a map from labels to supported app actions. For example, use `session.run({ id, command: { kind: 'act', action: voiceOverActions.Tab } })`. The app hosting Node needs Accessibility access and permission to automate System Events. For regular Safari, pass `{ applicationId: 'com.apple.Safari' }` with the intended window in front.

The observer checks the foreground app, process ID, and window title around each sample. The SDK serializes input and sampling. Run only trusted tests and keep the keyboard idle during automation.

## Desktop lock recovery

Sessions share an exclusive desktop lock. Cleanup closes the Safari automation window the SDK opened and leaves VoiceOver running. A verified session reports `voiceover: 'unchanged'`. If input delivery or browser cleanup cannot be verified, the SDK keeps the lock and diagnostics directory.

Use an `AbortSignal` or close the session to let it finish cleanup. If the Node process exits before cleanup, including when a signal terminates it, a Safari automation session or desktop lock can remain. Run the installed diagnostics tool on the same Mac and user account. Inspect the status first. Once the test has stopped, use the reported run ID to attempt recovery.

```sh
npx --no-install voiceover-diagnostics status
npx --no-install voiceover-diagnostics recover RUN_ID
```

Both commands print one JSON result. Use `voiceover-diagnostics --help`, `status --help` or `recover --help` for examples. Use `voiceover-diagnostics --version` to check the installed SDK. Help and version checks leave the desktop lock untouched. The command exits with 0 on success, 2 for invalid arguments and 1 when the operation fails. Errors go to stderr.

The next session attempts recovery under the same exclusive lock. It checks the previous process and boot identifier before archiving a completed record. A pending Safari session requires a reboot and confirmation that Safari and WebDriver have exited. Incomplete input or an unknown record format blocks automatic recovery. Resolve an existing lock with the SDK version that created it before upgrading.

## Development

Build from the repository root on an Apple silicon Mac with the Bun version in the root [package.json](../../package.json) and Xcode 26 or later. The Swift observer targets macOS 26.0.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build:voiceover
```

The build compiles and signs the observer for local development. To rebuild just the observer, run `bun run --filter @accesslint/voiceover build:observer`. Run `bun run test:voiceover` to exercise the session and observer logic with simulated desktop input.

The [SDK release workflow](../../.github/workflows/publish-voiceover.yml) runs the new signed observer through the setup action and the Safari smoke test on a fresh Mac before staging the SDK on npm.

### Native Safari smoke test on GitHub Actions

In `AccessLint/screen-reader-lab`, choose **Actions → Native Safari and VoiceOver smoke test → Run workflow** on `main`. The [manual workflow](../../.github/workflows/voiceover-smoke.yml) runs once on a fresh `xcode-27` Mac with a ten-minute job limit. It takes no inputs and uses no signing secrets, Tart VM, paired Mac or remote command channel.

The job builds the SDK from the checkout. It checks the SHA-256 of a pinned hosted runtime release, extracts only the observer app and verifies the bundle identifier, Developer ID team and stapled notarization ticket. When changing the observer, update `REVISION` and `SHA256` together from the reviewed runtime release.

The job configures only the disposable GitHub-hosted macOS 27 runner. The [setup script](../../.github/scripts/prepare-voiceover-smoke.sh) writes macOS privacy database entries for the signed observer to use Accessibility and send Apple Events to VoiceOver. It enables VoiceOver AppleScript control and leaves System Integrity Protection unchanged. The system database and control marker are touched only when protection is already disabled. Keep this setup off personal and self-hosted Macs.

The job enables GPU rendering in Safari and disables automatic webpage reading so the cursor stays on the [fixture’s](../../tests/voiceover-packages/safari-smoke.mts) initial heading. One native Safari window opens on loopback. The test reads **Parcel tracking**, moves forward once to **Track parcel**, checks the rotor, activates the button and reads **Parcel tracked**. The job log reports each phase, Safari cleanup and desktop lock release. VoiceOver stays running until the runner is discarded.

To test the receipt checks locally after installing workspace dependencies, use Node.js 24 and run the following from the repository root. These tests simulate the SDK and never start Safari or VoiceOver.

```sh
bun run --filter @accesslint/voiceover build
node --test tests/voiceover-packages/safari-smoke.test.mjs
```
