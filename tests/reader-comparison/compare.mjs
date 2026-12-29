import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { fixture } from './fixture.mjs';
import { safari } from './safari.mjs';

const engine = process.env.ENGINE;
const initial = /order summary/i;
const correct = (text) => /show details/i.test(text) && /button/i.test(text);
const changed = (text) => /hide details/i.test(text) && /button/i.test(text);
const opened = /details opened/i;
const now = () => Math.round(performance.now());
const report = (data) => console.log('EVIDENCE ' + JSON.stringify({ engine, ...data }));
const summarize = (text) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
const checkHeading = (value) =>
  assert.ok(initial.test(value) && /heading/i.test(value), 'Unexpected starting cursor');
const checkButton = (value) => assert.ok(correct(value), 'Unexpected button');
const time = async (data, key, fn) => {
  const start = now();
  try {
    return await fn();
  } finally {
    data[key] = now() - start;
  }
};

async function native(url, data) {
  const { withVoiceOver } = await import('@accesslint/voiceover');
  const signal = AbortSignal.timeout(55000);
  let session;
  try {
    await withVoiceOver(
      url,
      async (current) => {
        session = current;
        const send = async (id, command) => {
          const result = await current.run({ id, command }, { signal });
          if (!['completed', 'observed'].includes(result.outcome) || result.dispatch !== 'sent') {
            throw new Error(
              id + ' ' + result.outcome + ' ' + result.dispatch + ' ' + result.reason,
            );
          }
          return result;
        };
        assert.equal(current.url, url);
        data.start = summarize((await send('start', { kind: 'read' })).cursorText);
        if (!data.start) {
          await wait(500);
          data.secondRead = summarize((await send('second-read', { kind: 'read' })).cursorText);
        }
        checkHeading(data.start || data.secondRead);
        const move = await time(data, 'moveMs', () =>
          send('next', { kind: 'move', direction: 'forward' }),
        );
        data.moved = summarize(move.cursorText);
        data.moveSpeech = summarize(move.speech);
        checkButton(data.moved);
        assert.equal(move.cursorProgress, 'changed');
        checkButton((await send('confirm', { kind: 'read' })).cursorText);
        assert.equal(current.url, url);
        const action = await time(data, 'actMs', () =>
          send('activate', { kind: 'act', action: 'vo-activate', observationMs: 1500 }),
        );
        data.before = summarize(action.baseline.phrase);
        data.phrases = [
          ...new Set((action.samples ?? [action.after]).map((x) => summarize(x.phrase))),
        ];
        data.after = summarize(action.after.voiceOverCursor);
        data.readback = summarize((await send('result', { kind: 'read' })).cursorText);
        assert.equal(current.url, url);
        assert.equal(action.actionStatus, 'sent');
      },
      { signal, isolated: true, navigation: 'exact-url' },
    );
  } catch (error) {
    data.cleanup = session?.status?.().cleanup?.status ?? error.cleanup?.status ?? 'unverified';
    throw error;
  }
  data.cleanup = session.status().cleanup.status;
}

async function guideMac(url, data, reader) {
  await safari(url, data, async (verify) => {
    const sample = async () => reader.capture(async () => {}, { capture: 'initial' });
    const state = await verify();
    data.startFocus = state[1];
    data.start = summarize((await sample()).itemText);
    if (!data.start) {
      await wait(500);
      data.secondRead = summarize((await sample()).itemText);
    }
    checkHeading(data.start || data.secondRead);
    await time(data, 'moveMs', () => reader.next({ capture: 'initial', retries: 1 }));
    data.moved = summarize(await reader.itemText());
    data.moveSpeech = summarize(await reader.lastSpokenPhrase());
    checkButton(data.moved);
    const before = await sample();
    checkButton(before.itemText);
    data.preSample = summarize(before.spokenPhrase);
    data.before = data.preSample || data.moveSpeech;
    data.controlFocus = (await verify())[1];
    assert.equal(data.controlFocus, 'details');
    await time(data, 'actMs', async () => {
      const start = now();
      await reader.act({ capture: 'initial', retries: 1 });
      const phrases = new Set();
      const observe = (phrase) => {
        const text = summarize(phrase);
        if (!text) return;
        phrases.add(text);
        if (opened.test(text)) data.firstStatusMs ??= now() - start;
      };
      observe(await reader.lastSpokenPhrase());
      data.after = summarize(await reader.itemText());
      data.samples = 1;
      while (now() - start < 1500) {
        await wait(Math.min(100, 1500 - (now() - start)));
        const sampled = await sample();
        observe(sampled.spokenPhrase);
        data.samples++;
      }
      data.phrases = [...phrases];
    });
    data.readback = summarize((await sample()).itemText);
    assert.equal((await verify())[2], 'Hide details');
  });
}

