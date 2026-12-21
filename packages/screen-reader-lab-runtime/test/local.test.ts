import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyObserver } from '../src/local.ts';
import { checkGuestPermissions } from '../src/permission-settings.ts';

type Operations = NonNullable<Parameters<typeof verifyObserver>[2]>;
type Result = Awaited<ReturnType<Operations['check']>>;

function fixture(preview: boolean, ...results: (Result | Error)[]) {
  const calls: string[] = [];
  const instructions: string[] = [];
  let deadline: AbortSignal | undefined;
  const operations: Operations = {
    check: (options) =>
      checkGuestPermissions(
        options,
        async ({ preview: requestedPreview, request, signal } = {}) => {
          assert.equal(requestedPreview, preview);
          assert.ok(signal);
          deadline ??= signal;
          assert.equal(signal, deadline);
          calls.push(request ?? 'check');
          const result = results.shift();
          assert.ok(result, 'Unexpected permission check');
          if (result instanceof Error) {
            throw result;
          }

          return result;
        },
        async (permission, signal) => {
          assert.equal(signal, deadline);
          calls.push(`open ${permission}`);
        },
      ),
    async wait(signal) {
      assert.equal(signal, deadline);
      calls.push('wait');

      return undefined;
    },
    explain(message) {
      instructions.push(message);
    },
  };

  return { calls, instructions, operations, run: () => verifyObserver(true, preview, operations) };
}

test('setup requests each missing permission even when Automation needs a manual grant', async () => {
  const { calls, instructions, run } = fixture(
    true,
    'automation',
    'automation',
    'accessibility',
    'accessibility',
    'voiceover-applescript',
    'voiceover-applescript',
    'screen-recording',
    'verified',
  );
  await run();
  assert.deepEqual(calls, [
    'check',
    'automation',
    'wait',
    'check',
    'accessibility',
    'wait',
    'check',
    'voiceover-applescript',
    'wait',
    'check',
    'screen-recording',
  ]);
  assert.equal(instructions.length, 4);
});

test('setup waits for asynchronous grants before opening each settings pane once', async () => {
  for (const permission of ['automation', 'accessibility', 'screen-recording'] as const) {
    const { calls, run } = fixture(
      true,
      permission,
      permission,
      permission,
      permission,
      permission,
      'verified',
    );
    await run();
    assert.deepEqual(calls, [
      'check',
      permission,
      'wait',
      'check',
      'wait',
      'check',
      `open ${permission}`,
      'wait',
      'check',
      'wait',
      'check',
    ]);
  }
});

test('setup without preview waits for AppleScript without reopening VoiceOver Utility', async () => {
  const permission = 'voiceover-applescript';
  const { calls, run } = fixture(false, permission, permission, permission, permission, 'verified');
  await run();
  assert.deepEqual(calls, ['check', permission, 'wait', 'check', 'wait', 'check', 'wait', 'check']);
});

test('passive verification returns one actionable error without opening settings', async () => {
  const { calls, operations } = fixture(true, 'screen-recording');
  await assert.rejects(verifyObserver(false, true, operations), /Screen & System Audio Recording/);
  assert.deepEqual(calls, ['check']);
});

test('a slow first launch retries only the passive permission check', async () => {
  const timeout = new DOMException('Launch timed out', 'TimeoutError');
  const abort = new DOMException('The operation was aborted', 'AbortError');
  const appleEvent = Object.assign(new Error('OSStatus error -1712'), { code: 1 });
  const { calls, operations } = fixture(true, abort, appleEvent, 'verified');
  await verifyObserver(false, true, operations);
  assert.deepEqual(calls, ['check', 'wait', 'check', 'wait', 'check']);
  const failed = fixture(false, timeout, abort, timeout);
  await assert.rejects(failed.run(), timeout);
  assert.deepEqual(failed.calls, calls);
  const prompted = fixture(false, 'automation', abort);
  await assert.rejects(prompted.run(), abort);
  assert.deepEqual(prompted.calls, ['check', 'automation']);
});

test('an observer failure ends setup without retrying or prompting again', async () => {
  const error = Object.assign(new Error('VoiceOver is off'), { code: 1 });
  const { calls, run } = fixture(false, 'automation', 'automation', error);
  await assert.rejects(run(), error);
  assert.deepEqual(calls, ['check', 'automation', 'wait', 'check']);
});
