import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { appleEventsCommandSchema, openVoiceOver, withVoiceOver } from '../src';
import * as apple from '../src/apple-events-runner';
import * as desktopHelpers from '../src/desktop-helpers';
import * as desktopLock from '../src/desktop-lock';
import { createPageNavigation } from '../src/safari-navigation';
import * as safari from '../src/safari-target';

const applicationId = 'com.apple.TextEdit';
const url = 'https://example.com/';
const marker = 'Test document';
const createRunner = apple.createAppleEventsRunner;
const directories: string[] = [];

afterEach(() => {
  mock.restore();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

// Keep the real session, observer runner, input journal and queue. Stub only OS interactions.
function desktop(bundleId = applicationId) {
  const directory = mkdtempSync(join(tmpdir(), 'accesslint-session-test-'));
  directories.push(directory);
  const lock = join(directory, 'desktop.lock');
  spyOn(desktopLock, 'acquireDesktopLock').mockImplementation(() => {
    mkdirSync(lock);

    return { directory: lock, release() {} };
  });
  const preflight = spyOn(apple, 'checkAppleEvents').mockResolvedValue('observer');
  const state = {
    window: { bundleId, processId: 42, windowTitle: marker },
    windowId: 701 as number | undefined,
    pageWindow: { addEventListener() {} },
    focused: true,
    titleChanges: [] as string[],
    cursor: 'Start heading level 1',
    phrase: 'heading level 1 Start',
    moves: [] as string[][],
    activations: 0,
    url: '',
    loads: [] as string[],
    onLoad: async (destination: string) => destination,
    onVerify: (_signal?: AbortSignal) => {},
    onSample: async (_signal?: AbortSignal) => {},
    onMove: () => {},
    onPreview: () => {},
  };
  const create = spyOn(safari, 'createSafariTarget').mockImplementation(
    (start, journal, policy, isolated) => {
      let previous = start;
      let opened = false;
      const document = {
        hasFocus: () => state.focused,
        get title() {
          return state.window.windowTitle;
        },
        set title(value: string) {
          state.titleChanges.push(value);
          state.window.windowTitle = value;
        },
      };
      const page = createPageNavigation(
        new URL(start),
        marker,
        async (method, path, signal, body) => {
          signal?.throwIfAborted();
          if (method === 'GET' && path === '/url') {
            return state.url;
          }

          if (method === 'POST' && path === '/url' && body && 'url' in body) {
            const destination = String(body.url);
            state.loads.push(destination);
            previous = state.url;
            state.url = await state.onLoad(destination);
            state.window.windowTitle = 'New page';
            state.pageWindow = { addEventListener() {} };

            return;
          }

          if (method === 'POST' && path === '/back') {
            state.url = previous;

            return;
          }

          if (
            method === 'POST' &&
            path === '/execute/sync' &&
            body &&
            'args' in body &&
            'script' in body
          ) {
            return runInNewContext(`(function(){${body.script}})(...args)`, {
              location: { href: state.url },
              document,
              window: state.pageWindow,
              args: body.args,
            });
          }
          throw new Error('Unexpected WebDriver request');
        },
        policy,
        isolated,
      );
      async function verify(signal?: AbortSignal) {
        state.onVerify(signal);
        signal?.throwIfAborted();
        await page.verify(signal);
      }

      return {
        async identify(signal) {
          await page.approveStart(signal);
          journal.recordSafariStarting();
          opened = true;
          state.url ||= page.href;
          state.window.windowTitle = 'New page';
          await page.identify(signal);

          return isolated ? null : marker;
        },
        verify,
        verifyPreview: page.verifyPreview,
        get href() {
          return page.href;
        },
        navigation: page.prepareNavigation && { prepareNavigation: page.prepareNavigation, verify },
        async prepareText() {
          throw new Error('Unexpected text input');
        },
        async close() {
          if (opened) {
            journal.recordSafariClosed();
          }
        },
      };
    },
  );
  const calls: string[][] = [];
  spyOn(apple, 'createAppleEventsRunner').mockImplementation((observer, journal, lostFocus) =>
    createRunner(observer, journal, lostFocus, async (_, args, signal) => {
      calls.push(args);
      const command = args[0] === '--isolated' ? args.slice(1) : args;
      switch (command[0]) {
        case 'window':
          return JSON.stringify(state.window);
        case 'window-isolated':
          return JSON.stringify({ ...state.window, windowId: state.windowId });
        case 'preview':
          state.onPreview();

          return '/9j/test';
        case 'sample':
          await state.onSample(signal);

          return JSON.stringify({
            phrase: state.phrase,
            voiceOverCursor: state.cursor,
            keyboardCursor: state.cursor,
          });
        case 'move':
          state.moves.push(args);
          state.cursor = 'Reviews link';
          state.phrase = 'link Reviews';
          state.onMove();

          return '';
        case 'activate':
          state.activations++;
          state.phrase = 'Expanded';

          return '';
        case 'rotor':
          return command[1] === 'open' ? '42' : 'null';
        default:
          throw new Error('Unexpected observer command');
      }
    }),
  );

  return { calls, create, directory, lock, preflight, state };
}

test.skipIf(process.platform !== 'darwin')(
  'explicit recovery archives only abandoned, verified desktop locks without a lease',
  () => {
    const home = mkdtempSync(join(tmpdir(), 'accesslint-lock-test-'));
    directories.push(home);
    spyOn(os, 'homedir').mockReturnValue(home);
    const cache = join(home, 'Library/Caches/com.accesslint.voiceover');
    const lock = join(cache, 'desktop.lock');
    mkdirSync(lock, { recursive: true });
    const desktop = desktopLock.createVoiceOverReservation(join(home, 'desktop'));
    const state = { version: 2, runId: 'run-Test', browser: 'closed' };
    function record(ownerPid: number, inputPending: boolean) {
      writeFileSync(join(lock, 'state.json'), JSON.stringify({ ...state, ownerPid, inputPending }));
    }
    record(process.pid, false);
    expect(desktop.idle({ recoverLock: true })).toBe(false);
    record(2_000_000_000, true);
    expect(desktop.idle({ recoverLock: true })).toBe(false);
    record(2_000_000_000, false);
    expect(desktop.idle()).toBe(false);
    expect(desktop.idle({ recoverLock: true })).toBe(true);
    expect(existsSync(join(cache, 'recovered-desktop-lock-run-Test/state.json'))).toBe(true);
  },
);

test.skipIf(process.platform !== 'darwin')(
  'reboot recovery checks both owners and never clears unverified input or an active desktop',
  () => {
    const home = mkdtempSync(join(tmpdir(), 'accesslint-reboot-'));
    directories.push(home);
    spyOn(os, 'homedir').mockReturnValue(home);
    const cache = join(home, 'Library/Caches/com.accesslint.voiceover');
    const lock = join(cache, 'desktop.lock');
    mkdirSync(lock, { recursive: true });
    const desktop = desktopLock.createVoiceOverReservation(join(home, 'desktop'));
    const lease = join(home, 'desktop/desktop.lease');
    const current = execFileSync('/usr/sbin/sysctl', ['-n', 'kern.bootsessionuuid'], {
      encoding: 'utf8',
    }).trim();
    const prior = randomUUID();
    const owner = { ownerPid: process.pid, bootId: prior };
    const state = {
      ...owner,
      version: 2,
      runId: 'run-Reboot',
      browser: 'closed',
      inputPending: false,
    };
    const file = join(lock, 'state.json');
    writeFileSync(lease, JSON.stringify({ ...owner, id: randomUUID() }));
    writeFileSync(file, JSON.stringify({ ...state, bootId: current.toLowerCase() }));
    expect(desktop.recoverAfterReboot()).toBe('test_active');
    writeFileSync(file, JSON.stringify({ ...state, inputPending: true }));
    expect(desktop.recoverAfterReboot()).toBe('cleanup_required');
    expect(existsSync(lease)).toBe(true);
    expect(existsSync(file)).toBe(true);
    writeFileSync(file, JSON.stringify(state));
    writeFileSync(lease, JSON.stringify({ ownerPid: process.pid, id: randomUUID() }));
    expect(desktop.recoverAfterReboot()).toBe('cleanup_required');
    writeFileSync(lease, JSON.stringify({ ...owner, bootId: current, id: randomUUID() }));
    expect(desktop.recoverAfterReboot()).toBe('busy');
    writeFileSync(lease, JSON.stringify({ ...owner, id: randomUUID() }));
    expect(desktop.recoverAfterReboot()).toBe('idle');
    expect(existsSync(lease)).toBe(false);
    expect(existsSync(join(cache, 'recovered-desktop-lock-run-Reboot/state.json'))).toBe(true);
    expect(desktop.recoverAfterReboot()).toBe('idle');
  },
);

for (const [name, options, idleMs, lifetimeMs] of [
  ['default', {}, 60_000, 300_000],
  ['custom', { idleMs: 330_000, lifetimeMs: 540_000 }, 330_000, 540_000],
] as const) {
  test(`${name} timeouts set independent idle and session deadlines`, async () => {
    desktop('com.apple.Safari');
    const start = Date.now();
    await withVoiceOver(
      url,
      (session) => {
        const { expiresAt, idleExpiresAt } = session.status();
        const now = Date.now();
        expect(expiresAt).toBeGreaterThanOrEqual(start + lifetimeMs);
        expect(expiresAt).toBeLessThanOrEqual(now + lifetimeMs);
        expect(idleExpiresAt).toBeGreaterThanOrEqual(start + idleMs);
        expect(idleExpiresAt).toBeLessThanOrEqual(now + idleMs);
      },
      options,
    );
  });
}

test('invalid timeouts fail before prompting for desktop access', async () => {
  const { preflight } = desktop('com.apple.Safari');
  for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    await expect(openVoiceOver(url, { idleMs: value })).rejects.toThrow('idleMs');
    await expect(openVoiceOver(url, { lifetimeMs: value })).rejects.toThrow('lifetimeMs');
  }
  await expect(openVoiceOver(url, { idleMs: 330_001 })).rejects.toThrow('idleMs');
  await expect(openVoiceOver(url, { lifetimeMs: 540_001 })).rejects.toThrow('lifetimeMs');
  expect(preflight).not.toHaveBeenCalled();
});

test('Safari uses the observer by default and keeps cursor text separate from speech', async () => {
  const { create, state, lock } = desktop('com.apple.Safari');
  const session = await withVoiceOver(url, async (session) => {
    expect(session.status().phase).toBe('ready');
    expect(session.capabilities).toContain('rotor');
    expect(await session.currentSpeech()).toBe('Start heading level 1');
    const request = { id: 'move', command: { kind: 'move', direction: 'forward' } } as const;
    const result = await session.run(request);
    expect(result).toMatchObject({
      outcome: 'completed',
      source: 'move-announcement',
      speech: 'link Reviews',
      cursorText: 'Reviews link',
      lastPhrase: 'link Reviews',
      cursorProgress: 'changed',
    });
    expect(await session.run(request)).toEqual(result);
    expect(state.moves).toEqual([['move', 'forward', '42', marker]]);

    return session;
  });

  expect(create).toHaveBeenCalledWith(url, expect.any(Object), 'exact-url', false);
  expect(session.status().cleanup).toMatchObject({
    status: 'verified',
    browser: 'closed',
    voiceover: 'unchanged',
  });
  expect(existsSync(lock)).toBe(false);
});

function navigate(id: string, url: string) {
  return { id, command: { kind: 'navigate', url } } as const;
}

test('navigate reuses the Safari session and replays the verified destination and cursor', async () => {
  const { create, state } = desktop('com.apple.Safari');
  const request = navigate('orders', 'https://shop.example.com/orders?filter=open#today');
  const destination = 'https://shop.example.com/orders/today';
  state.onLoad = async () => {
    state.cursor = 'Orders heading level 1';

    return destination;
  };
  const session = await openVoiceOver(url, { navigation: 'same-site' });
  try {
    expect(session.capabilities).toContain('navigate');
    const loading = session.run(request);
    const read = session.currentSpeech();
    expect(await session.run(request)).toEqual({ outcome: 'pending', dispatch: 'unknown' });
    const receipt = await loading;
    expect(receipt).toEqual({
      outcome: 'completed',
      dispatch: 'sent',
      url: destination,
      cursorText: state.cursor,
      speech: state.cursor,
      source: 'cursor-text',
      lastPhrase: null,
    });
    expect(session.url).toBe(destination);
    expect(await read).toBe('Orders heading level 1');
    expect(await session.run(navigate(request.id, url))).toMatchObject({
      outcome: 'blocked',
      dispatch: 'not-sent',
    });
    expect(await session.run(navigate('outside', 'https://notexample.com/'))).toMatchObject({
      outcome: 'blocked',
      dispatch: 'not-sent',
    });
    state.onLoad = async (url) => url;
    expect(await session.run(navigate('return', url))).toMatchObject({ outcome: 'completed', url });
    expect(await session.run(request)).toEqual(receipt);
    expect(session.url).toBe(url);
    expect(state.loads).toEqual([request.command.url, url]);
    expect(create).toHaveBeenCalledTimes(1);
  } finally {
    await session.close();
  }
});

test('domain rules upgrade HTTP before opening Safari or navigating and reject HTTP landings', async () => {
  const { state } = desktop('com.apple.Safari');
  const navigation = { domains: ['example.com', '*.example.org'] };
  const session = await openVoiceOver('http://example.com/', { navigation });
  try {
    expect(state.url).toBe(url);
    expect(session.url).toBe(url);
    const requested = 'http://shop.example.org/orders?next=http://example.org/#today';
    const approved = 'https://shop.example.org/orders?next=http://example.org/#today';
    const request = navigate('orders', requested);
    const result = await session.run(request);
    expect(result).toMatchObject({ outcome: 'completed', url: approved });
    expect(await session.run(request)).toEqual(result);
    expect(state.loads).toEqual([approved]);
    state.onLoad = async () => requested;
    expect(await session.run(navigate('downgrade', url))).toMatchObject({
      outcome: 'blocked',
      dispatch: 'sent',
    });
    expect(session.url).toBe(approved);
  } finally {
    await session.close();
  }
});

test('unrestricted and same-site navigation preserve HTTP development URLs', async () => {
  const { state } = desktop('com.apple.Safari');
  const start = 'http://localhost:3000/';
  const next = `${start}orders`;
  for (const navigation of ['same-site', { domains: ['*'] }] as const) {
    state.url = '';
    await withVoiceOver(
      start,
      async (session) => {
        expect(session.url).toBe(start);
        expect(await session.run(navigate('orders', next))).toMatchObject({
          outcome: 'completed',
          url: next,
        });
      },
      { navigation },
    );
  }
  expect(state.loads).toEqual([next, next]);
});

test('navigate enforces the approved domains before loading and on redirects', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const navigation = { domains: ['example.com', '*.example.org'] };
  const session = await openVoiceOver(url, { navigation });
  try {
    for (const destination of [
      'https://example.org/',
      'https://www.example.com/',
      'http://outside.example.net/',
      'http://example.com:8080/',
      'http://user:pass@example.com/',
      'https://example.com:8080/',
      'https://user:pass@example.com/',
      'file:///tmp/test.html',
      '/relative',
    ]) {
      expect(await session.run(navigate(destination, destination))).toMatchObject({
        outcome: 'blocked',
        dispatch: 'not-sent',
      });
    }
    expect(state.loads).toEqual([]);
    const approved = 'https://a.b.example.org/';
    expect(await session.run(navigate('approved', approved))).toMatchObject({
      outcome: 'completed',
      url: approved,
    });
    state.onLoad = async () => 'https://unapproved.example.net/';
    const redirect = navigate('redirect', url + 'redirect');
    expect(await session.run(redirect)).toEqual({
      outcome: 'blocked',
      dispatch: 'sent',
      reason: 'Navigation outside the approved sites was blocked.',
    });
    expect(state.loads).toEqual([approved, redirect.command.url]);
    expect(calls.filter(([command]) => command === 'sample')).toHaveLength(1);
    expect(session.url).toBe(approved);
    expect(await session.currentSpeech()).toBe(state.cursor);
  } finally {
    await session.close();
  }
});