async function windows(url, data, reader) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    args: ['--force-renderer-accessibility'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    await page.bringToFront();
    await wait(1800);
    const verify = async () => {
      assert.equal(page.url(), url);
      assert.ok(await page.evaluate(() => document.hasFocus()));
      return page.evaluate(() => document.activeElement.id);
    };
    data.startFocus = await verify();
    const press = async (key) => {
      await reader.clearSpokenPhraseLog();
      await reader.press(key, { capture: true });
      return summarize((await reader.spokenPhraseLog()).join(' '));
    };
    data.start = await press('Control+Home');
    checkHeading(data.start);
    data.moveSpeech = await time(data, 'moveMs', () => press('Tab'));
    data.controlFocus = await verify();
    assert.equal(data.controlFocus, 'details');
    checkButton(data.moveSpeech);
    data.before = data.moveSpeech;
    data.phrases = [await time(data, 'actMs', () => press('Space'))];
    assert.equal(await verify(), 'details');
    assert.equal(await page.locator('button').textContent(), 'Hide details');
    await reader.clearSpokenPhraseLog();
    await reader.perform(reader.keyboardCommands.reportCurrentFocus, { capture: true });
    data.readback = summarize((await reader.spokenPhraseLog()).join(' '));
  } finally {
    await browser.close();
    data.cleanup = 'verified';
  }
}

async function compare() {
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.ok(['native', 'guidepup', 'nvda'].includes(engine));
  assert.equal(process.platform, engine === 'nvda' ? 'win32' : 'darwin');
  const { voiceOver, nvda } = await import('@guidepup/guidepup');
  const reader = engine === 'nvda' ? nvda : engine === 'guidepup' ? voiceOver : null;
  const test = engine === 'nvda' ? windows : reader ? guideMac : native;
  if (reader) {
    const start = now();
    await reader.start({ restoreUserScreenReader: false });
    report({ readerStartedMs: now() - start });
  }
  try {
    for (let trial = 1; trial <= 4; trial++) {
      const announce = trial !== 4;
      const page = await fixture(announce);
      const data = { trial, announce };
      try {
        await time(data, 'trialMs', () => test(page.url, data, reader));
      } catch (error) {
        data.error = summarize(error.message);
        data.cause = error.cause?.code;
      } finally {
        await page.close();
      }
      data.events = page.events;
      data.activatedOnce =
        page.events.filter((e) => e === 'opened').length === 1 && !page.events.includes('closed');
      data.freshStatus =
        !opened.test(data.before ?? '') && Boolean(data.phrases?.some((p) => opened.test(p)));
      data.newLabel = changed(data.readback ?? '');
      data.moveNamesControl = correct(data.moveSpeech ?? '');
      data.pass =
        !data.error &&
        data.activatedOnce &&
        data.events.includes(announce ? 'updated' : 'silent') &&
        data.moveNamesControl &&
        data.newLabel &&
        (announce ? data.freshStatus : data.phrases?.every((phrase) => !opened.test(phrase))) &&
        data.cleanup === 'verified';
      report(data);
      if (!data.pass) process.exitCode = 1;
      if (data.cleanup !== 'verified') break;
    }
  } finally {
    if (reader) await reader.stop();
    report({ finished: true });
  }
}

await compare();
