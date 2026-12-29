import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { nvda } from '@guidepup/guidepup';
import { chromium } from 'playwright-core';
import { runSession } from '../../packages/voiceover-session/nvda.mjs';
import { previewRelay } from '../../packages/voiceover-session/test/preview-relay.mjs';

assert.equal(process.platform, 'win32');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const relay = await previewRelay(await readFile(new URL('./reading-list.html', import.meta.url)));
const heading = { kind: 'heading', direction: 'next' };
const tab = { kind: 'tab' };
const toggle = { kind: 'toggle' };
const steps = [
  ['first', heading, /Reading list, heading, level 1/i],
  ['second', heading, /Preferences, heading, level 2/i],
  ['third', heading, /Reader, heading, level 2/i],
  ['back', { kind: 'heading', direction: 'previous' }, /Preferences, heading, level 2/i],
  ['checkbox', tab, /Show finished books, check box, not checked/i, 'finished', false],
  ['change', toggle, /^checked$/i, 'finished', true],
  ['change', toggle, /^checked$/i, 'finished', true],
  ['name', tab, /Name, edit, blank/i, 'name'],
  ['guard', heading],
  ['focus', { kind: 'read' }, /Name, edit/i, 'name'],
];
let index = 0;
let browser;
let finished;
const lease = {
  reader: 'nvda',
  browser: 'chrome',
  expiresAt: Date.now() + 120000,
  openTunnel: relay.openTunnel,
  async poll({ ready, commandId, receipt, preview, navigate }) {
    assert.ok(ready && !navigate && !preview);
    if (index) {
      const [id, , expected, focus, checked] = steps[index - 1];
      console.log(JSON.stringify({ commandId, receipt }));
      assert.equal(commandId, id);
      if (expected) {
        assert.equal(receipt.outcome, 'observed');
        assert.match(receipt.speech, expected);
        if (focus) assert.equal(receipt.focus, focus);
        assert.equal(receipt.checked, checked);
      } else {
        assert.deepEqual(receipt, { outcome: 'blocked', dispatch: 'not-sent' });
      }
    }
    if (index === steps.length) {
      const page = browser.contexts()[0].pages()[0];
      assert.equal(await page.locator('#name:focus').inputValue(), '');
      assert.equal(await page.locator('#finished').isChecked(), true);
      return { action: 'close' };
    }
    const [id, command] = steps[index++];
    return { action: 'command', commandId: id, command };
  },
  async finish(result) {
    finished = result;
  },
};

try {
  await runSession(lease, AbortSignal.timeout(120000), {
    reader: nvda,
    async launch() {
      browser = await chromium.launch({
        channel: 'chrome', headless: false, args: ['--force-renderer-accessibility'],
      });
      console.log('Chrome', browser.version());
      return browser;
    },
  });
  assert.equal(index, steps.length);
  assert.ok(relay.requests.includes('/reading-list'));
  assert.deepEqual(finished, {
    failed: false, cleanup: { status: 'verified', browser: 'closed', nvda: 'stopped' },
  });
} finally {
  relay.close();
}
