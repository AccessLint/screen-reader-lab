import { setTimeout as delay } from 'node:timers/promises';
import { claimSession } from './api.mjs';
import { captureFrame, hasPreviewAccess, validSafariWindow } from './preview.mjs';
import { approvedPage, pageApproval } from './target.mjs';

const interrupted = { outcome: 'interrupted', dispatch: 'unknown' };
const notLaunched = { status: 'verified', browser: 'not-launched', voiceover: 'unchanged' };
const lifetimeMs = 540_000;
const rotorBlockReasons = [
  'Move to an item on the web page first.',
  'Dismiss the existing menu first.',
  'Select an item or cancel the open rotor first.',
  'Open the rotor first.',
  'The rotor is no longer open.',
];

function boundedText(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const bytes = Buffer.from(value.slice(0, 2048).replace(/\p{Cc}/gu, ' '));
  let end = Math.min(bytes.length, 2048);
  while ((bytes[end] & 0xc0) === 0x80) {
    end--;
  }
  return bytes.toString('utf8', 0, end);
}

function commandReceipt(reply, command, approvedUrl) {
  const {
    outcome,
    dispatch,
    source,
    actionStatus,
    rotorOpen,
    cursorProgress,
    cursorProgressSource,
  } = reply;
  if (!['sent', 'not-sent', 'unknown'].includes(dispatch)) {
    return interrupted;
  }
  if (command.kind === 'rotor' && outcome === 'blocked' && dispatch === 'not-sent') {
    const reason = reply.reason ?? reply.message;
    if (rotorBlockReasons.includes(reason)) {
      return { outcome, dispatch, reason };
    }
  }
  if (outcome === 'blocked' || outcome === 'interrupted') {
    return { outcome, dispatch, reason: 'The action could not be completed on the approved page.' };
  }
  if (
    !['observed', 'completed'].includes(outcome) ||
    !['cursor-text', 'move-announcement', 'action-sample'].includes(source)
  ) {
    return interrupted;
  }
  const navigation = command.kind === 'navigate';
  if (
    navigation &&
    (outcome !== 'completed' ||
      dispatch !== 'sent' ||
      source !== 'cursor-text' ||
      !approvedUrl ||
      reply.url !== approvedUrl)
  ) {
    return interrupted;
  }

  return {
    outcome,
    dispatch,
    source,
    ...(navigation && { url: approvedUrl }),
    speech: boundedText(reply.speech),
    cursorText: boundedText(reply.cursorText),
    lastPhrase: boundedText(reply.lastPhrase),
    ...(['changed', 'unknown'].includes(cursorProgress) && { cursorProgress }),
    ...(cursorProgressSource === 'cursor-sample' && { cursorProgressSource }),
    ...(source === 'action-sample' && {
      action: command.action,
      actionStatus: actionStatus === dispatch ? dispatch : 'unknown',
    }),
    ...(typeof rotorOpen === 'boolean' && { rotorOpen }),
  };
}

async function execute(session, commandId, command, approval, signal) {
  const timeout = command.kind === 'navigate' ? 45_000 : 12_000;
  const deadline = AbortSignal.any([signal, session.signal, AbortSignal.timeout(timeout)]);
  const reply = await session.run({ id: commandId, command }, { signal: deadline });
  return commandReceipt(reply, command, approval.hrefFor(commandId));
}

async function serve(lease, session, schema, approval, { signal, pollSignal, pause, previewAccess }) {
  const receipts = new Map();
  const navigate = session.capabilities.includes('navigate');
  let preview = previewAccess && typeof session.preview === 'function';
  let message = { ready: true };
  for (;;) {
    pollSignal.throwIfAborted();
    if (session.signal.aborted && !message.receipt) {
      throw new Error('Safari session ended.');
    }
    const next = await lease.poll({ ...message, navigate, preview }, pollSignal);
    pollSignal.throwIfAborted();
    if (message.receipt?.outcome === 'interrupted') {
      throw new Error('VoiceOver interrupted.');
    }
    session.signal.throwIfAborted();
    if (next.action === 'close' || Date.now() >= lease.expiresAt) {
      return;
    }
    if (next.action === 'wait') {
      const started = performance.now();
      message = { ready: true };
      if (typeof next.watch === 'string' && /^[a-f0-9]{32}$/.test(next.watch)) {
        const { frame, lostAccess } = preview ? await captureFrame(session, signal) : {};
        if (lostAccess) {
          preview = false;
        }
        message.watch = next.watch;
        if (frame) {
          message.frame = frame;
        } else {
          message.previewUnavailable = true;
        }
      }
      const remaining = 1000 - (performance.now() - started);
      if (remaining > 0) {
        await pause(remaining, undefined, { signal: pollSignal });
      }
      if (signal.aborted) {
        message = { ready: true };
      }
      continue;
    }

    const { commandId, command } = next;
    if (
      next.action !== 'command' ||
      typeof commandId !== 'string' ||
      !commandId.trim() ||
      Buffer.byteLength(commandId) > 256 ||
      /\p{Cc}/u.test(commandId)
    ) {
      throw new Error('Invalid worker instruction.');
    }
    const parsed = schema.safeParse(command);
    if (
      !parsed.success ||
      !['read', 'move', 'rotor', 'act', 'navigate'].includes(parsed.data.kind) ||
      (parsed.data.kind === 'navigate' && !navigate) ||
      (parsed.data.kind === 'act' && parsed.data.action !== 'vo-activate')
    ) {
      throw new Error('Unsupported VoiceOver command.');
    }

    const key = JSON.stringify(parsed.data);
    const previous = receipts.get(commandId);
    if (previous) {
      if (previous.key !== key) {
        throw new Error('Conflicting command ID.');
      }
      message = previous.message;
      continue;
    }
    if (receipts.size >= 256) {
      throw new Error('Command limit reached.');
    }

    signal.throwIfAborted();
    session.signal.throwIfAborted();
    const receipt = await execute(session, commandId, parsed.data, approval, signal).catch(
      () => interrupted,
    );
    message = { ready: true, commandId, receipt };
    receipts.set(commandId, { key, message });
  }
}

