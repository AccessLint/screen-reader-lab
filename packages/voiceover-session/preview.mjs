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

export async function hasPreviewAccess(sdk, signal) {
  try {
    await sdk.authorizePreview({ prompt: false, signal });
    return true;
  } catch {
    return false;
  }
}

function validFrame(frame) {
  if (typeof frame !== 'string' || frame.length > 400_000 || !frame.startsWith('/9j/')) {
    return false;
  }
  const jpeg = Buffer.from(frame, 'base64');
  return jpeg.toString('base64') === frame && jpeg.at(-2) === 0xff && jpeg.at(-1) === 0xd9;
}

export async function captureFrame(session, signal) {
  const deadline = AbortSignal.any([signal, session.signal, AbortSignal.timeout(4500)]);
  try {
    deadline.throwIfAborted();
    const frame = await session.preview(deadline);
    deadline.throwIfAborted();
    return validFrame(frame) ? { frame } : { lostAccess: frame === null };
  } catch {
    return {};
  }
}
