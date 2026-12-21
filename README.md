# AccessLint screen reader automation

Use [Screen Reader Lab](packages/screen-reader-lab-runtime/README.md) to test websites with macOS VoiceOver, or automate tests in TypeScript, Playwright, or Vitest.

To run your own tests on a GitHub-hosted Mac, use the [VoiceOver setup action](#run-voiceover-tests-in-github-actions).

In Claude Code, run the following command to install [Screen Reader Lab](plugins/screen-reader-lab/README.md) for a paired or temporary Mac. To run a VM directly on your Mac, use the [local plugin](packages/screen-reader-lab-runtime/README.md#install-the-plugin).

```text
/plugin install screen-reader-lab --marketplace AccessLint/screen-reader-lab
```

| Package | Use it to |
| --- | --- |
| [`@accesslint/screen-reader-lab-runtime`](packages/screen-reader-lab-runtime/README.md) | Ask an MCP client to read and move the VoiceOver cursor in Safari on a local Tart VM or through AccessLint. |
| [`@accesslint/voiceover`](packages/voiceover/README.md) | Navigate Safari or a foreground macOS app with VoiceOver and read its speech from TypeScript. |
| [`@accesslint/voiceover-playwright`](packages/voiceover-playwright/README.md) | Run a VoiceOver session in a Playwright test. |
| [`@accesslint/voiceover-vitest`](packages/voiceover-vitest/README.md) | Run a VoiceOver session in a Vitest test. |

## Use a temporary Mac with Screen Reader Lab

If your AccessLint account has GitHub Actions access, install [Screen Reader Lab](https://github.com/apps/screen-reader-lab/installations/new) on the repository that will pay for macOS minutes. Ask the Claude or ChatGPT setup skill to open a workflow PR for that repository. Review the [one-file change](plugins/screen-reader-lab/README.md#set-up-a-test) and approve the draft PR creation using your local GitHub CLI account.

The PR pins the [reusable workflow](.github/workflows/voiceover-session.yml) to a full commit SHA. After you merge, confirm each launch separately. The App dispatches only a request ID. The workflow checks out its own code at the pinned revision and uses GitHub OIDC to claim the approved page. It requires no repository secrets, disables live preview and uploads no recordings.

## Run VoiceOver tests in GitHub Actions

The [setup action](action.yml) prepares Safari WebDriver and VoiceOver for the next step in your job. Your tests choose the pages, run the assertions and close their sessions. The action needs no AccessLint account, pairing code or repository secrets.

Install [`@accesslint/voiceover`](packages/voiceover/README.md) 1.3.0 or later as a project dependency and commit the lockfile. Use a fresh GitHub-hosted Apple silicon Mac with a logged-in desktop. Run setup once after installing dependencies and before starting Safari or VoiceOver.

The example uses the [`v1` release tag](https://github.com/AccessLint/screen-reader-lab/tree/v1). The [smoke test workflow](.github/workflows/setup-voiceover.yml) exercises the action against a local Safari fixture. Selecting VoiceOver Utility in Finder gives the cursor a target on a fresh desktop.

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
      - run: /usr/bin/open -R "/System/Applications/Utilities/VoiceOver Utility.app"
      - uses: AccessLint/screen-reader-lab@v1
      - run: npm test
```

| Input | Default | When to use it |
| --- | --- | --- |
| `working-directory` | `.` | Point to the directory containing `node_modules/@accesslint/voiceover` if dependencies are installed in a subdirectory. |
| `preview` | `true` | Set to `false` to skip Screen Recording permission for Safari window previews. Setup checks access without taking a screenshot. |

The action checks the observer's Developer ID signature and notarization, enables AppleScript control of VoiceOver, turns off automatic webpage reading and prepares Automation and Accessibility for that observer. It starts VoiceOver and verifies a cursor read before returning. Run desktop tests serially and keep the Safari test window in front.

After setup succeeds or fails on a supported runner, **Report VoiceOver process status** logs the process ID and whether VoiceOver registered, signaled readiness or stopped. These diagnostics do not change the result of the cursor check.

Use this action only on a disposable GitHub-hosted macOS 26 or 27 runner. It uses private macOS settings and privacy databases and requires an image with System Integrity Protection already disabled. It leaves existing privacy decisions in place and fails if access is unavailable. Self-hosted runners are unsupported. For a developer Mac, use the [Tart runtime](packages/screen-reader-lab-runtime/README.md) to keep these changes inside a dedicated VM.