test('preview withholds a changed page and leaves navigation recovery to commands', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url, { isolated: true, navigation: 'same-site' });
  try {
    const outside = 'https://example.org/';
    state.onPreview = () => {
      state.url = outside;
    };
    const preview = () => session.preview?.(session.signal);
    await expect(preview()).rejects.toThrow('left the verified test page');
    await expect(preview()).rejects.toThrow('left the verified test page');
    expect(state.url).toBe(outside);
    expect(session.url).toBe(url);
    expect(state.loads).toEqual([]);
    expect(calls.filter((args) => args.includes('preview'))).toHaveLength(1);
    expect(await session.run({ id: 'read', command: { kind: 'read' } })).toMatchObject({
      outcome: 'blocked',
      dispatch: 'not-sent',
    });
    expect(state.url).toBe(url);
    expect(await session.currentSpeech()).toBe(state.cursor);
  } finally {
    await session.close();
  }
});

test('preview requires the verified document and preserves pending navigation blocks', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url, { isolated: true, navigation: 'same-site' });
  try {
    const preview = () => session.preview?.(session.signal);
    state.url = url + 'next';
    await expect(preview()).rejects.toThrow('left the verified test page');
    expect(session.url).toBe(url);
    state.url = url;
    state.focused = false;
    await expect(preview()).rejects.toThrow('for preview');
    state.focused = true;
    state.pageWindow = { addEventListener() {} };
    await expect(preview()).rejects.toThrow('for preview');
    expect(Reflect.has(state.pageWindow, marker)).toBe(false);
    expect(await session.currentSpeech()).toBe(state.cursor);
    const guard = Reflect.get(state.pageWindow, marker);
    guard.blocked = true;
    await expect(preview()).rejects.toThrow('for preview');
    expect(guard.blocked).toBe(true);
    expect(calls.some((args) => args.includes('preview'))).toBe(false);
    expect(await session.run({ id: 'read', command: { kind: 'read' } })).toMatchObject({
      outcome: 'blocked',
    });
    expect(await preview()).toBe('/9j/test');
  } finally {
    await session.close();
  }
});

