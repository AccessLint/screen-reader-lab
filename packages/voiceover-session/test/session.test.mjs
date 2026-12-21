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
    });
  return { run, sdk, opened, stop, focus, session, lease, calls, messages, reports };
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
  assert.deepEqual(f.messages[0], { ready: true, navigate: true });
  assert.deepEqual(f.messages[1], f.messages[2]);
  const { receipt } = f.messages[1];
  assert.equal(receipt.speech, 'First heading');
  assert.equal(receipt.cursorText, '€'.repeat(682));
  assert.equal(receipt.diagnostics, undefined);
  assert.deepEqual(f.reports, [finished]);
});

test('reports preview as unavailable and sends no image', async () => {
  const watch = 'a'.repeat(32);
  const f = fixture({ action: 'wait', watch });
  await f.run();
  assert.deepEqual(f.messages[1], { ready: true, navigate: true, watch, previewUnavailable: true });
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
