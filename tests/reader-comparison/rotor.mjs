import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { safari } from './safari.mjs';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.platform, 'darwin');
const { voiceOver } = await import('@guidepup/guidepup');
const report = (data) => console.log('ROTOR ' + JSON.stringify(data));
const windowId = () =>
  Number(
    execFileSync(join(process.env.RUNNER_TEMP, 'rotor-window'), {
      encoding: 'utf8',
      timeout: 5000,
    }).trim(),
  );
const options = { capture: 'initial', retries: 1 };
const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Rotor demo</title>
<h1 id="summary" tabindex="-1" autofocus>Order summary</h1>
<button type="button">Show details</button>
<a href="#shipping">Delivery policy</a>
<h2 id="shipping" tabindex="-1">Shipping options</h2>
<p>Dispatch schedule</p>
<h2 id="tax">Tax estimate</h2>
<script>
const button = document.querySelector('button');
document.addEventListener('keydown', e => {
  if (['ArrowRight','ArrowDown','ArrowUp','ArrowLeft','Enter','Escape'].includes(e.key))
    button.textContent = 'Key reached page';
});
document.addEventListener('click', () => button.textContent = 'Click reached page');
</script></html>`;
const server = createServer((req, res) => {
  if (req.url === '/order/')
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end(page);
  else res.writeHead(404).end();
});
await once(server.listen(0, '127.0.0.1'), 'listening');
const url = 'http://127.0.0.1:' + server.address().port + '/order/';

async function observe(step, action) {
  const phrases = new Set();
  if (action) {
    await action();
    phrases.add(await voiceOver.lastSpokenPhrase());
  }
  let item;
  for (let i = 0; i < 3; i++) {
    await wait(180);
    const sample = await voiceOver.capture(async () => {}, options);
    item = sample.itemText;
    phrases.add(sample.spokenPhrase);
  }
  const id = windowId();
  const speech = [...phrases].filter(Boolean).join(' | ');
  report({ step, id, item: item.slice(0, 160), speech: speech.slice(0, 320) });
  return { id, item, speech };
}

async function run(verify, inspect, trial) {
  const [, focus, label] = await verify();
  assert.equal(focus, 'summary');
  assert.equal(label, 'Show details');
  assert.match((await observe('start')).item, /order summary/i);
  assert.equal(windowId(), 0);
  const named = () => voiceOver.perform(voiceOver.keyboardCommands.openWebItemRotor, options);
  const shortcut = () => voiceOver.press('Control+Option+u', options);
  const opened = await observe(trial.method, trial.method === 'named' ? named : shortcut);
  assert.ok(opened.id > 0, 'No rotor window');
  async function key(name) {
    assert.equal(windowId(), opened.id);
    const result = await observe(name, () => voiceOver.press(name, options));
    assert.equal(result.id, name === 'Escape' || name === 'Enter' ? 0 : opened.id);
    return result;
  }
  try {
    if (trial.action === 'cancel') {
      const right = await key('ArrowRight');
      const left = await key('ArrowLeft');
      assert.ok(right.speech && left.speech && right.speech !== left.speech);
      const cancel = await key('Escape');
      assert.match(cancel.item, /order summary/i);
    } else {
      let target = opened;
      for (
        let i = 0;
        i < 8 && !/shipping options|order summary|tax estimate/i.test(target.speech);
        i++
      )
        target = await key('ArrowRight');
      assert.match(target.speech, /shipping options|order summary|tax estimate/i);
      if (/tax estimate/i.test(target.speech)) target = await key('ArrowUp');
      if (/order summary/i.test(target.speech)) target = await key('ArrowDown');
      assert.match(target.speech, /shipping options/i);
      const next = await key('ArrowDown');
      assert.match(next.speech, /tax estimate/i);
      const previous = await key('ArrowUp');
      assert.match(previous.speech, /shipping options/i);
      const select = await key('Enter');
      assert.match(select.item, /shipping options/i);
      assert.match(select.item, /heading/i);
    }
    trial.cursor = 'verified';
    let state = await inspect();
    trial.initialPageFocus = state[0];
    if (!state[0]) {
      await wait(1500);
      state = await inspect();
    }
    trial.pageFocus = state[0];
    trial.active = state[1];
    trial.pageInput = state[2] === 'Show details' ? 'none' : state[2];
    assert.equal(trial.pageInput, 'none');
    assert.ok(trial.pageFocus, 'Document lost focus');
  } finally {
    if (windowId() === opened.id) await key('Escape');
  }
}

try {
  await voiceOver.start({ restoreUserScreenReader: false });
  try {
    for (const method of ['shortcut', 'named']) {
      for (const action of ['select', 'cancel']) {
        const trial = { method, action };
        report({ start: trial });
        try {
          await safari(url, trial, (verify, inspect) => run(verify, inspect, trial));
        } catch (error) {
          trial.error = error.message.slice(0, 200);
          process.exitCode = 1;
        }
        report(trial);
        if (trial.cleanup !== 'verified' || windowId() !== 0)
          throw new Error('Desktop cleanup unresolved');
      }
    }
  } finally {
    await voiceOver.stop();
  }
} finally {
  server.close();
  server.closeAllConnections();
}
