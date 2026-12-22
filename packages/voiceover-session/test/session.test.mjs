import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { appleEventsCommandSchema } from '@accesslint/voiceover';
import { runnerBudget, runSession } from '../session.mjs';

const closed = { status: 'verified', browser: 'closed', voiceover: 'unchanged' };
const finished = { cleanup: closed, failed: false };
const notLaunched = { cleanup: { ...closed, browser: 'not-launched' }, failed: true };
const read = { action: 'command', commandId: 'first', command: { kind: 'read' } };
const close = { action: 'close' };
const watch = 'a'.repeat(32);
const watching = { action: 'wait', watch };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xd9]);
const ready = { ready: true, navigate: true, preview: true };
const runner = {
  GITHUB_ACTIONS: 'true',
  RUNNER_ENVIRONMENT: 'github-hosted',
  RUNNER_OS: 'macOS',
  RUNNER_ARCH: 'ARM64',
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_RUN_ATTEMPT: '1',
  JOB_STARTED_AT: '100',
};

function fixture(...instructions) {
  const stop = new AbortController();
  const focus = new AbortController();
  const calls = [];
  const messages = [];
  const reports = [];
  const opened = [];
  const helperCalls = [];
  const options = {
    async helper(args, signal) {
      signal.throwIfAborted();
      helperCalls.push(args);
      return jpeg;
    },
  };
  const lease = {
    url: 'https://example.org/',
    expiresAt: Date.now() + 480_000,
    async poll(message) {
      messages.push(message);
      return instructions.shift() ?? close;
    },
    async finish(report) {
      reports.push(report);
    },
  };
  const session = {
    capabilities: ['read', 'move', 'rotor', 'act', 'navigate'],
    url: lease.url,
    signal: focus.signal,
    async window() {
      return { bundleId: 'com.apple.Safari', processId: 1, windowId: 2 };
    },
    async run(request) {
      calls.push(request);
      return {
        outcome: 'completed',
        dispatch: 'sent',
        source: 'cursor-text',
        speech: 'First\nheading',
        cursorText: '€'.repeat(1000),
        diagnostics: 'diagnostics must stay local',
      };
    },
    async close() {
      return { ...closed, reason: 'local paths' };
    },
  };
  const sdk = {
    appleEventsCommandSchema,
    async openVoiceOver(page, options) {
      opened.push({ page, options });
      return session;
    },
  };
  const run = () =>
    runSession(lease, stop.signal, {
      sdk,
      resolve: async () => [{ address: '93.184.216.34' }],
      pause: async () => {},
      ...options,
    });
  return {
    run,
    sdk,
    opened,
    stop,
    focus,
    session,
    lease,
    calls,
    messages,
    reports,
    options,
    helperCalls,
  };
}

test('reserves cleanup time and accepts only first-attempt hosted Apple silicon jobs', () => {
  assert.equal(runnerBudget(runner, 150_000), 490_000);
  assert.throws(() => runnerBudget(runner, 640_000));
  assert.throws(() => runnerBudget(runner, 99_000));
  for (const override of [
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_RUN_ATTEMPT: '2' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { RUNNER_OS: 'Linux' },
    { RUNNER_ARCH: 'X64' },
    { JOB_STARTED_AT: undefined },
  ]) {
    assert.throws(() => runnerBudget({ ...runner, ...override }, 100_000));
  }
});

