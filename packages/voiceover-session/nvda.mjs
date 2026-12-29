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

function preventTyping() {
  let passedThrough = false;
  Object.defineProperty(window, '__nvdaInputBlocked', { get: () => passedThrough });
  window.addEventListener('keydown', (event) => {
    if (event.isTrusted && event.code === 'KeyH') {
      event.preventDefault();
      event.stopImmediatePropagation();
      passedThrough = true;
    }
  }, true);
}

function inspect() {
  const target = document.activeElement;
  const interactive = target.closest('[role]:not([role="heading"]), [aria-autocomplete], [aria-multiline]');
  return {
    focused: document.hasFocus() && !document.hidden && window.__nvdaInputBlocked === false,
    heading: !interactive && !target.isContentEditable && document.designMode === 'off' &&
      target.matches('body, h1, h2, h3, h4, h5, h6'),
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

async function until(signal, operation) {
  signal.throwIfAborted();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([operation(), cancelled]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function openPreview(browser, tunnel, desktop, interrupt, pause, signal) {
  const { url } = tunnel;
  const page = await browser.newPage({ serviceWorkers: 'block', acceptDownloads: false });
  page.once('close', interrupt);
  page.once('crash', interrupt);
  page.once('dialog', interrupt);
  page.context().on('page', interrupt);
  await page.addInitScript(preventTyping);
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
  signal.throwIfAborted();
  await desktop.attach(browser, interrupt);

  return async (deadline) => {
    await desktop.check();
    const result = await page.evaluate(inspect);
    deadline.throwIfAborted();
    if (!result.focused || page.url() !== url.href || page.context().pages().length !== 1) {
      throw new Error('Lost preview focus.');
    }
    return result;
  };
}

async function execute(reader, command, state, deadline) {
  await reader.clearSpokenPhraseLog();
  const before = await state(deadline);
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
  const after = await state(deadline);
  if (command.kind === 'toggle' && (!after.checkbox || after.focus !== before.focus ||
      after.checked === before.checked)) throw new Error('Unconfirmed toggle.');
  return {
    outcome: speech ? 'observed' : 'completed', dispatch: 'sent',
    speech: speech || null, focus: bounded(after.focus),
    ...(after.checkbox && { checked: after.checked }),
  };
}

export async function runSession(lease, stop, { reader, launch, desktop, pause = delay }) {
  if (lease.reader !== 'nvda' || lease.browser !== 'chrome' || Object.hasOwn(lease, 'url') ||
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
    const startup = AbortSignal.any([signal, AbortSignal.timeout(70000)]);
    startup.throwIfAborted();
    const url = tunnel.url;
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
        url.username || url.password || url.hash) throw new Error('Unexpected tunnel origin.');
    await until(startup, () => desktop.verifyEmpty('empty'));
    cleanup.nvda = 'unverified';
    await until(startup, async () => {
      await reader.start();
      if (startup.aborted) return reader.stop();
      started = true;
    });
    cleanup.browser = 'unverified';
    await until(startup, async () => {
      const instance = await launch();
      if (startup.aborted) return instance.close();
      browser = instance;
    });
    browser.once('disconnected', interrupt);
    const state = await until(startup, () => openPreview(browser, tunnel, desktop, interrupt, pause, signal));
    await until(startup, async () => {
      await state(startup);
      await reader.press('Control+Home');
      await state(startup);
    });
    idle = setTimeout(interrupt, 300000);
    await serve(lease, {
      signal, pollSignal: signal, sessionSignal: signal, pause, parse,
      features: { navigate: false, preview: false },
      async execute(id, command) {
        idle.refresh();
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
        return until(deadline, () => execute(reader, command, state, deadline));
      },
    });
    failed = false;
  } finally {
    clearTimeout(idle);
    interrupt();
    tunnel?.close();
    desktop.close();
    if (browser) {
      try {
        await until(AbortSignal.timeout(4000), () => browser.close());
        if (!browser.isConnected()) cleanup.browser = 'closed';
      } catch {}
    }
    if (started) {
      try {
        await until(AbortSignal.timeout(4000), () => reader.stop());
        cleanup.nvda = 'stopped';
      } catch {}
    }
    try {
      await desktop.verifyEmpty('cleanup');
    } catch {
      cleanup.browser = 'unverified';
      cleanup.nvda = 'unverified';
    }
    cleanup.status = Object.values(cleanup).includes('unverified') ? 'unverified' : 'verified';
    failed ||= cleanup.status !== 'verified';
    await lease.finish({ cleanup, failed });
  }
  if (failed) throw new Error('Unverified desktop cleanup.');
}
