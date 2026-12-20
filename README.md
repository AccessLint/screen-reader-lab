# AccessLint screen reader automation

Use [Screen Reader Lab](packages/screen-reader-lab-runtime/README.md) to test websites with macOS VoiceOver, or automate tests in TypeScript, Playwright, or Vitest.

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