test('the executable logs no inputs on failure', () => {
  const program = fileURLToPath(new URL('../session.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [program], {
    env: {
      ...runner,
      JOB_STARTED_AT: String(Math.floor(Date.now() / 1000)),
      REQUEST_ID: 'https://example.org/do-not-print',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'sensitive token',
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(
    result.stderr.trim(),
    'Interactive session failed. Check the AccessLint session status.',
  );
});

test('opens isolated Safari and replays bounded receipts without repeating input', async () => {
  const f = fixture(read, read, close);
  await f.run();
  const [{ page, options }] = f.opened;
  assert.equal(page.href, f.lease.url);
  assert.equal(options.isolated, true);
  assert.equal(options.idleMs, 330_000);
  assert.equal(options.lifetimeMs, 540_000);
  assert.deepEqual(f.calls, [{ id: 'first', command: read.command }]);
  assert.deepEqual(f.messages[0], ready);
  assert.deepEqual(f.helperCalls, [['--check']]);
  assert.deepEqual(f.messages[1], f.messages[2]);
  const { receipt } = f.messages[1];
  assert.equal(receipt.speech, 'First heading');
  assert.equal(receipt.cursorText, '€'.repeat(682));
  assert.equal(receipt.diagnostics, undefined);
  assert.deepEqual(f.reports, [finished]);
});

test('captures only for a valid watch and never replays a frame with a receipt or after stop', async () => {
  const f = fixture(
    { action: 'wait' },
    { action: 'wait', watch: watch + 'x' },
    watching,
    read,
    read,
    { action: 'wait' },
  );
  await f.run();
  assert.deepEqual(f.helperCalls, [['--check'], ['1', '2']]);
  assert.deepEqual(
    f.messages.filter((m) => m.frame || m.watch),
    [{ ...ready, watch, frame: jpeg.toString('base64') }],
  );
  assert.deepEqual(f.messages.at(-1), ready);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.reports, [finished]);
});

test('checks observer permission without prompting before opening Safari if the helper is unavailable', async () => {
  for (const code of ['ENOENT', 2]) {
    const f = fixture(watching);
    f.options.helper = async () => {
      throw Object.assign(new Error(), { code });
    };
    f.sdk.authorizePreview = async ({ prompt, signal }) => {
      assert.equal(f.opened.length, 0);
      assert.equal(prompt, false);
      signal.throwIfAborted();
    };
    f.session.preview = async (signal) => {
      signal.throwIfAborted();
      return jpeg.toString('base64');
    };
    await f.run();
    assert.deepEqual(f.messages, [ready, { ...ready, watch, frame: jpeg.toString('base64') }]);
  }
});

test('keeps VoiceOver usable without advertising preview if no provider is available', async () => {
  for (const granted of [true, false]) {
    const f = fixture(watching, read);
    f.options.helper = async () => {
      throw Object.assign(new Error(), { code: 2 });
    };
    f.sdk.authorizePreview = async () => {
      if (!granted) {
        throw new Error('Denied');
      }
    };
    await f.run();
    assert.ok(f.messages.every((m) => m.preview === false && !m.frame));
    assert.equal(f.messages[1].previewUnavailable, true);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.reports, [finished]);
  }
});

test('drops a frame if Safari changes and never retries capture through another provider', async () => {
  const f = fixture(watching);
  let checks = 0;
  f.session.window = async () => ({
    bundleId: 'com.apple.Safari',
    processId: 1,
    windowId: ++checks === 3 ? 9 : 2,
  });
  await f.run();
  assert.deepEqual(f.helperCalls, [['--check'], ['1', '2']]);
  assert.deepEqual(f.messages[1], { ...ready, watch, previewUnavailable: true });
});

test('rejects oversized or malformed frames and lets the viewer retry a failed capture', async () => {
  for (const image of [
    Buffer.alloc(0),
    jpeg.subarray(0, 4),
    Buffer.concat([jpeg, Buffer.alloc(300_000), jpeg]),
    undefined,
  ]) {
    const f = fixture(watching, read, watching);
    let captures = 0;
    f.options.helper = async (args) => {
      if (args[0] === '--check') return;
      if (captures++) return jpeg;
      if (!image) throw new Error('private capture details');
      return image;
    };
    await f.run();
    assert.deepEqual(f.messages[1], { ...ready, watch, previewUnavailable: true });
    assert.equal(f.messages[2].receipt.outcome, 'completed');
    assert.equal(f.messages[3].frame, jpeg.toString('base64'));
    assert.deepEqual(f.reports, [finished]);
  }
});

test('withdraws support when permission is revoked and continues taking commands', async () => {
  const f = fixture(watching, watching, read);
  let captures = 0;
  f.options.helper = async (args) => {
    if (args[0] === '--check') return;
    captures++;
    throw Object.assign(new Error(), { code: 6 });
  };
  await f.run();
  assert.equal(captures, 1);
  assert.ok(f.messages.slice(1).every((m) => m.preview === false && !m.frame));
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.reports, [finished]);
});

test('does not send an in-flight frame after cancellation', async () => {
  const f = fixture(watching);
  f.options.helper = async (args) => {
    if (args[0] !== '--check') f.stop.abort();
    return jpeg;
  };
  await assert.rejects(f.run());
  assert.deepEqual(f.messages, [ready]);
  assert.deepEqual(f.reports, [{ cleanup: closed, failed: true }]);
});