test('preview leaves a changed title alone on a shared Safari desktop', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url, { navigation: { domains: ['example.com'] } });
  try {
    state.window.windowTitle = 'Updated';
    await expect(session.preview?.(session.signal)).rejects.toThrow('for preview');
    expect(state.window.windowTitle).toBe('Updated');
    expect(state.titleChanges).toEqual([marker]);
    expect(calls.some((args) => args.includes('preview'))).toBe(false);
  } finally {
    await session.close();
  }
});

test('isolated Safari keeps the page title and sends window IDs across title changes', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url, {
    isolated: true,
    navigation: { approve: (destination) => destination.startsWith(url) },
  });
  try {
    expect(await session.window()).toMatchObject({ windowId: 701, windowTitle: 'New page' });
    state.window.windowTitle = 'Assistiv Labs';
    expect(await session.currentSpeech()).toBe(state.cursor);
    state.window.windowTitle = '';
    expect(await session.move('forward')).toBe('link Reviews');
    state.onSample = async () => {
      state.window.windowTitle = 'Updated';
    };
    expect(
      await session.run({ id: 'activate', command: { kind: 'act', action: 'vo-activate' } }),
    ).toMatchObject({ outcome: 'observed', speech: 'Expanded' });
    expect(
      await session.run({ id: 'rotor', command: { kind: 'rotor', action: 'open' } }),
    ).toMatchObject({ rotorOpen: true });
    expect(await session.preview?.(session.signal)).toBe('/9j/test');
    await session.run({ id: 'cancel', command: { kind: 'rotor', action: 'cancel' } });
    expect(await session.run(navigate('next', url + 'next'))).toMatchObject({
      outcome: 'completed',
    });
    expect(await session.run(navigate('denied', 'https://example.org/'))).toMatchObject({
      outcome: 'blocked',
      dispatch: 'not-sent',
    });
    expect(state.titleChanges).toEqual([]);
    expect(calls).toContainEqual(['window-isolated']);
    expect(calls).toContainEqual(['--isolated', 'sample', '42', '701']);
    expect(calls).toContainEqual(['--isolated', 'move', 'forward', '42', '701']);
    expect(calls).toContainEqual(['--isolated', 'activate', '42', '701']);
    expect(calls).toContainEqual(['--isolated', 'rotor', 'open', '42', '701', '0']);
    expect(calls).toContainEqual(['--isolated', 'preview', '42', '701', '42']);
  } finally {
    await session.close();
  }
});

