import { lstatSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { authorizePreview, createVoiceOverReservation } from '@accesslint/voiceover';
import manifest from '../package.json' with { type: 'json' };
import { defaultFile, enroll } from './enrollment.js';
import { guestSessions } from './gateway-leases.js';
import { serve, waitForTunnel } from './hosted-service.js';
import { localGuestSessions, serveLocal, verifyObserver } from './local.js';
import { findCommand, renew, runWorker, workerCommand } from './worker-arguments.js';

const commands = [
  workerCommand('version', '', {}),
  workerCommand('verify', '', {}),
  workerCommand('authorize', '', {}),
  workerCommand('stdio', '', {}),
  workerCommand('connect', '[--renew]', { renew }),
  workerCommand('doctor', '', {}),
];

function parse([name, ...args]: string[]) {
  return findCommand(commands, name).parse(args);
}

function cloneMode() {
  const mode = readFileSync(join(dirname(defaultFile), 'clone-mode'), 'utf8');
  if (mode !== 'local' && mode !== 'paired') {
    throw new Error('Expected a local or paired Tart template.');
  }

  return mode;
}

function requireClone(mode: 'local' | 'paired') {
  if (mode === 'local' && lstatSync(defaultFile, { throwIfNoEntry: false })) {
    throw new Error('Use a fresh, unpaired Tart clone for the local plugin.');
  }

  if (cloneMode() !== mode) {
    throw new Error('Use separate Tart clones for local testing and pairing with AccessLint.');
  }
}

void runWorker(parse, async (command) => {
  switch (command.name) {
    case 'version':
      return console.log(manifest.version);
    case 'authorize':
    case 'verify':
      return verifyObserver(command.name === 'authorize', cloneMode() === 'paired');
    case 'stdio':
      requireClone('local');

      return serveLocal(localGuestSessions(), undefined, {
        widget: () => readFileSync(join(__dirname, '../session.html'), 'utf8'),
        requestPreview: (signal) => authorizePreview({ prompt: true, signal }),
      });
    case 'connect': {
      if (!process.stderr.isTTY) {
        throw new Error('Run screen-reader-lab connect in Terminal inside the clone.');
      }

      requireClone('paired');
      const desktop = createVoiceOverReservation(join(dirname(defaultFile), 'desktop'));
      if (desktop.recoverAfterReboot() !== 'idle') {
        throw new Error('Finish the active test and verify cleanup before connecting.');
      }

      await verifyObserver(true, true);
      await enroll(defaultFile, { guest: true, renew: command.values.renew });
      process.env.VOICEOVER_CLOUDFLARED = join(__dirname, '../bin/cloudflared');

      return serve(defaultFile, guestSessions());
    }
    case 'doctor':
      requireClone('paired');
      await verifyObserver(false, true);

      return waitForTunnel(defaultFile);
  }
});
