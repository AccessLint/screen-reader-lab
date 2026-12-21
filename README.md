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

## Run VoiceOver tests in GitHub Actions

The [setup action](action.yml) prepares Safari WebDriver and VoiceOver for the next step in your job. Your tests choose the pages, run the assertions and close their sessions. The action needs no AccessLint account, pairing code or repository secrets.

Install [`@accesslint/voiceover`](packages/voiceover/README.md) 1.3.0 or later as a project dependency and commit the lockfile. Use a fresh GitHub-hosted Apple silicon Mac with a logged-in desktop. Run setup once after installing dependencies and before starting Safari or VoiceOver.

Replace `FULL_COMMIT_SHA` with a reviewed commit of this repository that contains `action.yml`. See the [smoke test workflow](.github/workflows/setup-voiceover.yml) for a local checkout example.

```yaml
name: VoiceOver tests
on: [push]
permissions:
  contents: read
jobs:
  test:
    runs-on: macos-26
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: '24'
      - run: npm ci
      - uses: AccessLint/screen-reader-lab@FULL_COMMIT_SHA
      - run: npm test
```

| Input | Default | When to use it |
| --- | --- | --- |
| `working-directory` | `.` | Point to the directory containing `node_modules/@accesslint/voiceover` if dependencies are installed in a subdirectory. |
| `preview` | `false` | Set to `true` if your tests need permission to capture Safari window previews. Setup checks access without taking a screenshot. |

The action checks the observer's Developer ID signature and notarization, enables AppleScript control of VoiceOver, turns off automatic webpage reading and prepares Automation and Accessibility for that observer. It starts VoiceOver and verifies a cursor read before returning. Run desktop tests serially and keep the Safari test window in front.

Use this action only on a disposable GitHub-hosted macOS 26 or 27 runner. It uses private macOS settings and privacy databases and requires an image with System Integrity Protection already disabled. It leaves existing privacy decisions in place and fails if access is unavailable. Self-hosted runners are unsupported. For a developer Mac, use the [Tart runtime](packages/screen-reader-lab-runtime/README.md) to keep these changes inside a dedicated VM.
