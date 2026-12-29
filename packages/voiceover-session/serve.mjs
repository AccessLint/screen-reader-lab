export async function serve(lease, {
  signal, pollSignal, sessionSignal, pause, features, onWait, parse, execute,
}) {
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
      await onWait?.(next, message);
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
    const receipt = await execute(commandId, parsed).catch(
      () => ({ outcome: 'interrupted', dispatch: 'unknown' }),
    );
    message = { ready: true, commandId, receipt };
    receipts.set(commandId, { key, message });
  }
}
