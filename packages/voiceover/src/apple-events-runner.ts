import { EventEmitter, once } from 'node:events';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as z from 'zod';
import {
  type ActResult,
  applicationIdSchema,
  type AppleEventsAction,
  type Observation,
  sampleSchema,
  type VoiceOverRotorCommand,
} from './commands';
import { runNative } from './desktop-helpers';
import type { createDesktopJournal } from './desktop-lock';
import { NavigationBlocked } from './safari-navigation';
import type { createSafariTarget } from './safari-target';
import {
  errorMessage,
  sameWindow,
  type VoiceOverCommand,
  type VoiceOverCommandReceipt,
  type VoiceOverDirection,
  type VoiceOverWindow,
} from './session';

export type RunnerOperation =
  | 'read'
  | 'scope'
  | VoiceOverDirection
  | (Extract<VoiceOverCommand, { kind: 'navigate' }> & { commandId: string });
type SafariNavigation = ReturnType<typeof createSafariTarget>['navigation'];
export type RunnerTarget =
  { kind: 'safari'; titleMarker: string | null } | { kind: 'application'; applicationId: string };

type RunnerReply = {
  speech?: string;
  observation?: { cursorText: string | null; lastPhrase: string | null };
  cursorProgress?: 'changed' | 'unknown';
  cursorProgressSource?: 'cursor-sample';
  target?: VoiceOverWindow;
};

export class ObserverCommandError extends Error {
  constructor(
    cause: unknown,
    readonly dispatch: VoiceOverCommandReceipt['dispatch'],
  ) {
    super(errorMessage(cause), { cause });
  }
}

const foregroundWindow = z.object({
  bundleId: applicationIdSchema,
  processId: z.int().positive(),
  windowTitle: z.string().min(1),
});
const isolatedWindow = foregroundWindow.extend({
  windowId: z.uint32().positive(),
  windowTitle: z.string(),
});

class FocusLost extends Error {}

const foregroundLost = 2;
const outsideWebArea = 3;
const missingRotor = 4;
const rotorWindow = z.int().positive().nullable();

function nativeExit(error: unknown, code: number) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function phraseMatchesCursor(
  phrase: string,
  cursorText: string | null,
  operation: RunnerOperation,
) {
  if (!cursorText) {
    return false;
  }

  const cursor = cursorText.toLowerCase();
  const spoken = phrase.trim().toLowerCase();
  if (operation === 'read' ? spoken === cursor : spoken.includes(cursor)) {
    return true;
  }

  const match = /^(?<role>(?:visited )?link|heading level \d+) (?<label>.+)$/s.exec(spoken);

  return match?.groups !== undefined && `${match.groups.label} ${match.groups.role}` === cursor;
}

function observerApp() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new Error('The Apple Events backend requires an Apple silicon Mac.');
  }
  const path = join(__dirname, '..', 'native', 'darwin-arm64', 'Screen Reader Lab observer.app');
  try {
    accessSync(join(path, 'Contents/MacOS/voiceover-observer'), constants.X_OK);
  } catch (cause) {
    throw new Error('The packaged VoiceOver observer is missing or cannot be executed.', { cause });
  }

  return path;
}

const observerReply = z.strictObject({ code: z.int(), output: z.string() });

