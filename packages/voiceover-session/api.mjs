import { openTunnel, validPath } from './tunnel.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'https://app.accesslint.com';
const requestId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function validToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._~+/=-]{16,16384}$/.test(value);
}

async function json(response) {
  if (!response.ok || !response.body) {
    throw new Error('Request rejected.');
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 32_768) {
      throw new Error('Response too large.');
    }
    chunks.push(chunk);
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function jobIdentity(env, send, signal, reader) {
  const endpoint = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const token = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  delete env.ACTIONS_ID_TOKEN_REQUEST_URL;
  delete env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  delete env.ACTIONS_RUNTIME_TOKEN;
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;

  const url = new URL(endpoint);
  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.actions.githubusercontent.com') ||
    url.username ||
    url.password ||
    url.port ||
    !validToken(token)
  ) {
    throw new Error('Missing trusted GitHub job identity.');
  }

  url.searchParams.set('audience', origin + '/' + reader + '-cloud');
  const response = await send(url, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    headers: { Authorization: 'Bearer ' + token },
  });
  const { value } = await json(response);
  if (!validToken(value)) {
    throw new Error('Missing job identity.');
  }

  return value;
}

export function claimSession(env, signal, options) {
  return claim('voiceover', env, signal, options);
}

export function claimNvdaSession(env, signal, options) {
  return claim('nvda', env, signal, options);
}

async function claim(reader, env, signal, { send = fetch, pause = delay, connect } = {}) {
  const id = env.REQUEST_ID;
  delete env.REQUEST_ID;
  if (!requestId.test(id)) {
    throw new Error('Invalid request ID.');
  }
  const base = origin + '/api/v1/' + reader + '_cloud_workers/' + id + '/';

  async function post(action, token, body, deadline) {
    const options = {
      method: 'POST',
      redirect: 'error',
      body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    };
    for (let attempt = 0; ; attempt++) {
      deadline.throwIfAborted();
      const response = await send(base + action, {
        ...options,
        signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)]),
      }).catch(() => undefined);
      if (response && response.status < 500) {
        return response;
      }
      if (attempt || action === 'claim') {
        throw new Error('Worker connection lost.');
      }
      await pause(300, undefined, { signal: deadline });
    }
  }

  signal.throwIfAborted();
  const identity = await jobIdentity(env, send, signal, reader);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  for (;;) {
    const response = await post('claim', identity, {}, deadline);
    if (response.status === 410) {
      return;
    }
    if (response.status === 409) {
      await pause(2000, undefined, { signal: deadline });
      continue;
    }
    const payload = await json(response);
    const { token, url, expires_at, tunnel } = payload;
    if (
      !validToken(token) ||
      !Number.isSafeInteger(expires_at * 1000) ||
      !Number.isInteger(expires_at)
    ) {
      throw new Error('Invalid lease.');
    }

    let target;
    if (reader === 'nvda') {
      if (payload.reader !== reader || payload.browser !== 'chrome' || 'url' in payload ||
          !tunnel || Object.keys(tunnel).length !== 2 || typeof tunnel.id !== 'string' ||
          !requestId.test(tunnel.id) || !validPath(tunnel.path)) {
        throw new Error('Expected an NVDA Chrome tunnel.');
      }
      target = {
        reader, browser: payload.browser,
        openTunnel: (signal) => openTunnel(tunnel, { sessionId: id, token, signal, connect }),
      };
    } else {
      if (payload.reader !== undefined && payload.reader !== reader) {
        throw new Error('Unexpected screen reader.');
      }
      target = {
        url,
        async approveDestination(url, signal, commandId) {
          const response = await post('redirect', token, { url, commandId }, signal);
          if (response.status !== 204) {
            throw new Error('Destination not approved.');
          }
        },
      };
    }
    return {
      ...target,
      expiresAt: expires_at * 1000,
      async poll(message, signal) {
        return json(await post('poll', token, message, signal));
      },
      async finish(message) {
        const response = await post('finish', token, message, AbortSignal.timeout(8000));
        if (response.status !== 204) {
          throw new Error('Cleanup not acknowledged.');
        }
      },
    };
  }
}
