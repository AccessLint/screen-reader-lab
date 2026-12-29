import { setTimeout as delay } from 'node:timers/promises';

export const lifetimeMs = 540_000;

export async function openConnection(lease, stop) {
  const remaining = Math.min(lifetimeMs, lease.expiresAt - Date.now());
  if (!Number.isSafeInteger(remaining) || remaining <= 0) {
    throw new Error('Expired lease.');
  }
  stop.throwIfAborted();
  const deadline = AbortSignal.any([stop, AbortSignal.timeout(remaining)]);
  if (lease.openTunnel) {
    const tunnel = await lease.openTunnel(deadline);
    const signal = AbortSignal.any([deadline, tunnel.signal]);
    return { signal, pollSignal: signal, tunnel };
  }
  const pollSignal = AbortSignal.any([stop, AbortSignal.timeout(remaining + 5000)]);
  return { signal: deadline, pollSignal };
}

export async function serve(lease, adapter, { signal, pollSignal }, pause = delay) {
  const { signal: sessionSignal = signal, features, onWait, parse, run } = adapter;
  const receipts = new Map();
  let message = { ready: true };
  for (;;) {
    pollSignal.throwIfAborted();
    if (sessionSignal.aborted && !message.receipt) {
      throw new Error('Session ended.');
    }
    const next = await lease.poll({ ...message, ...features }, pollSignal);
    pollSignal.throwIfAborted();
    if (message.receipt?.outcome === 'interrupted') {
      throw new Error('Session interrupted.');
    }
    sessionSignal.throwIfAborted();
    if (next.action === 'close' || Date.now() >= lease.expiresAt) {
      return;
    }
    if (next.action === 'wait') {
      const started = performance.now();
      message = { ready: true };
      await onWait?.(next, message, signal);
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
    const parsed = parse(command);
    const key = JSON.stringify(parsed);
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
    sessionSignal.throwIfAborted();
    const timeout = parsed.kind === 'navigate' ? 45_000 : 12_000;
    const deadline = AbortSignal.any([signal, sessionSignal, AbortSignal.timeout(timeout)]);
    const receipt = await run({ id: commandId, command: parsed }, { signal: deadline }).catch(
      () => ({ outcome: 'interrupted', dispatch: 'unknown' }),
    );
    message = { ready: true, commandId, receipt };
    receipts.set(commandId, { key, message });
  }
}