test('isolated Safari requires a native ID even if the foreground title matches', async () => {
  const { state } = desktop('com.apple.Safari');
  state.windowId = undefined;
  await expect(openVoiceOver(url, { isolated: true })).rejects.toMatchObject({
    cleanup: { status: 'verified', browser: 'closed' },
  });
});

test('isolated pinned pages reject a replacement document at the same URL', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url, { isolated: true });
  try {
    state.pageWindow = { addEventListener() {} };
    expect(await session.run({ id: 'read', command: { kind: 'read' } })).toMatchObject({
      outcome: 'interrupted',
      dispatch: 'not-sent',
    });
    expect(calls.some((args) => args.includes('sample'))).toBe(false);
    expect(session.signal.aborted).toBe(true);
  } finally {
    await session.close();
  }
});

test('shared Safari sessions still reject a replaced title marker', async () => {
  const { state } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url);
  try {
    expect(state.titleChanges).toEqual([marker]);
    state.window.windowTitle = 'Updated';
    expect(await session.run({ id: 'read', command: { kind: 'read' } })).toMatchObject({
      outcome: 'interrupted',
      dispatch: 'not-sent',
    });
    expect(session.signal.aborted).toBe(true);
  } finally {
    await session.close();
  }
});

test('isolated Safari rejects a different window with the same PID and title before activation', async () => {
  const { state } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url, { isolated: true });
  try {
    state.windowId = 702;
    expect(
      await session.run({ id: 'activate', command: { kind: 'act', action: 'vo-activate' } }),
    ).toMatchObject({ outcome: 'interrupted', dispatch: 'not-sent' });
    expect(state.activations).toBe(0);
    expect(session.signal.aborted).toBe(true);
  } finally {
    await session.close();
  }
});

