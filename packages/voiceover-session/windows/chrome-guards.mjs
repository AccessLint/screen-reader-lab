import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runSession } from '../nvda.mjs';
import { previewRelay } from '../test/preview-relay.mjs';

test('editable targets block heading input and Chrome cannot receive a passed-through H', async (t) => {
  const { chromium } = await import('playwright-core');
  const relay = await previewRelay(Buffer.from('<body tabindex="0" role="textbox"><h1>Title</h1></body>'));
  t.after(() => relay.close());
  const signal = AbortSignal.timeout(30000);
  let browser;
  let dispatches = 0;
  let blocked = 0;
  let interrupted = false;
  let result;
  const lease = await relay.claim(signal, {
    async poll({ receipt }) {
      const page = browser.contexts()[0].pages()[0];
      if (receipt?.outcome === 'blocked') {
        assert.equal(dispatches, 0);
        assert.equal(receipt.dispatch, 'not-sent');
        blocked++;
        if (blocked === 1) {
          await page.evaluate(() => {
            document.body.removeAttribute('role');
            document.body.contentEditable = 'true';
          });
        } else {
          await page.evaluate(() => {
            document.body.contentEditable = 'false';
            window.addEventListener('keydown', () => { document.title = 'leaked'; });
          });
        }
      } else if (receipt) {
        assert.deepEqual(receipt, { outcome: 'interrupted', dispatch: 'unknown' });
        assert.notEqual(await page.title(), 'leaked');
        interrupted = true;
        return { action: 'close' };
      }
      return { action: 'command', commandId: String(blocked), command: { kind: 'heading', direction: 'next' } };
    },
    finish(payload) { result = payload; },
  });
  await assert.rejects(runSession(lease, signal, {
    async launch() {
      browser = await chromium.launch({ channel: 'chrome' });
      return browser;
    },
    desktop: {
      async attach(instance) {
        const cdp = await instance.newBrowserCDPSession();
        const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
        assert.ok(processInfo.some(({ type, id }) => type === 'browser' && id > 0));
        await cdp.detach();
      },
      check() {}, verifyEmpty() {}, close() {},
    },
    reader: {
      start() {}, stop() {}, press() {}, clearSpokenPhraseLog() {},
      async nextHeading() {
        dispatches++;
        await browser.contexts()[0].pages()[0].keyboard.press('h');
      },
      spokenPhraseLog: () => ['unconfirmed'],
    },
    pause: async () => {},
  }));
  assert.equal(blocked, 2);
  assert.equal(dispatches, 1);
  assert.ok(interrupted);
  assert.equal(result.failed, true);
  assert.equal(result.cleanup.status, 'verified');
});
