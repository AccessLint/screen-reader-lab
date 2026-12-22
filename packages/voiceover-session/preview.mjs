import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const accessDenied = 2;
const accessRevoked = 6;

export function validSafariWindow({ bundleId, processId, windowId }) {
  return (
    bundleId === 'com.apple.Safari' &&
    Number.isInteger(processId) &&
    processId > 0 &&
    processId <= 0x7fffffff &&
    Number.isInteger(windowId) &&
    windowId > 0 &&
    windowId <= 0xffffffff
  );
}

async function windowHelper(args, signal) {
  const { RUNNER_TEMP, RUNNER_ENVIRONMENT, GITHUB_EVENT_NAME, WORKFLOW_REPOSITORY } = process.env;
  const { stdout } = await run(join(RUNNER_TEMP, 'window-preview'), args, {
    env: { RUNNER_ENVIRONMENT, GITHUB_EVENT_NAME, WORKFLOW_REPOSITORY },
    encoding: 'buffer',
    maxBuffer: 300_000,
    timeout: 4000,
    signal,
  });
  return stdout;
}

async function windowFrame(session, helper, signal) {
  const before = await session.window({ signal });
  if (!validSafariWindow(before)) {
    return;
  }
  const image = await helper([String(before.processId), String(before.windowId)], signal);
  signal.throwIfAborted();
  const after = await session.window({ signal });
  if (
    validSafariWindow(after) &&
    after.processId === before.processId &&
    after.windowId === before.windowId
  ) {
    return image.toString('base64');
  }
}

export async function preparePreview(sdk, signal, helper = windowHelper) {
  try {
    await helper(['--check'], signal);
    return (session) => (deadline) => windowFrame(session, helper, deadline);
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== accessDenied) {
      return;
    }
  }

  try {
    await sdk.authorizePreview({ prompt: false, signal });
    return (session) => session.preview?.bind(session);
  } catch {
    return;
  }
}

function validFrame(frame) {
  if (typeof frame !== 'string' || frame.length > 400_000 || !frame.startsWith('/9j/')) {
    return false;
  }
  const jpeg = Buffer.from(frame, 'base64');
  return jpeg.toString('base64') === frame && jpeg.at(-2) === 0xff && jpeg.at(-1) === 0xd9;
}

export async function captureFrame(capture, signal, sessionSignal) {
  const deadline = AbortSignal.any([signal, sessionSignal, AbortSignal.timeout(4500)]);
  try {
    deadline.throwIfAborted();
    const frame = await capture(deadline);
    deadline.throwIfAborted();
    return validFrame(frame) ? { frame } : { lostAccess: frame === null };
  } catch (error) {
    return { lostAccess: error?.code === accessRevoked };
  }
}
