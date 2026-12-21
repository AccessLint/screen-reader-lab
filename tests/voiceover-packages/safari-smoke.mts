import assert from 'node:assert/strict';
import * as voiceover from '@accesslint/voiceover';
import { withSafariFixture } from './safari-fixture.ts';

const fixture = `<!doctype html>
  <html lang="en">
    <title>Shipping desk</title>
    <h1 tabindex="-1" autofocus>Parcel tracking</h1>
    <button type="button" onclick="this.textContent = 'Parcel tracked'">Track parcel</button>
  </html>`;

type SDK = Pick<typeof voiceover, 'openVoiceOver'>;
type Report = (event: Record<string, unknown>) => void;
type Step = <T>(phase: string, run: () => Promise<T>) => Promise<T>;

function isHeading(cursor: string) {
  return cursor.includes('Parcel tracking') && /\bheading\b/i.test(cursor);
}

function assertButton(cursor: string | null | undefined, name: string) {
  const text = cursor
    ?.trim()
    .replace(/[,\s]+/g, ' ')
    .toLowerCase();
  const label = name.toLowerCase();
  assert.ok(
    text === `${label} button` || text === `button ${label}`,
    `Expected the ${name} button.`,
  );
}

async function exercise(session: voiceover.VoiceOverSession, signal: AbortSignal, step: Step) {
  async function send(
    id: string,
    command: Parameters<voiceover.VoiceOverSession['run']>[0]['command'],
  ) {
    const receipt = await session.run({ id, command }, { signal });
    if (receipt.outcome !== 'completed' && receipt.outcome !== 'observed') {
      const reason = 'reason' in receipt ? receipt.reason : receipt.outcome;
      throw new Error(`${id} ${receipt.outcome} (${receipt.dispatch}): ${reason}`);
    }
    assert.equal(receipt.dispatch, 'sent');

    return receipt;
  }

  async function read(id: string) {
    const receipt = await send(id, { kind: 'read' });
    assert.equal(receipt.outcome, 'completed');
    assert.equal(receipt.source, 'cursor-text');
    assert.equal(receipt.speech, receipt.cursorText);

    return receipt.cursorText ?? '';
  }

  async function act(action: 'open' | 'next-list' | 'cancel' | 'vo-activate') {
    const receipt = await send(
      action,
      action === 'vo-activate'
        ? { kind: 'act', action, observationMs: 1500 }
        : { kind: 'rotor', action },
    );
    assert.equal(receipt.outcome, 'observed');
    assert.ok('actionStatus' in receipt && 'source' in receipt);
    assert.equal(receipt.source, 'action-sample');
    assert.equal(receipt.actionStatus, 'sent');
    assert.equal(receipt.action, action);
    if (action !== 'vo-activate') {
      assert.equal(receipt.rotorOpen, action !== 'cancel');
    }

    return receipt;
  }

  await step('read heading in native Safari', async () => {
    assert.equal((await session.window({ signal })).bundleId, 'com.apple.Safari');
    assert.ok(isHeading(await read('start')), 'Expected the Parcel tracking heading.');
  });

  await step('move to button', async () => {
    const button = await send('button', { kind: 'move', direction: 'forward' });
    assert.equal(button.outcome, 'completed');
    assert.equal(button.source, 'move-announcement');
    assert.equal(button.cursorProgress, 'changed');
    assert.equal(button.cursorProgressSource, 'cursor-sample');
    assertButton(button.cursorText, 'Track parcel');
    assertButton(await read('confirm button'), 'Track parcel');
  });

  await step('inspect rotor', async () => {
    const open = await act('open');
    const list = await act('next-list');
    await act('cancel');
    assert.ok(
      open.lastPhrase?.trim() || list.lastPhrase?.trim(),
      'Expected a fresh rotor announcement.',
    );
    assertButton(await read('before activation'), 'Track parcel');
  });

  await step('activate button', async () => {
    const activation = await act('vo-activate');
    assertButton(activation.baseline?.voiceOverCursor, 'Track parcel');
    assertButton(activation.after?.voiceOverCursor, 'Parcel tracked');
  });

  await step('read changed button', async () => {
    assertButton(await read('after activation'), 'Parcel tracked');
    signal.throwIfAborted();
  });
}

function verifyCleanup(cleanup: voiceover.VoiceOverCleanup, started: boolean, report: Report) {
  const { status, browser, voiceover } = cleanup;
  report({ phase: 'cleanup', status, browser, voiceover });
  if (
    status !== 'verified' ||
    voiceover !== 'unchanged' ||
    (browser !== 'closed' && (started || browser !== 'not-launched'))
  ) {
    throw new Error(`Unverified cleanup (${status}, ${browser}, ${voiceover}): ${cleanup.reason}`);
  }
}

export async function runSafariSmoke(
  sdk: SDK,
  signal: AbortSignal,
  report: Report,
  verifyPreview?: (session: voiceover.VoiceOverSession) => Promise<void>,
) {
  async function step<T>(phase: string, run: () => Promise<T>) {
    const start = performance.now();
    try {
      const result = await run();
      report({ phase, ms: Math.round(performance.now() - start), outcome: 'passed' });

      return result;
    } catch (error) {
      report({ phase, ms: Math.round(performance.now() - start), outcome: 'failed' });
      throw error;
    }
  }

  await withSafariFixture(async (url) => {
    let session: voiceover.VoiceOverSession | undefined;
    const failures: unknown[] = [];
    try {
      session = await step('Safari WebDriver session', () =>
        sdk.openVoiceOver(new URL(url), { signal }),
      );
      await exercise(session, signal, step);
      await verifyPreview?.(session);
    } catch (error) {
      failures.push(error);
    }

    try {
      if (session) {
        const opened = session;
        await step('close Safari', async () => verifyCleanup(await opened.close(), true, report));
      } else if (failures[0] instanceof voiceover.VoiceOverStartupError) {
        verifyCleanup(failures[0].cleanup, false, report);
      }
    } catch (error) {
      failures.push(error);
    }

    if (failures.length === 1) {
      throw failures[0];
    }

    if (failures.length > 1) {
      throw new AggregateError(failures, 'Safari smoke test and cleanup both failed.');
    }
  }, fixture);
}

if (import.meta.main) {
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Use the manual GitHub Actions workflow.');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.argv.length, 2);
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(180_000)]);
  await runSafariSmoke(voiceover, signal, (event) => console.log(JSON.stringify(event)));
}