test('isolated site navigation preserves titles and rejects an unfocused document', async () => {
  const { state } = desktop('com.apple.Safari');
  const session = await openVoiceOver(url, {
    navigation: { domains: ['example.com'] },
    isolated: true,
  });
  try {
    expect(await session.run(navigate('next', url + 'next'))).toMatchObject({
      outcome: 'completed',
    });
    expect(state.titleChanges).toEqual([]);
    state.focused = false;
    expect(await session.run({ id: 'read', command: { kind: 'read' } })).toMatchObject({
      outcome: 'interrupted',
      dispatch: 'not-sent',
    });
  } finally {
    await session.close();
  }
});

test('Safari requires approval before launch and after a startup redirect', async () => {
  const { state, calls, lock } = desktop('com.apple.Safari');
  const deny = async () => false;
  await expect(openVoiceOver(url, { navigation: { approve: deny } })).rejects.toMatchObject({
    cleanup: { status: 'verified', browser: 'not-launched' },
  });
  expect(state.url).toBe('');
  expect(existsSync(lock)).toBe(false);

  state.url = 'https://unapproved.example.org/';
  const approve = mock(async (destination: string) => destination === url);
  await expect(openVoiceOver(url, { navigation: { approve } })).rejects.toMatchObject({
    cleanup: { status: 'verified', browser: 'closed' },
  });
  expect(approve.mock.calls.map(([destination]) => destination)).toEqual([url, state.url]);
  expect(calls).toEqual([]);
  expect(existsSync(lock)).toBe(false);
});

test('navigate binds approvals to the requested URL, command and verified redirect', async () => {
  const { state } = desktop('com.apple.Safari');
  const landing = 'https://www.example.com/';
  const request = navigate('orders', 'https://orders.example.org');
  const final = 'https://orders.example.org/latest';
  const checks: [string, string | undefined, string | undefined][] = [];
  state.url = landing;
  state.onLoad = async () => {
    expect(checks.at(-1)).toEqual([request.command.url, request.id, undefined]);

    return final;
  };
  const session = await openVoiceOver(url, {
    navigation: {
      async approve(destination, { signal, commandId, redirectedFrom }) {
        expect(signal).toBeInstanceOf(AbortSignal);
        signal.throwIfAborted();
        checks.push([destination, commandId, redirectedFrom]);

        return true;
      },
    },
  });
  try {
    expect(session.capabilities).toContain('navigate');
    expect(session.url).toBe(landing);
    const receipt = await session.run(request);
    expect(receipt).toMatchObject({ outcome: 'completed', dispatch: 'sent', url: final });
    expect(await session.run(request)).toEqual(receipt);
    expect(session.url).toBe(final);
    expect(await session.currentSpeech()).toBe(state.cursor);
    expect(state.loads).toEqual([request.command.url]);
    expect(checks).toEqual([
      [url, undefined, undefined],
      [landing, undefined, url],
      [request.command.url, request.id, undefined],
      [final, request.id, request.command.url],
    ]);
  } finally {
    await session.close();
  }
});

