import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createVoiceOverReservation, voiceOverPermissionSchema } from '@accesslint/voiceover';
import manifest from '../package.json' with { type: 'json' };
import { PairingError } from './device-grant.js';
import { checkRegistration, defaultFile, enroll, pairHosted } from './enrollment.js';
import { guestSessions } from './gateway-leases.js';
import { serve, TunnelDnsError, waitForTunnel } from './hosted-service.js';
import { checkGuestPermissions } from './permission-settings.js';
import { renewWorker, syncWorker } from './worker-sync.js';
import { verifyObserver } from './local.js';
import {
  UsageError,
  findCommand,
  observerCommands,
  preview,
  renew,
  runWorker,
  workerCommand,
} from './worker-arguments.js';

const permissionOptions = { request: { type: 'string' }, settings: { type: 'string' } } as const;
const commands = [
  workerCommand('version', '', {}),
  workerCommand('recover-desktop', '', {}),
  workerCommand('registration', '', {}),
  workerCommand('renew', '--build NUMBER', { build: { type: 'string' } }),
  workerCommand('sync', '--build NUMBER [--resume] [--request NAME | --settings NAME]', {
    build: { type: 'string' },
    resume: { type: 'boolean' },
    ...permissionOptions,
  }),
  workerCommand('permissions', '[--preview] [--request NAME | --settings NAME]', {
    preview,
    ...permissionOptions,
  }),
  workerCommand('wait-ready', '[--preview]', { preview }),
  workerCommand('enroll', '[--renew]', { renew }),
  workerCommand('pair', '', {}),
  workerCommand('serve', '', {}),
  workerCommand('wait', '', {}),
  ...observerCommands,
];

function permissionAction(
  { request, settings }: { request?: string; settings?: string },
  usage: string,
  preview: boolean,
) {
  if (request && settings) {
    throw new UsageError(`Usage: ${usage}\nChoose either --request or --settings.`);
  }
  const permission = voiceOverPermissionSchema.optional().safeParse(request ?? settings);
  if (!permission.success) {
    throw new UsageError(
      `Usage: ${usage}\nChoose one of ${voiceOverPermissionSchema.options.join(', ')}.`,
    );
  }

  if (permission.data === 'screen-recording' && !preview) {
    throw new UsageError(`Usage: ${usage}\nScreen Recording requires --preview.`);
  }

  return settings ? { settings: permission.data } : { request: permission.data };
}

function parse([name, ...args]: string[]) {
  const command = findCommand(commands, name);
  const request = command.parse(args);
  if (request.name === 'sync' || request.name === 'renew') {
    const { build } = request.values;
    if (!build || !/^[1-9][0-9]{0,14}$/.test(build)) {
      throw new UsageError(`Usage: ${command.usage}`);
    }

    if (request.name === 'renew') {
      return { name: 'renew', build: Number(build) } as const;
    }
    const { resume } = request.values;
    const action = permissionAction(request.values, command.usage, true);

    return {
      name: 'sync',
      values: { build: Number(build), resume: !!resume, ...action },
    } as const;
  }

  if (request.name !== 'permissions') {
    return request;
  }

  const { preview } = request.values;
  const action = permissionAction(request.values, command.usage, !!preview);

  return { name: 'permissions', values: { preview, ...action } } as const;
}

void runWorker(parse, async (command) => {
  switch (command.name) {
    case 'recover-desktop': {
      const directory = dirname(defaultFile);
      if (
        lstatSync(join(directory, '../VoiceOverMCP/desktop/desktop.lease'), {
          throwIfNoEntry: false,
        })
      ) {
        return console.log('busy');
      }

      return console.log(
        createVoiceOverReservation(join(directory, 'desktop')).recoverAfterReboot(),
      );
    }
    case 'registration':
      return console.log((await checkRegistration(defaultFile)).state);
    case 'renew':
      return console.log(await renewWorker(defaultFile, join(__dirname, '../..'), command.build));
    case 'sync':
      return console.log(await syncWorker(defaultFile, join(__dirname, '../..'), command.values));
    case 'permissions':
      return console.log(await checkGuestPermissions(command.values));
    case 'wait-ready':
      return console.log(await checkGuestPermissions({ ...command.values, waitReady: true }));
    case 'authorize':
    case 'verify':
      return verifyObserver(command.name === 'authorize', !!command.values.preview);
    case 'enroll':
      return enroll(defaultFile, { hosted: true, renew: command.values.renew });
    case 'pair':
      if (!(await pairHosted(defaultFile, (line) => console.log(line)))) {
        process.exitCode = 1;
      }

      return;
    case 'version':
      return console.log(manifest.version);
    case 'serve':
      process.env.VOICEOVER_CLOUDFLARED = join(__dirname, '../bin/cloudflared');

      return serve(defaultFile, guestSessions());
    case 'wait':
      try {
        return await waitForTunnel(defaultFile);
      } catch (error) {
        if (error instanceof TunnelDnsError) {
          process.exitCode = 68;
        } else if (error instanceof PairingError && error.reason === 'revoked') {
          process.exitCode = 77;
        } else {
          throw error;
        }
        console.error(error.message);
      }
  }
});
