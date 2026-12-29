import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { claimNvdaSession, claimSession } from '../api.mjs';
import { parse, runSession } from '../nvda.mjs';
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
    await assert.rejects(attempt(claimNvdaSession, change), /Expected an NVDA/);
  }
  await assert.rejects(attempt(claimSession, {}), /Unexpected screen reader/);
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

for (const failure of ['lost focus', 'disconnected', 'cleanup', 'conflicting retry', 'silent']) {
  test('session handles ' + failure, async () => {
    const stop = new AbortController();
    const cable = new AbortController();
    const calls = [];
    let result;
    const url = new URL('http://127.0.0.1:1234/demo');
    const page = {
      once() {}, on() {}, context: () => ({ on() {}, route() {}, pages: () => [page] }),
      goto: async () => ({ ok: () => true }), bringToFront() {}, url: () => url.href,
      evaluate: async () => ({ focused: failure !== 'lost focus', heading: true, focus: '' }),
    };
    const reader = {
      start() {}, stop() { calls.push('stop'); }, clearSpokenPhraseLog() {},
      press(key) { calls.push(key); }, spokenPhraseLog: () => [],
    };
    const lease = {
      reader: 'nvda', browser: 'chrome', expiresAt: Date.now() + 5000,
      openTunnel: () => ({ url, loaded: true, signal: cable.signal, close: () => cable.abort() }),
      async poll({ receipt }) {
        if (failure === 'disconnected') cable.abort();
        if (receipt) {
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
      launch: async () => ({
        once() {}, newPage: async () => page, isConnected: () => failure === 'cleanup',
        close() { calls.push('close'); },
      }),
    });
    if (failure === 'silent') await run;
    else await assert.rejects(run);
    assert.equal(result.failed, failure !== 'silent');
    assert.equal(result.cleanup.status, failure === 'cleanup' ? 'unverified' : 'verified');
    assert.deepEqual(calls.slice(-2), ['close', 'stop']);
    assert.equal(calls.includes('Tab'), !['lost focus', 'disconnected'].includes(failure));
    assert.ok(cable.signal.aborted);
  });
}
