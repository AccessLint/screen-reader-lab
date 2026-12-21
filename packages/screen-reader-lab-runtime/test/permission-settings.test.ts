import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkGuestPermissions, openPermissionSettings } from '../src/permission-settings.ts';

test('each guest shortcut opens its own privacy pane or VoiceOver Utility', async () => {
  const privacy = 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?';
  const signal = AbortSignal.timeout(10_000);
  const calls: string[][] = [];
  for (const settings of [
    'automation',
    'accessibility',
    'voiceover-applescript',
    'screen-recording',
  ] as const) {
    const next = await checkGuestPermissions(
      { preview: true, settings, signal },
      async (options) => {
        assert.deepEqual(options, { preview: true, signal });

        return settings;
      },
      (permission, stop) =>
        openPermissionSettings(permission, stop, async (file, args, options) => {
          assert.equal(options.signal, signal);
          calls.push([file, ...args]);
        }),
    );
    assert.equal(next, settings);
  }
  assert.deepEqual(calls, [
    ['/usr/bin/open', `${privacy}Privacy_Automation`],
    ['/usr/bin/open', `${privacy}Privacy_Accessibility`],
    ['/usr/bin/open', '-b', 'com.apple.VoiceOverUtility'],
    ['/usr/bin/open', `${privacy}Privacy_ScreenCapture`],
  ]);
});

test('an outdated shortcut never opens settings for a different permission', async () => {
  for (const current of ['accessibility', 'verified'] as const) {
    const next = await checkGuestPermissions(
      { settings: 'automation' },
      async () => current,
      () => assert.fail('Automation is already allowed'),
    );
    assert.equal(next, current);
  }
});

test('cancelling a setup request prevents launching guest settings', async () => {
  const cancel = new Error('Cancelled setup');
  await assert.rejects(
    openPermissionSettings('screen-recording', AbortSignal.abort(cancel), () =>
      assert.fail('Unexpected launch'),
    ),
    cancel,
  );
});
