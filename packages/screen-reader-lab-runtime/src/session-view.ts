import type { VoiceOverSession } from '@accesslint/voiceover';

type Sample = {
  cursorText?: string | null;
  lastPhrase?: string | null;
  source?: string;
};

export type RequestPreview = (signal: AbortSignal) => Promise<void>;
export type PreviewControl = { enabled: boolean; renew?: boolean };

const watchMs = 6000;
const frameIntervalMs = 400;

export function createSessionView(requestPreview?: RequestPreview) {
  let sample: Sample | undefined;
  let frame: string | undefined;
  let error: string | undefined;
  let expiresAt = 0;
  let expiry: NodeJS.Timeout | undefined;
  let captureTimer: NodeJS.Timeout | undefined;
  let pending: AbortController | undefined;

  function interrupt() {
    pending?.abort();
    frame = undefined;
  }

  function stop(message?: string) {
    clearTimeout(expiry);
    clearInterval(captureTimer);
    expiry = undefined;
    captureTimer = undefined;
    expiresAt = 0;
    error = message;
    interrupt();
  }

  function snapshot() {
    const watching = Date.now() < expiresAt;

    return { phase: 'ready', watching, sample, error, ...(watching && frame && { frame }) };
  }

  function renew() {
    expiresAt = Date.now() + watchMs;
    clearTimeout(expiry);
    expiry = setTimeout(stop, watchMs);
    expiry.unref();
  }

  async function run(
    session: VoiceOverSession,
    signal: AbortSignal | undefined,
    operation: (signal: AbortSignal) => Promise<void>,
    failure: string,
  ) {
    const controller = new AbortController();
    pending = controller;
    const cancelled = AbortSignal.any([
      controller.signal,
      session.signal,
      ...(signal ? [signal] : []),
    ]);
    const lifetime = AbortSignal.any([cancelled, AbortSignal.timeout(4500)]);
    try {
      lifetime.throwIfAborted();
      await operation(lifetime);
      lifetime.throwIfAborted();

      return true;
    } catch {
      if (!cancelled.aborted) {
        stop(failure);
      }

      return false;
    } finally {
      pending = undefined;
    }
  }

  return {
    snapshot,
    interrupt,
    close() {
      stop();
      sample = undefined;
    },
    observe({ cursorText, lastPhrase, source }: Sample) {
      sample = { cursorText, lastPhrase, source };
    },
    async preview(
      session: VoiceOverSession,
      { enabled, renew: renewal }: PreviewControl,
      signal: AbortSignal,
      active: () => boolean,
    ) {
      if (!enabled) {
        stop();

        return;
      }

      if (signal.aborted) {
        return;
      }

      if (Date.now() < expiresAt) {
        renew();

        return;
      }

      if (renewal || pending) {
        return;
      }

      stop();
      if (!session.preview) {
        error = 'This worker does not support live preview. Update the guest worker.';

        return;
      }

      if (requestPreview) {
        if (session.status().phase !== 'ready') {
          error = 'VoiceOver is busy. Choose Watch live again when the command finishes.';

          return;
        }

        const allowed = await run(
          session,
          signal,
          requestPreview,
          'Allow Screen Recording for Screen Reader Lab observer in the VM, return to Safari and choose Watch live again.',
        );
        if (!allowed || !active() || signal.aborted) {
          return;
        }
      }

      const capture = session.preview.bind(session);
      async function update(request?: AbortSignal) {
        if (!active() || Date.now() >= expiresAt) {
          stop();

          return;
        }

        if (pending) {
          return;
        }

        await run(
          session,
          request,
          async (lifetime) => {
            if (session.status().phase !== 'ready') {
              return;
            }

            const image = await capture(lifetime);
            lifetime.throwIfAborted();
            if (!image) {
              stop('Grant Screen Recording to Screen Reader Lab observer in the guest.');

              return;
            }
            frame = image;
          },
          'Could not capture the test window. Keep Safari in front and try again.',
        );
      }

      renew();
      captureTimer = setInterval(() => void update(), frameIntervalMs);
      captureTimer.unref();
      await update(signal);
      if (signal.aborted) {
        stop();
      }
    },
  };
}
