# Screen Reader Lab

Check what macOS VoiceOver announces as you navigate headings, follow links and use form controls in Safari.

## Test with an assistant

- [Run locally with Codex or Claude Code](packages/screen-reader-lab-runtime/README.md#install-the-plugin). The plugin creates a virtual machine on your Apple silicon Mac running macOS 26 or later.
- [Connect ChatGPT, Claude or Codex to AccessLint](packages/screen-reader-lab-runtime/README.md#use-the-hosted-mcp) to test approved pages on a paired Mac or a [temporary Mac](#use-a-temporary-mac-with-screen-reader-lab).

In Claude Code, install the [hosted plugin](plugins/screen-reader-lab/README.md), then sign in to AccessLint through `/mcp`.

```text
/plugin install screen-reader-lab --marketplace AccessLint/screen-reader-lab
```

### Use a temporary Mac with Screen Reader Lab

If your account has GitHub Actions access in AccessLint, you can test a public HTTPS page on a temporary Mac. Each session uses the selected repository owner's GitHub Actions minutes and may incur charges. In a supported chat, choose **Watch live** to see the Safari test window and VoiceOver overlays. Use a paired Mac for text entry.

1. Ask “Check Screen Reader Lab setup for OWNER/REPO.” If the repository is available, go to step 3. If it was previously connected and is now missing, stop and verify the workspace and access with the owner.
2. For a first connection, follow [AccessLint’s GitHub Actions guide](https://www.accesslint.com/help/test-with-voiceover/#github-actions). If a connected repository needs a workflow, ask your assistant to [preview the change](plugins/screen-reader-lab/README.md#temporary-mac-on-github-actions). Review the pinned revision before authorizing a draft pull request. After merging, repeat the setup check.
3. Once your assistant lists the exact repository, save the page in [Approved websites](https://app.accesslint.com/settings/voiceover_workers). Confirm the repository, page and possible charges before each launch.

## Write automated tests

Automate Safari or a foreground macOS app with [`@accesslint/voiceover`](packages/voiceover/README.md) in TypeScript. This repository includes Safari fixtures for [Playwright](packages/voiceover-playwright/README.md) and [Vitest](packages/voiceover-vitest/README.md).

[Set up your Mac](packages/voiceover/README.md#requirements) or use [GitHub Actions](#run-voiceover-tests-in-github-actions). Run one VoiceOver test at a time and keep the test window in front.

## Run VoiceOver tests in GitHub Actions

The [setup action](action.yml) enables Safari WebDriver, starts VoiceOver and checks that the observer can read the cursor. Your tests manage their own sessions. No AccessLint account or repository secrets are required.

Use a fresh GitHub-hosted Apple silicon Mac with macOS 26 or 27 and a logged-in desktop. Setup updates privacy databases for the signed observer and requires an image with System Integrity Protection already disabled.

Add `@accesslint/voiceover` 1.3.0 or later to your project and commit the lockfile. Run setup once after installing dependencies, as in the [smoke test](.github/workflows/setup-voiceover.yml).

With SDK 1.5.0 or later, a single observer waits for VoiceOver to finish launching and verifies a cursor read from the same process. For SDK 1.3 and 1.4, the action runs one check at a time for up to 45 seconds. Both paths report missing permissions immediately.

```yaml
name: VoiceOver tests
on: [push]
permissions:
  contents: read
jobs:
  test:
    runs-on: xcode-27
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: '24'
      - run: npm ci
      - name: Select VoiceOver Utility in Finder for the initial cursor check
        run: /usr/bin/open -R "/System/Applications/Utilities/VoiceOver Utility.app"
      - uses: AccessLint/screen-reader-lab@v1
      - run: npm test
```

| Input | Default | Purpose |
| --- | --- | --- |
| `working-directory` | `.` | Directory containing `node_modules/@accesslint/voiceover`. |
| `preview` | `true` | Set to `false` to skip Screen Recording permission. Setup checks access without taking a screenshot. |