test('a denied navigate leaves Safari pinned to the last approved page', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const approved = 'https://shop.example.org';
  const denied = approved + '/private';
  const approve = mock(async (destination: string) => [url, approved].includes(destination));
  state.onLoad = async (destination) => new URL(destination).href;
  const session = await openVoiceOver(url, { navigation: { approve } });
  try {
    expect(await session.run(navigate('shop', approved))).toMatchObject({
      outcome: 'completed',
      url: approved + '/',
    });
    expect(await session.run(navigate('private', denied))).toMatchObject({
      outcome: 'blocked',
      dispatch: 'not-sent',
    });
    expect(state.loads).toEqual([approved]);
    expect(session.url).toBe(approved + '/');
    expect(await session.currentSpeech()).toBe(state.cursor);

    state.url = url;
    expect(await session.run({ id: 'read', command: { kind: 'read' } })).toMatchObject({
      outcome: 'interrupted',
      dispatch: 'not-sent',
    });
    expect(calls.filter(([command]) => command === 'sample')).toHaveLength(2);
    expect(approve.mock.calls.map(([destination]) => destination)).toEqual([url, approved, denied]);
  } finally {
    await session.close();
  }
});

test('a denied redirect closes Safari without a sample or session URL change', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const request = navigate('orders', url + 'orders');
  const denied = 'https://unapproved.example.org/';
  state.onLoad = async () => denied;
  const session = await openVoiceOver(url, {
    navigation: { approve: async (destination) => destination !== denied },
  });
  try {
    const receipt = await session.run(request);
    expect(receipt).toMatchObject({ outcome: 'interrupted', dispatch: 'sent' });
    expect(receipt).not.toHaveProperty('url');
    expect(session.signal.aborted).toBe(true);
    expect(session.url).toBe(url);
    expect(state.loads).toEqual([request.command.url]);
    expect(calls.some(([command]) => command === 'sample')).toBe(false);
  } finally {
    expect(await session.close()).toMatchObject({ status: 'verified', browser: 'closed' });
  }
});

test('Safari cannot change the landing page while a redirect awaits approval', async () => {
  const { state, calls } = desktop('com.apple.Safari');
  const redirect = 'https://example.org/final';
  state.onLoad = async () => redirect;
  const session = await openVoiceOver(url, {
    navigation: {
      async approve(destination) {
        if (destination === redirect) {
          state.url = 'https://example.org/unapproved';
        }

        return true;
      },
    },
  });
  try {
    expect(await session.run(navigate('change', url + 'start'))).toMatchObject({
      outcome: 'interrupted',
      dispatch: 'sent',
    });
    expect(session.url).toBe(url);
    expect(calls.some(([command]) => command === 'sample')).toBe(false);
  } finally {
    await session.close();
  }
});

test('navigate is unavailable for pinned Safari pages, foreground apps and an open rotor', async () => {
  const { state } = desktop('com.apple.Safari');
  const request = navigate('next', url + 'next');
  const blocked = { outcome: 'blocked', dispatch: 'not-sent' };
  for (const target of [url, 'com.apple.Safari']) {
    await withVoiceOver(target, async (session) => {
      expect(session.capabilities).not.toContain('navigate');
      expect(await session.run(request)).toMatchObject(blocked);
    });
  }
  await withVoiceOver(
    url,
    async (session) => {
      const command = { kind: 'rotor', action: 'open' } as const;
      expect(await session.run({ id: 'open', command })).toMatchObject({ rotorOpen: true });
      expect(await session.run(request)).toMatchObject(blocked);
    },
    { navigation: 'same-site' },
  );
  expect(state.loads).toEqual([]);
});

test('closing waits for Safari navigation to settle and withholds the destination sample', async () => {
  const { state, calls, lock } = desktop('com.apple.Safari');
  const load = new EventEmitter();
  const started = once(load, 'started');
  const released = once(load, 'release');
  state.onLoad = async (destination) => {
    load.emit('started');
    await released;

    return destination;
  };
  const session = await openVoiceOver(url, { navigation: 'same-site' });
  const pending = session.run(navigate('next', url + 'next'));
  await started;
  const cleanup = session.close();
  expect(existsSync(lock)).toBe(true);
  load.emit('release');
  expect(await pending).toMatchObject({ outcome: 'interrupted', dispatch: 'sent' });
  expect(await cleanup).toMatchObject({ status: 'verified', browser: 'closed' });
  expect(calls.some(([command]) => command === 'sample')).toBe(false);
});

