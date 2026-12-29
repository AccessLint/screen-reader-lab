import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { validSafariWindow } from './preview.mjs';

const once = { capture: 'initial', retries: 1, timeout: 2000 };
const blocked = { outcome: 'blocked', dispatch: 'not-sent' };

export async function withDeadline(signal, operation) {
  signal.throwIfAborted();
  const cancelled = Promise.withResolvers();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    return await Promise.race([operation(), cancelled.promise]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function webItem(target, signal) {
  try {
    await promisify(execFile)(
      fileURLToPath(new URL('./guidepup-web-item', import.meta.url)),
      [String(target.processId), String(target.windowId)],
      { signal, timeout: 3000 },
    );
    return true;
  } catch (error) {
    if (error.code === 2) return false;
    throw error;
  }
}

function text(value) {
  return value?.replace(/\s+/gu, ' ').trim() || null;
}

function dispatch(reader, command) {
  if (command.kind === 'act') return reader.act(once);
  switch (command.direction) {
    case 'forward':
      return reader.next(once);
    case 'backward':
      return reader.previous(once);
    case 'in':
      return reader.perform(reader.commanderCommands.START_INTERACTING_WITH_ITEM, once);
    case 'out':
      return reader.perform(reader.commanderCommands.STOP_INTERACTING_WITH_ITEM, once);
    default:
      throw new Error('Unsupported movement.');
  }
}

export function guidepupSession(session, reader, {
  target, verifyItem = webItem, pause = delay, now = () => performance.now(),
} = {}) {
  let rotorOpen = false;
  let lastPhrase;
  let pending = false;
  let uncertain = false;

  async function verify(signal) {
    signal.throwIfAborted();
    session.signal.throwIfAborted();
    const current = await session.window({ signal });
    signal.throwIfAborted();
    session.signal.throwIfAborted();
    target ??= current;
    if (!validSafariWindow(current) || current.processId !== target.processId ||
        current.windowId !== target.windowId) {
      throw new Error('Safari window changed.');
    }
  }

  async function sample(signal) {
    signal.throwIfAborted();
    const { itemText, spokenPhrase } = await reader.capture(async () => {}, once);
    signal.throwIfAborted();
    return { cursor: text(itemText), phrase: text(spokenPhrase) };
  }

  async function run(request, { signal }) {
    const { command } = request;
    if (command.kind === 'rotor' || command.kind === 'navigate') {
      const result = await session.run(request, { signal });
      if (typeof result.rotorOpen === 'boolean') rotorOpen = result.rotorOpen;
      if (result.reason === 'The rotor is no longer open.') rotorOpen = false;
      lastPhrase = text(result.lastPhrase) || lastPhrase;
      return result;
    }
    if (command.kind !== 'read' && (rotorOpen || pending)) return blocked;
    if (command.kind === 'act' && command.action !== 'vo-activate') return blocked;
    if (!['read', 'move', 'act'].includes(command.kind)) return blocked;

    await verify(signal);
    const previous = lastPhrase;
    let before = await sample(signal);
    if (command.kind === 'read' && !before.cursor) {
      await pause(500, undefined, { signal });
      before = await sample(signal);
    }
    await verify(signal);
    lastPhrase = before.phrase || previous;
    if (command.kind === 'read') {
      return {
        outcome: 'completed', dispatch: 'sent', source: 'cursor-text',
        cursorText: before.cursor, speech: before.cursor, lastPhrase: null,
      };
    }

    const activation = command.kind === 'act';
    if (activation && !await verifyItem(target, signal)) return blocked;
    signal.throwIfAborted();
    session.signal.throwIfAborted();
    const start = now();
    pending = true;
    await dispatch(reader, command);
    signal.throwIfAborted();
    session.signal.throwIfAborted();
    pending = false;

    const phrases = new Set();
    const observe = (phrase) => {
      if (!phrase) return;
      lastPhrase = phrase;
      if (phrase !== previous && phrase !== before.phrase) phrases.add(phrase);
    };
    observe(text(await reader.lastSpokenPhrase()));
    let cursor = text(await reader.itemText());
    if (activation) {
      while (now() - start < 1500) {
        await pause(Math.min(100, 1500 - (now() - start)), undefined, { signal });
        const after = await sample(signal);
        observe(after.phrase);
        cursor = after.cursor;
      }
    }
    await verify(signal);
    const changed = cursor !== null && before.cursor !== null && cursor !== before.cursor;
    const fresh = activation || changed ? [...phrases] : [];
    const observation = {
      cursorText: cursor,
      speech: fresh.join(' ') || null,
      lastPhrase: fresh.at(-1) ?? null,
      dispatch: 'sent',
    };
    if (activation) {
      return {
        ...observation, outcome: 'observed', source: 'action-sample',
        action: 'vo-activate', actionStatus: 'sent',
      };
    }
    return {
      ...observation, outcome: 'completed', source: 'move-announcement',
      cursorProgress: changed ? 'changed' : 'unknown',
      ...(changed && { cursorProgressSource: 'cursor-sample' }),
    };
  }

  return {
    get url() { return session.url; },
    signal: session.signal,
    capabilities: session.capabilities,
    async run(request, { signal }) {
      if (uncertain) return blocked;
      const deadline = AbortSignal.any([signal, session.signal]);
      try {
        return await withDeadline(deadline, () => run(request, { signal: deadline }));
      } catch (error) {
        uncertain ||= pending;
        throw error;
      }
    },
    window: session.window.bind(session),
    preview: session.preview?.bind(session),
    async close() {
      const cleanup = await session.close();
      return pending || uncertain ? { ...cleanup, status: 'unverified', voiceover: 'unverified' } : cleanup;
    },
  };
}
