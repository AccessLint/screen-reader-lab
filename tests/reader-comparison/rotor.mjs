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

async function run(verify) {
  const checkPage = async () => {
    const [, focus, label] = await verify();
    assert.equal(label, 'Show details');
    return focus;
  };
  assert.equal(await checkPage(), 'summary');
  assert.match((await observe('start')).item, /order summary/i);
  let tracked = 0;
  async function open() {
    assert.equal(windowId(), 0);
    const result = await observe('open', () =>
      voiceOver.perform(voiceOver.keyboardCommands.openWebItemRotor, options),
    );
    assert.ok(result.id > 0, 'No rotor window');
    tracked = result.id;
    return result;
  }
  async function key(name) {
    assert.ok(tracked > 0);
    assert.equal(windowId(), tracked);
    const result = await observe(name, () => voiceOver.press(name, options));
    if (name === 'Escape' || name === 'Enter') tracked = 0;
    assert.equal(result.id, tracked);
    return result;
  }
  try {
    await open();
    await key('ArrowRight');
    await key('ArrowLeft');
    const cancel = await key('Escape');
    assert.match(cancel.item, /order summary/i);
    await checkPage();
    report({ cancel: 'verified' });
    let list = await open();
    for (let i = 0; i < 10 && !/headings/i.test(list.speech); i++) list = await key('ArrowRight');
    assert.match(list.speech, /headings/i);
    let target = list;
    for (let i = 0; i < 3 && !/shipping options/i.test(target.speech); i++)
      target = await key('ArrowDown');
    assert.match(target.speech, /shipping options/i);
    await key('ArrowUp');
    target = await key('ArrowDown');
    assert.match(target.speech, /shipping options/i);
    const select = await key('Enter');
    assert.match(select.item, /shipping options/i);
    assert.match(select.item, /heading/i);
    const focus = await checkPage();
    report({ selection: 'verified', focus, pageInput: 'none' });
  } finally {
    if (tracked && windowId() === tracked) await key('Escape');
  }
}

const data = {};
try {
  await voiceOver.start({ restoreUserScreenReader: false });
  try {
    await safari(url, data, run);
  } finally {
    await voiceOver.stop();
    report(data);
  }
} finally {
  server.close();
  server.closeAllConnections();
}