function cleanupReceipt(value, opened) {
  const browser =
    value?.browser === 'closed' || (!opened && value?.browser === 'not-launched')
      ? value.browser
      : 'unverified';
  const voiceover = value?.voiceover === 'unchanged' ? 'unchanged' : 'unverified';
  const verified =
    value?.status === 'verified' && browser !== 'unverified' && voiceover === 'unchanged';
  return { status: verified ? 'verified' : 'unverified', browser, voiceover };
}

export async function runSession(lease, stop, { sdk, resolve, pause = delay } = {}) {
  let session;
  let cleanup = notLaunched;
  let failed = true;
  try {
    const budget = Math.min(lifetimeMs, lease.expiresAt - Date.now());
    if (budget <= 0) {
      throw new Error('Lease expired.');
    }
    const signal = AbortSignal.any([stop, AbortSignal.timeout(budget)]);
    const pollSignal = AbortSignal.any([stop, AbortSignal.timeout(budget + 5000)]);
    const startup = AbortSignal.any([signal, AbortSignal.timeout(80_000)]);
    startup.throwIfAborted();
    sdk ??= await import('@accesslint/voiceover');
    const url = await approvedPage(lease.url, resolve);
    const approval = pageApproval(lease, resolve, url);
    const previewAccess = await hasPreviewAccess(sdk, startup);
    startup.throwIfAborted();
    cleanup = undefined;
    session = await sdk.openVoiceOver(url, {
      isolated: true,
      navigation: { approve: approval.check },
      idleMs: 330_000,
      lifetimeMs,
      signal: startup,
    });
    if (
      session.url !== approval.hrefFor() ||
      !validSafariWindow(await session.window({ signal: startup }))
    ) {
      throw new Error('Unexpected VoiceOver target.');
    }
    await serve(lease, session, sdk.appleEventsCommandSchema, approval, {
      signal,
      pollSignal,
      pause,
      previewAccess,
    });
    failed = false;
  } catch (error) {
    cleanup ??= error?.cleanup;
  } finally {
    if (session) {
      cleanup = await session.close().catch(() => undefined);
    }
    cleanup = cleanupReceipt(cleanup, Boolean(session));
    failed ||= cleanup.status !== 'verified';
    await lease.finish({ cleanup, failed });
  }
  if (failed) {
    throw new Error('VoiceOver session interrupted or cleanup unverified.');
  }
}

export function runnerBudget(env, now = Date.now()) {
  const startedAt = Number(env.JOB_STARTED_AT) * 1000;
  const remaining = startedAt + lifetimeMs - now;
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    env.RUNNER_OS !== 'macOS' ||
    env.RUNNER_ARCH !== 'ARM64' ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.WORKFLOW_REPOSITORY !== 'AccessLint/screen-reader-lab' ||
    env.GITHUB_RUN_ATTEMPT !== '1' ||
    !Number.isSafeInteger(startedAt) ||
    startedAt > now ||
    remaining <= 0
  ) {
    throw new Error('Unsupported or expired runner.');
  }

  return remaining;
}

async function main() {
  if (process.argv.length !== 2) {
    throw new Error('Unexpected arguments.');
  }
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(runnerBudget(process.env))]);
  const lease = await claimSession(process.env, signal);
  if (lease) {
    await runSession(lease, signal);
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    console.error('Interactive session failed. Check the AccessLint session status.');
    process.exitCode = 1;
  }
}