test('Safari keeps local sampling options separate from the MCP action allowlist', async () => {
  const { create, state } = desktop('com.apple.Safari');
  await withVoiceOver(
    url,
    async (session) => {
      const command = { kind: 'act', action: 'vo-activate', observationMs: 250 } as const;
      expect(appleEventsCommandSchema.safeParse(command).success).toBe(false);
      expect(await session.run({ id: 'activate', command })).toMatchObject({
        outcome: 'observed',
        actionStatus: 'sent',
        source: 'action-sample',
        speech: 'Expanded',
        cursorText: state.cursor,
        lastPhrase: 'Expanded',
        samples: expect.arrayContaining([expect.objectContaining({ phrase: 'Expanded' })]),
      });
      expect(await session.run({ id: 'again', command })).toMatchObject({
        outcome: 'observed',
        speech: null,
        lastPhrase: null,
      });
      expect(
        await session.run({ id: 'tab', command: { kind: 'act', action: 'tab' } }),
      ).toMatchObject({
        outcome: 'blocked',
        dispatch: 'not-sent',
      });
      expect(state.activations).toBe(2);
    },
    { backend: 'apple-events', navigation: 'same-site' },
  );
  expect(create).toHaveBeenCalledWith(url, expect.any(Object), 'same-site', false);
});

test('foreground navigation and observations stay bound to the requested app and window', async () => {
  const { calls, create, state } = desktop();
  const sendKey = spyOn(desktopHelpers, 'sendKey').mockImplementation(async () => {
    state.cursor = state.phrase = 'Next control';
  });
  const session = await openVoiceOver({ applicationId });
  try {
    expect(await session.window()).toEqual(state.window);
    expect(await session.move('forward')).toBe('link Reviews');
    expect(state.moves).toEqual([['move', 'forward', '42', marker, applicationId]]);
    expect(await session.run({ id: 'observe', command: { kind: 'observe' } })).toMatchObject({
      outcome: 'observed',
      observation: { phrase: 'link Reviews', voiceOverCursor: 'Reviews link' },
    });
    expect(
      await session.run({
        id: 'tab',
        command: { kind: 'act', action: 'tab', expectedPhrase: 'Next control' },
      }),
    ).toMatchObject({
      outcome: 'observed',
      actionStatus: 'sent',
      baseline: { phrase: 'link Reviews' },
      after: { phrase: 'Next control', keyboardCursor: 'Next control' },
    });
    expect(sendKey).toHaveBeenCalledTimes(1);
    expect(sendKey).toHaveBeenCalledWith(state.window, { action: 'tab' }, expect.any(Object));
    expect(calls).toContainEqual(['window', applicationId]);
    expect(calls).toContainEqual(['sample', '42', marker, applicationId]);
    expect(create).not.toHaveBeenCalled();
    expect(
      await session.run({ id: 'rotor', command: { kind: 'rotor', action: 'open' } }),
    ).toMatchObject({
      outcome: 'blocked',
      dispatch: 'not-sent',
    });
  } finally {
    expect(await session.close()).toMatchObject({
      status: 'verified',
      browser: 'not-launched',
      voiceover: 'unchanged',
    });
  }
});

test('a different foreground application is rejected before observation', async () => {
  const { calls, lock } = desktop('com.apple.Safari');
  await expect(openVoiceOver(applicationId)).rejects.toThrow('no longer in front');
  expect(calls).toEqual([['window', applicationId]]);
  expect(existsSync(lock)).toBe(false);
});

test('the SDK queues commands in order and skips commands cancelled while waiting', async () => {
  const { state } = desktop();
  const input = new EventEmitter();
  const started = once(input, 'started');
  const released = once(input, 'release');
  spyOn(desktopHelpers, 'sendKey').mockImplementation(async () => {
    input.emit('started');
    await released;
    state.cursor = state.phrase = 'Next control';
  });
  const session = await openVoiceOver(applicationId);
  try {
    const tab = session.run({
      id: 'tab',
      command: { kind: 'act', action: 'tab', expectedPhrase: 'Next control' },
    });
    await started;
    const request = { id: 'read', command: { kind: 'read' } } as const;
    const read = session.run(request);
    const cancel = new AbortController();
    const cancelled = session.run(
      { id: 'back', command: { kind: 'move', direction: 'backward' } },
      { signal: cancel.signal },
    );
    const results = Promise.all([tab, read, session.move('forward')]);
    expect(await session.run(request)).toEqual({ outcome: 'pending', dispatch: 'unknown' });
    cancel.abort(new Error('Cancelled before dispatch.'));
    expect(await cancelled).toEqual({
      outcome: 'interrupted',
      dispatch: 'not-sent',
      reason: 'Cancelled before dispatch.',
    });
    expect(state.moves).toHaveLength(0);
    input.emit('release');
    expect(await results).toMatchObject([
      { outcome: 'observed' },
      { outcome: 'completed', source: 'cursor-text', speech: 'Next control' },
      'link Reviews',
    ]);
    expect(await session.run(request)).toMatchObject({ speech: 'Next control' });
    expect(state.moves).toHaveLength(1);
  } finally {
    input.emit('release');
    await session.close();
  }
});

