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
  GITHUB_ACTOR: 'developer',
  GITHUB_ACTOR_ID: '123',
  GITHUB_RUN_ATTEMPT: '1',
  WORKFLOW_REPOSITORY: 'AccessLint/screen-reader-lab',
  JOB_STARTED_AT: '100',
};

function fixture(...instructions) {
  const stop = new AbortController();
  const focus = new AbortController();
  const calls = [];
  const messages = [];
  const reports = [];
  const opened = [];
  const previewCalls = [];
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
    async preview(signal) {
      signal.throwIfAborted();
      previewCalls.push('capture');
      return jpeg.toString('base64');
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
    async authorizePreview({ prompt, signal }) {
      signal.throwIfAborted();
      previewCalls.push({ prompt, opened: opened.length });
    },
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
    previewCalls,
  };
}

test('reserves cleanup time and accepts only first-attempt hosted Apple silicon jobs', () => {
  assert.equal(runnerBudget(runner, 150_000), 490_000);
  assert.throws(() => runnerBudget(runner, 640_000));
  assert.throws(() => runnerBudget(runner, 99_000));
  for (const override of [
    { GITHUB_EVENT_NAME: 'push' },
    { GITHUB_ACTOR: 'app[bot]' },
    { GITHUB_ACTOR_ID: undefined },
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
  assert.deepEqual(f.previewCalls, [{ prompt: false, opened: 0 }]);
  assert.deepEqual(f.messages[1], f.messages[2]);
  const { receipt } = f.messages[1];
  assert.equal(receipt.speech, 'First heading');
  assert.equal(receipt.cursorText, '€'.repeat(682));
  assert.equal(receipt.diagnostics, undefined);
  assert.deepEqual(f.reports, [finished]);
});

test('VoiceOver forwards movement, activation and rotor commands to one SDK session', async () => {
  const commands = [
    { kind: 'move', direction: 'forward' },
    { kind: 'act', action: 'vo-activate' },
    { kind: 'rotor', action: 'open' },
    { kind: 'rotor', action: 'cancel' },
  ];
  const steps = commands.map((command, index) => ({
    action: 'command', commandId: String(index), command,
  }));
  const f = fixture(...steps.slice(0, 2), steps[1], steps[2], watching, steps[3], close);
  f.session.run = async (request, { signal }) => {
    signal.throwIfAborted();
    f.calls.push(request);
    const { command } = request;
    if (command.kind === 'move') {
      return {
        outcome: 'completed', dispatch: 'sent', source: 'move-announcement',
        cursorText: 'Show books button', speech: 'Show books button', cursorProgress: 'changed',
      };
    }
    return {
      outcome: 'observed', dispatch: 'sent', actionStatus: 'sent', source: 'action-sample',
      ...(command.kind === 'rotor' ? { rotorOpen: command.action === 'open' } : { speech: 'List expanded' }),
    };
  };
  await f.run();
  assert.equal(f.opened.length, 1);
  assert.deepEqual(f.calls, steps.map(({ commandId, command }) => ({ id: commandId, command })));
  const [, move, activation, replay, opened, preview, dismissed] = f.messages;
  assert.equal(move.receipt.cursorProgress, 'changed');
  assert.equal(activation.receipt.speech, 'List expanded');
  assert.deepEqual(replay, activation);
  assert.equal(opened.receipt.rotorOpen, true);
  assert.equal(preview.frame, jpeg.toString('base64'));
  assert.equal(dismissed.receipt.rotorOpen, false);
  assert.deepEqual(f.reports, [finished]);
});

test('a Windows lease cannot start a VoiceOver session', async () => {
  const f = fixture(read);
  Object.assign(f.lease, { reader: 'nvda', browser: 'chrome' });
  await assert.rejects(f.run(), /Expected a VoiceOver Safari lease/);
  assert.deepEqual(f.opened, []);
  assert.deepEqual(f.messages, []);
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
  assert.deepEqual(f.previewCalls, [{ prompt: false, opened: 0 }, 'capture']);
  assert.deepEqual(
    f.messages.filter((m) => m.frame || m.watch),
    [{ ...ready, watch, frame: jpeg.toString('base64') }],
  );
  assert.deepEqual(f.messages.at(-1), ready);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.reports, [finished]);
});

test('keeps VoiceOver usable if preview permission or session support is missing', async () => {
  for (const granted of [true, false]) {
    const f = fixture(watching, read);
    if (granted) {
      delete f.session.preview;
    } else {
      f.sdk.authorizePreview = async () => {
        throw new Error('Denied');
      };
    }
    await f.run();
    assert.ok(f.messages.every((m) => m.preview === false && !m.frame));
    assert.equal(f.messages[1].previewUnavailable, true);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.reports, [finished]);
  }
});

test('drops an in-flight frame when the observer loses Safari focus', async () => {
  const f = fixture(watching);
  f.session.preview = async () => {
    f.focus.abort();
    return jpeg.toString('base64');
  };
  await assert.rejects(f.run());
  assert.deepEqual(f.messages, [ready]);
  assert.deepEqual(f.reports, [{ cleanup: closed, failed: true }]);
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
    f.session.preview = async () => {
      if (captures++) return jpeg.toString('base64');
      if (!image) throw new Error('private capture details');
      return image.toString('base64');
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
  f.session.preview = async () => {
    captures++;
    return null;
  };
  await f.run();
  assert.equal(captures, 1);
  assert.ok(f.messages.slice(1).every((m) => m.preview === false && !m.frame));
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.reports, [finished]);
});

test('does not send an in-flight frame after cancellation', async () => {
  const f = fixture(watching);
  f.session.preview = async () => {
    f.stop.abort();
    return jpeg.toString('base64');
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
