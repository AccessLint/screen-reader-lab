import { setTimeout as delay } from 'node:timers/promises';
import { serve } from './serve.mjs';

export function parse(command) {
  if (command && Object.keys(command).length === 1 &&
      ['read', 'tab', 'toggle'].includes(command.kind)) {
    return { kind: command.kind };
  }
  if (command?.kind === 'heading' && Object.keys(command).length === 2 &&
      ['next', 'previous'].includes(command.direction)) {
    return { kind: 'heading', direction: command.direction };
  }
  throw new Error('Unsupported NVDA command.');
}

function inspect() {
  const target = document.activeElement;
  return {
    focused: document.hasFocus(),
    heading: !target.isContentEditable && target.matches('body, h1, h2, h3, h4, h5, h6'),
    checkbox: target.matches('input[type=checkbox]:enabled'),
    checked: target.checked,
    focus: target.id,
  };
}

function bounded(value) {
  const text = value.replace(/\p{Cc}/gu, ' ');
  if (Buffer.byteLength(text) > 2048) throw new Error('Oversized evidence.');
  return text;
}

export async function runSession(lease, stop, { reader, launch, pause = delay }) {
  if (lease.reader !== 'nvda' || lease.browser !== 'chrome' || lease.url ||
      typeof lease.openTunnel !== 'function') {
    throw new Error('Expected an NVDA Chrome tunnel lease.');
  }
  let tunnel;
  let browser;
  let started = false;
  let failed = true;
  const cleanup = { browser: 'not-launched', nvda: 'not-launched' };
  const ended = new AbortController();
  const interrupt = () => ended.abort();
  let idle;
  try {
    const budget = Math.min(540000, lease.expiresAt - Date.now());
    if (!Number.isSafeInteger(budget) || budget <= 0) throw new Error('Expired lease.');
    const deadline = AbortSignal.any([stop, AbortSignal.timeout(budget), ended.signal]);
    deadline.throwIfAborted();
    tunnel = await lease.openTunnel(deadline);
    const signal = AbortSignal.any([deadline, tunnel.signal]);
    signal.throwIfAborted();
    const url = tunnel.url;
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
        url.username || url.password || url.hash) throw new Error('Unexpected tunnel origin.');
    cleanup.nvda = 'unverified';
    await reader.start();
    started = true;
    signal.throwIfAborted();
    cleanup.browser = 'unverified';
    browser = await launch();
    browser.once('disconnected', interrupt);
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.once('close', interrupt);
    page.once('crash', interrupt);
    page.context().on('page', interrupt);
    await page.context().route('**/*', (route) => {
      const request = route.request();
      if (signal.aborted || new URL(request.url()).origin !== url.origin ||
          (request.isNavigationRequest() && request.url() !== url.href)) {
        return route.abort();
      }
      return route.continue();
    });
    const response = await page.goto(url.href, { timeout: 30000 });
    if (!response?.ok() || !tunnel.loaded) throw new Error('Preview unavailable.');
    page.on('framenavigated', interrupt);
    await page.bringToFront();
    await pause(2000, undefined, { signal });

    async function state() {
      const result = await page.evaluate(inspect);
      signal.throwIfAborted();
      if (!result.focused || page.url() !== url.href || page.context().pages().length !== 1) {
        throw new Error('Lost preview focus.');
      }
      return result;
    }

    await state();
    await reader.press('Control+Home');
    await state();
    idle = setTimeout(interrupt, 300000);
    await serve(lease, {
      signal, pollSignal: signal, sessionSignal: signal, pause, parse,
      features: { navigate: false, preview: false },
      async execute(id, command) {
        idle.refresh();
        await reader.clearSpokenPhraseLog();
        const before = await state();
        if ((command.kind === 'heading' && !before.heading) ||
            (command.kind === 'toggle' && !before.checkbox)) {
          return { outcome: 'blocked', dispatch: 'not-sent' };
        }
        switch (command.kind) {
          case 'heading':
            if (command.direction === 'next') await reader.nextHeading();
            else await reader.previousHeading();
            break;
          case 'tab':
            await reader.press('Tab');
            break;
          case 'toggle':
            await reader.press('Space');
            break;
          case 'read':
            await reader.perform(reader.keyboardCommands.reportCurrentFocus);
            break;
        }
        const speech = bounded((await reader.spokenPhraseLog()).join(' ').trim());
        const after = await state();
        if (command.kind === 'toggle' && (!after.checkbox || after.focus !== before.focus ||
            after.checked === before.checked)) throw new Error('Unconfirmed toggle.');
        return {
          outcome: speech ? 'observed' : 'completed', dispatch: 'sent',
          speech: speech || null, focus: bounded(after.focus),
          ...(after.checkbox && { checked: after.checked }),
        };
      },
    });
    failed = false;
  } finally {
    clearTimeout(idle);
    tunnel?.close();
    if (browser) {
      try {
        await browser.close();
        if (!browser.isConnected()) cleanup.browser = 'closed';
      } catch {}
    }
    if (started) {
      try {
        await reader.stop();
        cleanup.nvda = 'stopped';
      } catch {}
    }
    cleanup.status = Object.values(cleanup).includes('unverified') ? 'unverified' : 'verified';
    failed ||= cleanup.status !== 'verified';
    await lease.finish({ cleanup, failed });
  }
  if (failed) throw new Error('Unverified desktop cleanup.');
}
