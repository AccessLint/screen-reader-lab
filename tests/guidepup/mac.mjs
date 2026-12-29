import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runSession } from '../../packages/voiceover-session/session.mjs';
import { previewRelay } from '../../packages/voiceover-session/test/preview-relay.mjs';

assert.equal(process.platform, 'darwin');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const relay = await previewRelay(await readFile(new URL('./disclosure.html', import.meta.url)), 'voiceover');
const signal = AbortSignal.timeout(120000);
const activate = { kind: 'act', action: 'vo-activate' };
const steps = [
  ['start', { kind: 'read' }],
  ['button', { kind: 'move', direction: 'forward' }],
  ['activate', activate],
  ['activate', activate],
  ['after', { kind: 'read' }],
  ['rotor', { kind: 'rotor', action: 'open' }],
  ['dismiss', { kind: 'rotor', action: 'cancel' }],
];
let index = 0;
let finished;
let captured = false;
const receipts = [];
const worker = {
  async poll({ ready, navigate, commandId, receipt, frame, watch, preview }) {
    assert.ok(ready && !navigate);
    if (receipt) {
      console.log(JSON.stringify({ commandId, receipt }));
      receipts.push({ commandId, receipt });
    }
    if (watch) {
      captured = typeof frame === 'string' && frame.startsWith('/9j/');
      console.log('Verified Safari preview', captured);
    }
    if (index === steps.length) return { action: 'close' };
    if (commandId === 'rotor' && receipt.rotorOpen && preview) {
      return { action: 'wait', watch: 'a'.repeat(32) };
    }
    const [id, command] = steps[index++];
    return { action: 'command', commandId: id, command };
  },
  async finish(result) {
    finished = result;
    console.log('Session closed', result);
  },
};

try {
  const lease = await relay.claim(signal, worker);
  await runSession(lease, signal, { onError: error => console.error(error.message) });
  assert.deepEqual(receipts.map(entry => entry.commandId), steps.map(([id]) => id));
  const [start, button, activated, replay, after, rotor, dismissed] = receipts.map(entry => entry.receipt);
  assert.match(start.cursorText, /Reading list/i);
  assert.match(button.cursorText, /Show books/i);
  assert.match(button.speech, /Show books/i);
  assert.equal(activated.actionStatus, 'sent');
  assert.match(activated.speech, /List expanded/i);
  assert.deepEqual(replay, activated);
  assert.match(after.cursorText, /Hide books/i);
  assert.deepEqual(relay.requests.filter(path => ['/opened', '/closed'].includes(path)), ['/opened']);
  assert.equal(rotor.rotorOpen, true);
  assert.ok(captured);
  assert.equal(dismissed.rotorOpen, false);
  assert.deepEqual(finished, {
    failed: false, cleanup: { status: 'verified', browser: 'closed', voiceover: 'unchanged' },
  });
} finally {
  relay.close();
}
