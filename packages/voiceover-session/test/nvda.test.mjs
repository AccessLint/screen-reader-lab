import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { claimNvdaSession, claimSession } from '../api.mjs';
import { parse, runSession } from '../nvda.mjs';
import { runnerBudget } from '../windows/worker.mjs';
import { previewRelay } from './preview-relay.mjs';

test('rejects mixed targets, other readers and invalid tunnel paths before connecting', async () => {
  const signal = AbortSignal.timeout(5000);
  const payload = {
    reader: 'nvda', browser: 'chrome', tunnel: { id: randomUUID(), path: '/' },
    token: randomUUID(), expires_at: Math.floor(Date.now() / 1000) + 120,
  };
  async function attempt(claim, changes) {
    const replies = [Response.json({ value: randomUUID() }), Response.json({ ...payload, ...changes })];
    return claim({
      REQUEST_ID: randomUUID(),
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://test.actions.githubusercontent.com/identity',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: randomUUID(),
    }, signal, { send: async () => replies.shift() });
  }
  for (const change of [
    { reader: 'voiceover' }, { reader: undefined }, { browser: 'safari' },
    { url: 'https://example.org' }, { tunnel: { ...payload.tunnel, path: '//other' } },
    { tunnel: undefined }, { tunnel: { ...payload.tunnel, id: 'bad' } },
  ]) {
    await assert.rejects(attempt(claimNvdaSession, change), /Expected an NVDA|Unexpected screen reader|Invalid session target/);
  }
  await assert.rejects(attempt(claimSession, {}), /Unexpected screen reader/);
  await assert.rejects(attempt(claimSession, { reader: 'voiceover' }), /Unexpected browser/);
});

test('rejects arbitrary keys, extra fields and commands for other readers', () => {
  for (const command of [
    { kind: 'act', action: 'vo-activate' }, { kind: 'tab', key: 'Enter' },
    { kind: 'heading', direction: 'forward' }, { kind: 'navigate' }, null,
  ]) assert.throws(() => parse(command), /Unsupported/);
});

test('claim, relay, poll and finish use a single scoped session', async (t) => {
  const relay = await previewRelay(Buffer.from('<h1>Test</h1>'));
  t.after(() => relay.close());
  const signal = AbortSignal.timeout(5000);
  let finished;
  const lease = await relay.claim(signal, {
    poll: () => ({ action: 'close' }),
    finish: (message) => { finished = message; },
  });
  assert.equal(lease.reader, 'nvda');
  assert.equal(lease.browser, 'chrome');
  const tunnel = await lease.openTunnel(signal);
  t.after(() => tunnel.close());
  assert.equal(await (await fetch(tunnel.url)).text(), '<h1>Test</h1>');
  assert.ok(tunnel.loaded);
  assert.deepEqual(await lease.poll({ ready: true }, signal), { action: 'close' });
  tunnel.close();
  assert.ok(tunnel.signal.aborted);
  await lease.finish({ failed: false });
  assert.deepEqual(finished, { failed: false });
});

test('the interactive workflow requires an first developer dispatch on the pinned Windows runner', () => {
  const now = Date.now();
  const startedAt = Math.floor(now / 1000) - 15;
  const env = {
    GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows', RUNNER_ARCH: 'X64',
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_ACTOR: 'developer', GITHUB_ACTOR_ID: '123', GITHUB_RUN_ATTEMPT: '1',
    WORKFLOW_REPOSITORY: 'AccessLint/screen-reader-lab', WORKFLOW_SHA: 'b'.repeat(40), JOB_STARTED_AT: String(startedAt),
  };
  assert.equal(runnerBudget(env, now), startedAt * 1000 + 540000 - now);
  for (const overrides of [
    { GITHUB_ACTIONS: 'false' }, { GITHUB_EVENT_NAME: 'push' }, { GITHUB_RUN_ATTEMPT: '2' },
    { GITHUB_ACTOR: 'app[bot]' }, { GITHUB_ACTOR_ID: '' }, { RUNNER_ENVIRONMENT: 'self-hosted' }, { RUNNER_OS: 'macOS' },
    { RUNNER_ARCH: 'ARM64' }, { WORKFLOW_REPOSITORY: 'user/repo' }, { WORKFLOW_SHA: 'main' },
    { JOB_STARTED_AT: '0' }, { JOB_STARTED_AT: String(startedAt + 100) },
  ]) assert.throws(() => runnerBudget({ ...env, ...overrides }, now), /Unsupported/);
});

for (const failure of [
  'lost focus', 'disconnected', 'cleanup', 'conflicting retry', 'silent',
  'wrong window', 'process left', 'cancelled input', 'wrong location',
]) {
  test('session handles ' + failure, async () => {
    const stop = new AbortController();
    const cable = new AbortController();
    const calls = [];
    let result;
    let checks = 0;
    let receiptReturned = false;
    const url = new URL('http://127.0.0.1:1234/demo');
    const page = {
      once() {}, on() {}, addInitScript() {}, context: () => ({ on() {}, route() {}, pages: () => [page] }),
      goto: async () => ({ ok: () => true }), bringToFront() {}, url: () => failure === 'wrong location' && checks > 3 ? 'about:blank' : url.href,
      evaluate: async () => ({ focused: failure !== 'lost focus', heading: true, focus: '' }),
    };
    const reader = {
      start() {}, stop() { calls.push('stop'); }, clearSpokenPhraseLog() {},
      press(key) {
        calls.push(key);
        if (failure === 'cancelled input' && key === 'Tab') {
          stop.abort();
          return new Promise(() => {});
        }
      },
      spokenPhraseLog: () => failure === 'wrong location' ? ['Private text'] : [],
    };
    const lease = {
      reader: 'nvda', browser: 'chrome', expiresAt: Date.now() + 5000,
      openTunnel: () => ({ url, loaded: true, signal: cable.signal, close: () => cable.abort() }),
      async poll({ receipt }) {
        if (failure === 'disconnected') cable.abort();
        if (receipt) {
          receiptReturned = true;
          if (failure === 'wrong location' || failure === 'wrong window') {
            assert.deepEqual(receipt, { outcome: 'interrupted', dispatch: 'unknown' });
            return { action: 'close' };
          }
          assert.equal(receipt.speech, null);
          assert.equal(receipt.outcome, 'completed');
          if (failure !== 'conflicting retry') return { action: 'close' };
        }
        return { action: 'command', commandId: 'one', command: { kind: receipt ? 'read' : 'tab' } };
      },
      finish(message) { result = message; },
    };
    const run = runSession(lease, stop.signal, {
      reader, pause: async () => {},
      desktop: {
        attach() {}, close() {},
        check() {
          checks++;
          if (failure === 'wrong window' && checks === 3) throw new Error('Wrong process');
        },
        verifyEmpty(mode) {
          if (mode === 'cleanup' && failure === 'process left') throw new Error('Desktop busy');
        },
      },
      launch: async () => ({
        once() {}, newPage: async () => page, isConnected: () => failure === 'cleanup',
        close() { calls.push('close'); },
      }),
    });
    if (failure === 'silent') await run;
    else await assert.rejects(run);
    assert.equal(result.failed, failure !== 'silent');
    assert.equal(result.cleanup.status, ['cleanup', 'process left'].includes(failure) ? 'unverified' : 'verified');
    assert.deepEqual(calls.slice(-2), ['close', 'stop']);
    assert.equal(calls.includes('Tab'), !['lost focus', 'disconnected', 'wrong window'].includes(failure));
    assert.ok(cable.signal.aborted);
    if (['wrong location', 'wrong window'].includes(failure)) assert.ok(receiptReturned);
  });
}
