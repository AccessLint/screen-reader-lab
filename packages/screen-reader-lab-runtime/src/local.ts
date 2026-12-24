import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { verifyVoiceOverCursor, VoiceOverStartupError } from '@accesslint/voiceover';
import { createGatewayLeases, guestSessions, type OpenSession } from './gateway-leases.js';
import { checkGuestPermissions } from './permission-settings.js';
import type { RequestPreview } from './session-view.js';
import { runStdio } from './stdio.js';

const instructions = {
  automation:
    'In Privacy & Security → Automation, allow Screen Reader Lab observer to control VoiceOver.',
  accessibility:
    'In Privacy & Security → Accessibility, turn on Screen Reader Lab observer. If prompted, allow Device Control and Data Access.',
  'voiceover-applescript':
    'In VoiceOver Utility → General, enable “Allow VoiceOver to be controlled with AppleScript.”',
  'screen-recording':
    'For live preview, enable Screen Reader Lab observer in Privacy & Security → Screen & System Audio Recording.',
};

export async function verifyObserver(
  interactive: boolean,
  preview: boolean,
  operations = {
    check: checkGuestPermissions,
    wait: (signal: AbortSignal) => delay(2000, undefined, { signal }),
    explain: (message: string) => console.error(message),
  },
) {
  const signal = AbortSignal.timeout(300_000);
  const polls = new Map<keyof typeof instructions, number>();
  let next = await operations.check({ preview, waitReady: true, signal });
  while (next !== 'verified') {
    if (!interactive) {
      throw new Error(instructions[next]);
    }

    const previous = polls.get(next);
    if (previous === undefined) {
      operations.explain(instructions[next]);
      polls.set(next, 0);
      next = await operations.check({ preview, request: next, signal });
      continue;
    }

    await operations.wait(signal);
    const attempt = previous + 1;
    polls.set(next, attempt);
    const settings = attempt === 2 && next !== 'voiceover-applescript' ? next : undefined;
    next = await operations.check({ preview, settings, signal });
  }
  console.log('The observer can read the VoiceOver cursor.');
  if (preview) {
    console.log('The observer has Screen Recording access.');
  }
}

export function localGuestSessions(
  open = guestSessions(),
  verify = verifyVoiceOverCursor,
): OpenSession {
  return async (target, options) => {
    try {
      await verify({ signal: options.signal });
    } catch (error) {
      throw new VoiceOverStartupError(error, {
        status: 'verified',
        browser: 'not-launched',
        voiceover: 'unchanged',
        reason: 'The observer could not read the VoiceOver cursor.',
      });
    }

    return open(target, options);
  };
}

export async function serveLocal(
  openSession: OpenSession,
  testUrl?: string,
  preview?: { widget: () => string; requestPreview: RequestPreview },
) {
  const leases = createGatewayLeases(
    join(homedir(), 'Library/Application Support/AccessLint/ScreenReaderLab/desktop'),
    testUrl === undefined ? 'per-session' : new URL(testUrl),
    async (target, { signal }) => {
      try {
        return await openSession(target, {
          signal,
          navigation: testUrl === undefined ? 'same-site' : 'exact-url',
        });
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        throw error;
      }
    },
    preview?.requestPreview,
  );
  await runStdio(leases, undefined, preview?.widget);
}
