import { claimNvdaSession } from '../api.mjs';
import { runSession } from '../nvda.mjs';
import { lifetimeMs } from '../serve.mjs';
import { windowsSession } from './desktop.mjs';

export function runnerBudget(env, now = Date.now()) {
  const startedAt = Number(env.JOB_STARTED_AT) * 1000;
  const remaining = startedAt + lifetimeMs - now;
  if (
    env.GITHUB_ACTIONS !== 'true' ||
    env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    env.RUNNER_OS !== 'Windows' ||
    env.RUNNER_ARCH !== 'X64' ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    !/^[1-9][0-9]*$/.test(env.GITHUB_ACTOR_ID) ||
    !env.GITHUB_ACTOR || env.GITHUB_ACTOR.endsWith('[bot]') ||
    env.GITHUB_RUN_ATTEMPT !== '1' ||
    env.WORKFLOW_REPOSITORY !== 'AccessLint/screen-reader-lab' ||
    !/^[0-9a-f]{40}$/.test(env.WORKFLOW_SHA) ||
    !Number.isSafeInteger(startedAt) ||
    startedAt > now ||
    remaining <= 0
  ) {
    throw new Error('Unsupported or expired runner.');
  }
  return remaining;
}

async function main() {
  if (process.argv.length !== 2 || process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Expected an isolated Windows runner.');
  }
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort());
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(runnerBudget(process.env))]);
  const lease = await claimNvdaSession(process.env, signal);
  if (lease) {
    await runSession(lease, signal, await windowsSession());
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    process.exit(1);
  }
}