async function runObserver(app: string, args: string[], signal?: AbortSignal, timeoutMs = 5000) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const directory = await mkdtemp(join(tmpdir(), 'voiceover-'));
  const reply = join(directory, 'reply');
  let pipe: Awaited<ReturnType<typeof open>> | undefined;
  try {
    if (args[args[0] === '--isolated' ? 1 : 0] === 'preview') {
      await runNative('/usr/bin/mkfifo', ['-m', '600', reply], stop);
      pipe = await open(reply, constants.O_RDWR | constants.O_NONBLOCK);
    } else {
      await writeFile(reply, '', { mode: 0o600 });
    }
    const launch = ['-n', '-g', '-a', app, '--stdout', reply, '--args', '--reply', ...args];
    const waitForExit = args[0] === 'wait-ready';
    if (waitForExit) {
      launch.unshift('-W');
    }
    await runNative('/usr/bin/open', launch, stop, waitForExit ? timeoutMs : undefined);
    const buffer = pipe && Buffer.alloc(65536);
    let data = '';
    for (;;) {
      stop.throwIfAborted();
      if (pipe && buffer) {
        try {
          const { bytesRead } = await pipe.read(buffer);
          data += buffer.toString('utf8', 0, bytesRead);
          if (data.length > 2_000_000) {
            throw new Error('The Safari preview was too large.');
          }

          if (bytesRead && !data.endsWith('\n')) {
            continue;
          }
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'EAGAIN')) {
            throw error;
          }
        }
      } else {
        data = await readFile(reply, 'utf8');
      }

      if (data.endsWith('\n')) {
        const { code, output } = observerReply.parse(JSON.parse(data));
        if (code !== 0) {
          throw Object.assign(new Error(output.trim()), { code });
        }

        return output;
      }

      if (waitForExit) {
        throw new Error('The observer exited without a complete readiness reply.');
      }
      await delay(20, undefined, { signal: stop });
    }
  } finally {
    await pipe?.close();
    await rm(directory, { recursive: true, force: true });
  }
}

type ObserverOptions = { prompt?: boolean; signal?: AbortSignal };

export const voiceOverPermissionSchema = z.enum([
  'automation',
  'accessibility',
  'voiceover-applescript',
  'screen-recording',
]);

export async function checkVoiceOverPermissions({
  preview = false,
  request,
  signal,
  waitReady = false,
}: {
  preview?: boolean;
  request?: z.infer<typeof voiceOverPermissionSchema>;
  signal?: AbortSignal;
  waitReady?: boolean;
} = {}) {
  if (waitReady && request !== undefined) {
    throw new Error('Waiting for VoiceOver readiness cannot request permissions.');
  }

  if (request === 'screen-recording' && !preview) {
    throw new Error('Screen Recording requires preview.');
  }

  const args = waitReady ? ['wait-ready'] : [preview ? 'permissions-preview' : 'permissions'];
  if (waitReady && preview) {
    args.push('--preview');
  }

  if (request !== undefined) {
    args.push(voiceOverPermissionSchema.parse(request));
  }

  const timeoutMs = waitReady ? 65_000 : request ? 120_000 : 10_000;
  const result = await runObserver(observerApp(), args, signal, timeoutMs);
  const next = voiceOverPermissionSchema.or(z.literal('verified')).parse(result);
  if (next === 'voiceover-applescript' && request === next) {
    await runNative('/usr/bin/open', ['-b', 'com.apple.VoiceOverUtility'], signal);
  }

  return next;
}

export async function verifyVoiceOverCursor({ signal }: { signal?: AbortSignal } = {}) {
  await runObserver(observerApp(), ['verify'], signal);
}

export async function authorizePreview({ prompt = true, signal }: ObserverOptions = {}) {
  await runObserver(
    observerApp(),
    [prompt ? 'authorize-preview' : 'preflight-preview'],
    signal,
    prompt ? 120_000 : 5000,
  );
}

export async function checkAppleEvents({ prompt = false, signal }: ObserverOptions = {}) {
  const observer = observerApp();
  await runObserver(
    observer,
    [prompt ? 'authorize' : 'preflight'],
    signal,
    prompt ? 120_000 : 5000,
  );

  return observer;
}

