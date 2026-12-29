import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const shell = ['-NoProfile', '-NonInteractive', '-File', fileURLToPath(new URL('./desktop.ps1', import.meta.url))];

export function windowsDesktop() {
  let monitor;
  let replies;
  return {
    async verifyEmpty(mode) {
      await promisify(execFile)('pwsh.exe', [...shell, '-Mode', mode], {
        windowsHide: true, timeout: 8000,
      });
    },
    async attach(browser, interrupt) {
      const cdp = await browser.newBrowserCDPSession();
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      await cdp.detach();
      const processes = processInfo.filter(({ type }) => type === 'browser');
      if (processes.length !== 1 || !Number.isSafeInteger(processes[0].id) || processes[0].id <= 0) {
        throw new Error('Missing Chrome process.');
      }
      monitor = spawn('pwsh.exe', [...shell, '-Mode', 'focus', '-BrowserId', String(processes[0].id)], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      monitor.once('error', interrupt);
      monitor.once('exit', interrupt);
      monitor.stdin.on('error', interrupt);
      replies = createInterface({ input: monitor.stdout })[Symbol.asyncIterator]();
    },
    async check() {
      monitor.stdin.write('check\n');
      const { value } = await replies.next();
      if (value !== 'focused') throw new Error('Lost Chrome foreground window.');
    },
    close() {
      monitor?.kill();
    },
  };
}

export async function windowsSession() {
  const { nvda } = await import('@guidepup/guidepup');
  const { chromium } = await import('playwright-core');
  return {
    reader: nvda,
    desktop: windowsDesktop(),
    launch: () => chromium.launch({
      channel: 'chrome',
      headless: false,
      args: ['--force-renderer-accessibility'],
    }),
  };
}
