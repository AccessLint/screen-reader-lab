import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openVoiceOver } from '@accesslint/voiceover';
import { createGatewayLeases } from './gateway-leases.js';
import { checkGuestPermissions } from './permission-settings.js';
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
  async function initialCheck() {
    for (let attempt = 1; ; attempt++) {
      try {
        return await operations.check({ preview, signal });
      } catch (error) {
        signal.throwIfAborted();
        if (attempt === 3) {
          throw error;
        }
        await operations.wait(signal);
      }
    }
  }

  let next = await initialCheck();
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

export async function serveLocal(testUrl?: string) {
  const leases = createGatewayLeases(
    join(homedir(), 'Library/Application Support/AccessLint/ScreenReaderLab/desktop'),
    testUrl === undefined ? 'per-session' : new URL(testUrl),
    async (target, { signal }) => {
      try {
        return await openVoiceOver(target, {
          signal,
          navigation: testUrl === undefined ? 'same-site' : 'exact-url',
        });
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        throw error;
      }
    },
  );
  await runStdio(leases);
}