export function createAppleEventsRunner(
  observer: string,
  journal: Pick<
    ReturnType<typeof createDesktopJournal>,
    'recordInputPending' | 'recordInputComplete'
  >,
  focusLost: () => void,
  native = runObserver,
) {
  const events = new EventEmitter();
  let target: RunnerTarget | undefined;
  let window: VoiceOverWindow | undefined;
  let navigation: SafariNavigation;
  let active: Promise<RunnerReply | ActResult> | undefined;
  let rotor: { id: number; dismiss: () => Promise<void> } | undefined;

  function isolatedSafari() {
    return target?.kind === 'safari' && target.titleMarker === null;
  }

  function invoke(args: string[], signal?: AbortSignal) {
    return native(observer, isolatedSafari() ? ['--isolated', ...args] : args, signal);
  }

  function targetArguments(window: VoiceOverWindow) {
    const args = [String(window.processId), String(window.windowId ?? window.windowTitle)];
    if (target?.kind === 'application') {
      args.push(target.applicationId);
    }

    return args;
  }

  async function foreground(signal: AbortSignal): Promise<VoiceOverWindow> {
    try {
      const app = target?.kind === 'application' ? target.applicationId : undefined;
      const isolated = isolatedSafari();
      const args = app ? ['window', app] : [isolated ? 'window-isolated' : 'window'];
      const schema = isolated ? isolatedWindow : foregroundWindow;
      const candidate = schema.parse(JSON.parse(await native(observer, args, signal)));
      if (candidate.bundleId !== (app ?? 'com.apple.Safari')) {
        throw new FocusLost('The target application is no longer in front.');
      }

      return candidate;
    } catch (error) {
      if (nativeExit(error, foregroundLost)) {
        throw new FocusLost('The target window is no longer in front.');
      }
      throw error;
    }
  }

  async function match(title: string | null, signal: AbortSignal) {
    const deadline = performance.now() + 10_000;
    do {
      try {
        const candidate = await foreground(signal);
        if (title === null || candidate.windowTitle === title) {
          return candidate;
        }
      } catch (error) {
        if (!(error instanceof FocusLost)) {
          throw error;
        }
      }
      await delay(150, undefined, { signal });
    } while (performance.now() < deadline);
    throw new Error('Could not identify the Safari automation window in the foreground.');
  }

  async function verify(signal: AbortSignal) {
    let candidate = await foreground(signal);
    if (
      navigation &&
      !isolatedSafari() &&
      candidate.processId === window?.processId &&
      candidate.windowTitle !== window.windowTitle
    ) {
      await navigation.verify(signal);
      candidate = await foreground(signal);
    }

    if (!window || !sameWindow(window, candidate)) {
      throw new FocusLost('The foreground window changed.');
    }

    return candidate;
  }

  async function sample(targetArguments: string[], signal: AbortSignal) {
    const read = () => invoke(['sample', ...targetArguments], signal);
    const value = await read().catch(async (error) => {
      if (isolatedSafari() || !navigation || !nativeExit(error, foregroundLost)) {
        throw error;
      }
      await navigation.verify(signal);
      await verify(signal);

      return read();
    });

    return { ...sampleSchema.parse(JSON.parse(value)), timeMs: Date.now() };
  }

  function inputDelivery(signal: AbortSignal) {
    let status: VoiceOverCommandReceipt['dispatch'] = 'not-sent';

    return {
      get status() {
        return status;
      },
      async send(deliver: () => Promise<unknown>) {
        signal.throwIfAborted();
        journal.recordInputPending();
        status = 'unknown';
        try {
          await deliver();
        } catch (error) {
          if (nativeExit(error, missingRotor)) {
            rotor = undefined;
          }

          if (
            nativeExit(error, foregroundLost) ||
            nativeExit(error, outsideWebArea) ||
            nativeExit(error, missingRotor)
          ) {
            status = 'not-sent';
            if (!rotor) {
              journal.recordInputComplete();
            }
          }
          throw error;
        }
        status = 'sent';
        if (!rotor) {
          journal.recordInputComplete();
        }
      },
    };
  }

  async function sendRotor(
    action: VoiceOverRotorCommand['action'],
    targetArguments: string[],
    page: Pick<ReturnType<typeof createSafariTarget>, 'verify'>,
  ) {
    const send = async (operation: VoiceOverRotorCommand['action'], id: number) => {
      const reply = await invoke(['rotor', operation, ...targetArguments, String(id)]);

      return rotorWindow.parse(JSON.parse(reply));
    };
    const id = await send(action, rotor?.id ?? 0);
    if (id === null) {
      rotor = undefined;

      return;
    }
    rotor = {
      id,
      async dismiss() {
        await page.verify(AbortSignal.timeout(3000));
        try {
          if ((await send('cancel', id)) !== null) {
            throw new Error('The VoiceOver rotor remained open.');
          }
        } catch (error) {
          if (!nativeExit(error, missingRotor)) {
            throw error;
          }
        }
        journal.recordInputComplete();
      },
    };
  }

  async function act(
    command: AppleEventsAction | VoiceOverRotorCommand,
    signal: AbortSignal,
    page: Pick<ReturnType<typeof createSafariTarget>, 'prepareText' | 'verify'>,
  ): Promise<ActResult> {
    if (rotor && (command.kind !== 'rotor' || command.action === 'open')) {
      return {
        outcome: 'blocked',
        actionStatus: 'not-sent',
        message: 'Select an item or cancel the open rotor first.',
      };
    }

    if (!rotor && command.kind === 'rotor' && command.action !== 'open') {
      return { outcome: 'blocked', actionStatus: 'not-sent', message: 'Open the rotor first.' };
    }

    const input = inputDelivery(signal);
    try {
      await page.verify(signal);
      const target = await verify(signal);
      const args = targetArguments(target);
      const baseline = await sample(args, signal);
      await page.verify(signal);
      const send =
        command.kind === 'rotor'
          ? () => sendRotor(command.action, args, page)
          : command.action === 'vo-activate'
            ? () => invoke(['activate', ...args])
            : await page.prepareText(command.text, signal);
      if (!send) {
        return {
          outcome: 'blocked',
          actionStatus: input.status,
          message: 'Focus an editable non-password text field on the test page first.',
        };
      }

      if (command.kind === 'act' && command.action === 'type-test-text' && isolatedSafari()) {
        await verify(signal);
      }
      await input.send(send);
      const samples: Observation[] = [];
      const observationMs = command.kind === 'act' ? command.observationMs : undefined;
      const expectedPhrase = command.kind === 'act' ? command.expectedPhrase : undefined;
      const timed = observationMs !== undefined || expectedPhrase !== undefined;
      const deadline = performance.now() + (observationMs ?? 1000);
      let phraseWasAbsent =
        expectedPhrase !== undefined && !baseline.phrase.includes(expectedPhrase);
      let after: Observation;
      do {
        await delay(125, undefined, { signal });
        await page.verify(signal);
        after = await sample(args, signal);
        await verify(signal);
        samples.push(after);
        if (expectedPhrase !== undefined) {
          if (!after.phrase.includes(expectedPhrase)) {
            phraseWasAbsent = true;
          } else if (phraseWasAbsent) {
            break;
          }
        } else if (!timed && after.phrase && after.phrase !== baseline.phrase) {
          break;
        }
      } while (timed ? performance.now() < deadline : samples.length < 4);

      await page.verify(signal);

      return {
        outcome: 'observed',
        actionStatus: input.status,
        action: command.action,
        ...(command.kind === 'rotor' && { rotorOpen: !!rotor }),
        baseline,
        samples,
        after,
      };
    } catch (error) {
      if (error instanceof NavigationBlocked) {
        return { outcome: 'blocked', actionStatus: input.status, message: error.message };
      }

      if (error instanceof FocusLost || nativeExit(error, foregroundLost)) {
        focusLost();
      }

      if (nativeExit(error, missingRotor) && input.status === 'not-sent') {
        return {
          outcome: 'blocked',
          actionStatus: input.status,
          message:
            command.action === 'open'
              ? 'Dismiss the existing menu first.'
              : 'The rotor is no longer open.',
        };
      }

      if (nativeExit(error, outsideWebArea) && input.status === 'not-sent') {
        return {
          outcome: 'blocked',
          actionStatus: input.status,
          message: 'Move to an item on the web page first.',
        };
      }

      return {
        outcome: 'interrupted',
        actionStatus: input.status,
        message: 'VoiceOver input was interrupted.',
      };
    }
  }

  async function track<T extends RunnerReply | ActResult>(request: Promise<T>) {
    active = request;
    try {
      return await request;
    } finally {
      active = undefined;
    }
  }

  async function execute(operation: RunnerOperation, signal: AbortSignal): Promise<RunnerReply> {
    const input = inputDelivery(signal);
    try {
      let target = await verify(signal);
      if (typeof operation === 'object') {
        if (!navigation) {
          throw new NavigationBlocked();
        }
        const page = await navigation.prepareNavigation(operation.url, operation.commandId, signal);
        await navigation.verify(signal);
        await verify(signal);
        await input.send(page.send);
        await page.confirm();
        await navigation.verify(signal);
        target = await verify(signal);
      }

      if (operation === 'scope') {
        return { target };
      }

      const args = targetArguments(target);
      const before = await sample(args, signal);
      const beforeCursor = before.voiceOverCursor.trim() || null;
      if (operation === 'read' || typeof operation === 'object') {
        await verify(signal);
        const lastPhrase = phraseMatchesCursor(before.phrase, beforeCursor, 'read')
          ? before.phrase
          : null;

        return {
          speech: beforeCursor ?? undefined,
          observation: { cursorText: beforeCursor, lastPhrase },
        };
      }

      await input.send(() => invoke(['move', operation, ...args]));
      signal.throwIfAborted();
      let cursorText: string | null = null;
      let lastPhrase: string | null = null;
      for (let sampleIndex = 0; sampleIndex < 8; sampleIndex++) {
        await delay(125, undefined, { signal });
        const after = await sample(args, signal);
        await verify(signal);
        cursorText = after.voiceOverCursor.trim() || null;
        if (
          cursorText !== beforeCursor &&
          after.phrase !== before.phrase &&
          phraseMatchesCursor(after.phrase, cursorText, operation)
        ) {
          lastPhrase = after.phrase;
          break;
        }
      }

      const result = {
        speech: lastPhrase ?? undefined,
        observation: { cursorText, lastPhrase },
      };

      return cursorText && cursorText !== beforeCursor
        ? { ...result, cursorProgress: 'changed', cursorProgressSource: 'cursor-sample' }
        : { ...result, cursorProgress: 'unknown' };
    } catch (error) {
      if (error instanceof FocusLost || nativeExit(error, foregroundLost)) {
        focusLost();
      }
      throw new ObserverCommandError(error, input.status);
    }
  }

  return {
    async start(options: {
      signal: AbortSignal;
      target: RunnerTarget;
      sessionDeadline: number;
      navigation?: SafariNavigation;
    }) {
      const lifetime = AbortSignal.timeout(
        Math.max(0, Math.floor(options.sessionDeadline - performance.now())),
      );
      const signal = AbortSignal.any([options.signal, lifetime]);
      target = options.target;
      navigation = options.navigation;
      events.emit('started');
      try {
        await once(events, 'ready', { signal });
        for (;;) {
          await delay(500, undefined, { signal });
          if (!active) {
            try {
              await verify(signal);
            } catch (error) {
              if (!(error instanceof NavigationBlocked)) {
                throw error;
              }
            }
          }
        }
      } catch (error) {
        if (error instanceof FocusLost) {
          focusLost();
        } else if (!signal.aborted) {
          throw error;
        }
      } finally {
        await active?.catch(() => {});
        await rotor?.dismiss();
      }
    },
    async waitForTargetMatch(signal: AbortSignal) {
      if (!target) {
        try {
          await once(events, 'started', { signal });
        } catch (error) {
          signal.throwIfAborted();
          throw error;
        }
      }

      if (!target) {
        throw new Error('The VoiceOver target could not be started.');
      }
      window =
        target.kind === 'safari'
          ? await match(target.titleMarker, signal)
          : await foreground(signal);
    },
    async waitUntilReady(signal: AbortSignal) {
      await verify(signal);
      events.emit('ready');
    },
    async observe(signal: AbortSignal) {
      if (!window) {
        throw new FocusLost('The target window is unavailable.');
      }
      try {
        return await sample(targetArguments(window), signal);
      } catch (error) {
        if (error instanceof FocusLost || nativeExit(error, foregroundLost)) {
          focusLost();
        }
        throw error;
      }
    },
    async preview(
      page: Pick<ReturnType<typeof createSafariTarget>, 'verifyPreview'>,
      signal: AbortSignal,
    ) {
      if (target?.kind !== 'safari' || !window) {
        throw new FocusLost('The foreground Safari window changed.');
      }
      await page.verifyPreview(signal);
      signal.throwIfAborted();
      const frame = await invoke(
        ['preview', ...targetArguments(window), ...(rotor ? [String(rotor.id)] : [])],
        signal,
      );
      await page.verifyPreview(signal);
      signal.throwIfAborted();

      return frame ? z.string().startsWith('/9j/').parse(frame) : null;
    },
    get rotorOpen() {
      return !!rotor;
    },
    act(...args: Parameters<typeof act>) {
      return track(act(...args));
    },
    request(operation: RunnerOperation, signal: AbortSignal) {
      return track(execute(operation, signal));
    },
  };
}