test('closing interrupts queued commands before dispatch', async () => {
  const { state } = desktop();
  const input = new EventEmitter();
  const started = once(input, 'started');
  state.onSample = async (signal) => {
    input.emit('started');
    if (signal) {
      await once(signal, 'abort');
      signal.throwIfAborted();
    }
  };
  const session = await openVoiceOver(applicationId);
  const read = session.run({ id: 'read', command: { kind: 'read' } });
  await started;
  const request = { id: 'move', command: { kind: 'move', direction: 'forward' } } as const;
  const move = session.run(request);
  expect(await session.run(request)).toEqual({ outcome: 'pending', dispatch: 'unknown' });
  const cleanup = session.close();
  expect(await move).toMatchObject({ outcome: 'interrupted', dispatch: 'not-sent' });
  expect(await read).toMatchObject({ outcome: 'interrupted', dispatch: 'not-sent' });
  expect(await cleanup).toMatchObject({ status: 'verified', voiceover: 'unchanged' });
  expect(state.moves).toHaveLength(0);
});

test('cancelling Safari confirmation closes the browser before releasing the desktop', async () => {
  const { state, lock } = desktop('com.apple.Safari');
  const cancel = new AbortController();
  state.onVerify = () => {
    expect(existsSync(lock)).toBe(true);
    cancel.abort(new Error('Cancelled Safari startup.'));
  };
  await expect(openVoiceOver(url, { signal: cancel.signal })).rejects.toMatchObject({
    message: expect.stringContaining('Cancelled Safari startup.'),
    cleanup: { status: 'verified', browser: 'closed', voiceover: 'unchanged' },
  });
  expect(existsSync(lock)).toBe(false);
});

test('focus loss after a move preserves dispatch and withholds speech', async () => {
  const { state, lock } = desktop();
  state.onMove = () => {
    state.window.processId++;
  };
  const session = await openVoiceOver(applicationId);
  try {
    expect(
      await session.run({ id: 'move', command: { kind: 'move', direction: 'forward' } }),
    ).toEqual({
      outcome: 'interrupted',
      dispatch: 'sent',
      reason: 'The target application window lost focus.',
    });
  } finally {
    expect(await session.close()).toMatchObject({ status: 'verified', voiceover: 'unchanged' });
  }
  expect(existsSync(lock)).toBe(false);
});

test('unknown keyboard delivery retains the desktop lock', async () => {
  const { lock } = desktop();
  spyOn(desktopHelpers, 'sendKey').mockRejectedValue(new Error('Delivery timed out.'));
  const session = await openVoiceOver(applicationId);
  expect(await session.run({ id: 'tab', command: { kind: 'act', action: 'tab' } })).toMatchObject({
    outcome: 'interrupted',
    dispatch: 'unknown',
  });
  expect(await session.close()).toMatchObject({ status: 'unverified', voiceover: 'unverified' });
  expect(existsSync(lock)).toBe(true);
});

test('locks from earlier SDK versions are never silently reclaimed', () => {
  const { directory, lock } = desktop();
  mkdirSync(lock);
  writeFileSync(
    join(lock, 'state.json'),
    JSON.stringify({
      version: 1,
      runId: 'run-old',
      ownerPid: 42,
      browser: 'untouched',
      voiceover: { state: 'untouched' },
    }),
  );
  expect(desktopLock.inspectDesktopLock(directory).state).toBe('cleanup-unverified');
});

test('invalid targets and pre-cancelled sessions stop before desktop setup', async () => {
  const { preflight } = desktop();
  await expect(openVoiceOver('file:///tmp/test')).rejects.toThrow('HTTP or HTTPS');
  await expect(
    openVoiceOver(url, { signal: AbortSignal.abort(new Error('cancelled')) }),
  ).rejects.toThrow('cancelled');
  expect(preflight).not.toHaveBeenCalled();
});

test('missing observer permissions fail before opening Safari or locking the desktop', async () => {
  const { preflight, create, lock } = desktop();
  preflight.mockRejectedValue(new Error('VoiceOver is off.'));
  await expect(openVoiceOver(url)).rejects.toMatchObject({
    message: 'VoiceOver is off.',
    cleanup: { status: 'verified', browser: 'not-launched', voiceover: 'unchanged' },
  });
  expect(create).not.toHaveBeenCalled();
  expect(existsSync(lock)).toBe(false);
});

test('a failed callback releases the desktop before surfacing the original error', async () => {
  const { lock } = desktop();
  const failure = new Error('test failed');
  await expect(
    withVoiceOver(applicationId, () => {
      expect(existsSync(lock)).toBe(true);
      throw failure;
    }),
  ).rejects.toBe(failure);
  expect(existsSync(lock)).toBe(false);
});

test('the SDK validates commands locally and keeps receipts after close', async () => {
  const { calls } = desktop();
  const request = { id: 'first', command: { kind: 'read' } } as const;
  const session = await openVoiceOver(applicationId);
  try {
    const extra = { kind: 'read', direction: 'forward' } as const;
    await expect(session.run({ id: 'invalid', command: extra })).rejects.toThrow(
      'Provide read or move',
    );
    expect(await session.run(request)).toMatchObject({ outcome: 'completed' });
  } finally {
    await session.close();
  }
  expect(session.receipt(request.id)).toEqual(await session.run(request));
  expect(
    await session.run({ id: 'first', command: { kind: 'move', direction: 'forward' } }),
  ).toMatchObject({
    outcome: 'blocked',
    dispatch: 'not-sent',
  });
  expect(calls.filter(([command]) => command === 'sample')).toHaveLength(1);
});