test('blocks conflicting IDs, unsupported actions and oversized IDs', async () => {
  for (const instruction of [
    { ...read, command: { kind: 'move', direction: 'forward' } },
    {
      ...read,
      commandId: 'next',
      command: { kind: 'act', action: 'type-test-text', text: 'entry' },
    },
    { ...read, commandId: 'next', command: { kind: 'observe' } },
    { ...read, commandId: 'x'.repeat(257) },
  ]) {
    const f = fixture(read, instruction);
    await assert.rejects(f.run());
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.reports, [{ cleanup: closed, failed: true }]);
  }
});

test('never sends an unapproved navigation destination back as a successful receipt', async () => {
  const input = { kind: 'navigate', url: 'https://example.org/next' };
  const f = fixture({ ...read, command: input });
  f.session.run = async () => ({
    outcome: 'completed',
    dispatch: 'sent',
    source: 'cursor-text',
    url: 'https://example.org/unapproved',
    speech: 'unexpected page',
  });
  await assert.rejects(f.run());
  assert.deepEqual(f.messages[1].receipt, { outcome: 'interrupted', dispatch: 'unknown' });
  assert.equal(f.reports[0].failed, true);
});

test('accepts an approved navigation landing page for the pending command only', async () => {
  const requested = 'https://example.org/next';
  const landing = 'https://example.org/page';
  const f = fixture({ ...read, command: { kind: 'navigate', url: requested } });
  const approved = [];
  f.lease.approveDestination = async (url, signal, id) => approved.push([url, id]);
  f.session.run = async ({ id }, { signal }) => {
    const { approve } = f.opened[0].options.navigation;
    await approve(requested, { signal, commandId: id });
    await approve(landing, { signal, commandId: id, redirectedFrom: requested });
    return { outcome: 'completed', dispatch: 'sent', source: 'cursor-text', url: landing };
  };
  await f.run();
  assert.deepEqual(approved, [
    [requested, 'first'],
    [landing, 'first'],
  ]);
  assert.equal(f.messages[1].receipt.url, landing);
  assert.deepEqual(f.reports, [finished]);
});

test('rejects expired leases, pre-cancelled jobs and local targets before opening Safari', async () => {
  for (const change of [
    (f) => f.stop.abort(),
    (f) => {
      f.lease.expiresAt = Date.now() - 1;
    },
    (f) => {
      f.lease.url = 'https://localhost/';
    },
  ]) {
    const f = fixture(read);
    change(f);
    await assert.rejects(f.run());
    assert.equal(f.opened.length, 0);
    assert.deepEqual(f.reports, [notLaunched]);
  }
});

test('focus loss, a different window or cancellation stops input and closes Safari', async () => {
  for (const change of [
    (f) => f.focus.abort(),
    (f) => {
      f.session.window = async () => ({ bundleId: 'com.apple.Finder' });
    },
    (f) => {
      f.lease.poll = async () => {
        f.stop.abort();
        return read;
      };
    },
  ]) {
    const f = fixture(read);
    change(f);
    await assert.rejects(f.run());
    assert.equal(f.calls.length, 0);
    assert.deepEqual(f.reports, [{ cleanup: closed, failed: true }]);
  }
});

test('uncertain input is reported once and never repeated', async () => {
  const f = fixture(read, read);
  let calls = 0;
  f.session.run = async () => {
    calls++;
    throw new Error('private page details');
  };
  await assert.rejects(f.run(), /session interrupted/);
  assert.equal(calls, 1);
  assert.deepEqual(f.messages[1].receipt, { outcome: 'interrupted', dispatch: 'unknown' });
  assert.deepEqual(f.reports, [{ cleanup: closed, failed: true }]);
});

test('missing cleanup evidence fails closed', async () => {
  for (const result of [
    undefined,
    { ...closed, browser: 'not-launched' },
    { ...closed, voiceover: 'unknown' },
  ]) {
    const f = fixture();
    f.session.close = async () => result;
    await assert.rejects(f.run());
    assert.equal(f.reports[0].failed, true);
    assert.equal(f.reports[0].cleanup.status, 'unverified');
  }
});

test('startup failure passes on verified cleanup without private diagnostics', async () => {
  const f = fixture();
  f.sdk.openVoiceOver = async () => {
    throw Object.assign(new Error('private page details'), {
      cleanup: { ...notLaunched.cleanup, diagnostics: 'private diagnostics' },
    });
  };
  await assert.rejects(f.run(), /session interrupted/);
  assert.deepEqual(f.reports, [notLaunched]);
});
