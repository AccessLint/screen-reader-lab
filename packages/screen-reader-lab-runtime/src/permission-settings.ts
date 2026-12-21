import { type ExecFileOptions, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkVoiceOverPermissions } from '@accesslint/voiceover';

type Options = NonNullable<Parameters<typeof checkVoiceOverPermissions>[0]>;
type Permission = NonNullable<Options['request']>;

const privacy = 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?';
const destinations: Record<Permission, string[]> = {
  automation: [privacy + 'Privacy_Automation'],
  accessibility: [privacy + 'Privacy_Accessibility'],
  'voiceover-applescript': ['-b', 'com.apple.VoiceOverUtility'],
  'screen-recording': [privacy + 'Privacy_ScreenCapture'],
};

const launch = promisify(execFile);

export async function openPermissionSettings(
  permission: Permission,
  signal?: AbortSignal,
  open: (file: string, args: string[], options: ExecFileOptions) => Promise<unknown> = launch,
) {
  signal?.throwIfAborted();
  try {
    await open('/usr/bin/open', destinations[permission], { signal, timeout: 5000 });
  } catch {
    signal?.throwIfAborted();
    console.error('Open the indicated settings manually inside the virtual Mac.');
  }
}

export async function checkGuestPermissions(
  { settings, ...options }: Options & { settings?: Permission } = {},
  check = checkVoiceOverPermissions,
  open = openPermissionSettings,
) {
  const next = await check(options);
  if (next === settings) {
    await open(settings, options.signal);
  }

  return next;
}
