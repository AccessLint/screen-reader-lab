# Screen Reader Lab

Check what macOS VoiceOver announces as you navigate headings, follow links and use form controls in Safari.

## Test with an assistant

- [Run locally with Codex or Claude Code](#local-setup) in a virtual machine on your Mac. You can test public websites and development servers without an AccessLint account.
- [Connect ChatGPT, Claude or Codex to AccessLint](packages/screen-reader-lab-runtime/README.md#use-the-hosted-mcp) to test approved pages on a paired Mac or a [temporary Mac](#use-a-temporary-mac-with-screen-reader-lab).

### Local setup

On an Apple silicon Mac running macOS 26 or later, [install the local plugin](packages/screen-reader-lab-runtime/README.md#install-the-plugin). Version 0.7.1 supplies Tart and builds the local template for you. You can start without a VM. Follow [local setup](https://github.com/AccessLint/skills/tree/main/plugins/screen-reader-lab#local-setup) and approve VoiceOver access inside the VM. Only **Watch live** requests Screen Recording.

### Connect to AccessLint

In Claude Code, install the [hosted plugin](plugins/screen-reader-lab/README.md), then sign in to AccessLint through `/mcp`.

```text
/plugin install screen-reader-lab --marketplace AccessLint/screen-reader-lab
```

### Use a temporary Mac with Screen Reader Lab

Ask your assistant “Set up Screen Reader Lab for OWNER/REPO.” It will check your workspace and guide you through [setting up the CLI and pinned workflow](https://www.accesslint.com/help/test-with-voiceover/#github-actions) if needed.

Run `accesslint lab connect HTTPS_PAGE` from your repository with GitHub CLI signed in. Keep it open. [Approve the page](https://app.accesslint.com/settings/voiceover_workers) before testing. Each launch requires confirmation and uses the repository owner’s Actions minutes, which may incur charges.

## Write automated tests

Automate Safari or a foreground macOS app with [`@accesslint/voiceover`](packages/voiceover/README.md) in TypeScript. This repository includes Safari fixtures for [Playwright](packages/voiceover-playwright/README.md) and [Vitest](packages/voiceover-vitest/README.md).

[Set up your Mac](packages/voiceover/README.md#requirements) or use [GitHub Actions](#run-voiceover-tests-in-github-actions). Run one VoiceOver test at a time and keep the test window in front.

## Test NVDA in GitHub Actions

The [Windows smoke test](tests/nvda/README.md) checks a synthetic reading list with NVDA and Chrome. The [interactive Windows pilot](packages/voiceover-session/windows/README.md) uses the shared CLI-dispatched workflow for testing a local preview. Each session uses a fresh Windows desktop and the repository owner's Actions minutes.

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
