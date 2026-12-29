import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import WebSocket from 'ws';

const byteLimit = 2 * 1024 * 1024;
const encodedLimit = 4 * Math.ceil(byteLimit / 3);
const contentTypes = new Set([
  'text/html',
  'text/css',
  'text/javascript',
  'application/javascript',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'image/x-icon',
  'font/woff',
  'font/woff2',
]);

const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
};

function contentPolicy(origin) {
  return [
    'sandbox allow-scripts allow-same-origin',
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    'connect-src ' + origin,
    "worker-src 'none'",
    "object-src 'none'",
  ].join('; ');
}

export function validPath(path) {
  if (
    typeof path !== 'string' ||
    path.length > 2048 ||
    !/^\/(?!\/)[!-~]*$/.test(path) ||
    /[#\\]|%(?![a-f0-9]{2})|%0[ad]/i.test(path)
  ) {
    return false;
  }
  try {
    const segments = path.split('?', 1)[0].split('/');
    return segments.every((part) => {
      const value = decodeURIComponent(part);
      return (
        (!value.startsWith('.') || part === '.vite') &&
        value.toLowerCase() !== '@fs' &&
        !/[\/\\%\p{Cc}]/u.test(value)
      );
    });
  } catch {
    return false;
  }
}

function acceptType(request, entry) {
  const destination = request.headers['sec-fetch-dest'];
  const accept = request.headers.accept?.toLowerCase() ?? '';
  if (entry || destination === 'document') {
    return 'html';
  }
  if (destination === 'script') {
    return 'any';
  }
  if (accept.includes('text/html')) {
    return 'html';
  }
  if (destination === 'style' || accept.includes('text/css')) {
    return 'css';
  }
  return accept.includes('application/json') ? 'json' : 'any';
}

function decode(message, entry) {
  const { type, body } = message;
  if (
    message.status !== 200 ||
    (entry ? type !== 'text/html' : !contentTypes.has(type)) ||
    typeof body !== 'string' ||
    body.length > encodedLimit
  ) {
    return;
  }
  const bytes = Buffer.from(body, 'base64');
  if (bytes.length <= byteLimit && bytes.toString('base64') === body) {
    return bytes;
  }
}

function connectCable(endpoint, options) {
  return new WebSocket(endpoint, 'actioncable-v1-json', options);
}

function reject(response, status = 502) {
  response.writeHead(status, { ...headers, 'Content-Length': 0 });
  response.end();
}

export async function openTunnel(
  { id, path },
  { sessionId, token, signal, connect = connectCable, timeoutMs = 10_000 },
) {
  signal.throwIfAborted();
  const identifier = JSON.stringify({
    channel: 'VoiceoverTunnelChannel',
    role: 'worker',
    id,
    session_id: sessionId,
  });
  const socket = connect('wss://app.accesslint.com/cable', {
    origin: 'https://app.accesslint.com',
    headers: { Authorization: 'Bearer ' + token },
    followRedirects: false,
    perMessageDeflate: false,
    handshakeTimeout: timeoutMs,
    maxPayload: encodedLimit + 4096,
  });
  const pending = new Map();
  const stop = new AbortController();
  const ready = Promise.withResolvers();
  const startup = setTimeout(close, timeoutMs);
  let phase = 'welcome';
  let authority;
  let remainingBytes = 32 * 1024 * 1024;
  let remainingRequests = 512;
  let loaded = false;
  const server = createServer({ requestTimeout: timeoutMs, headersTimeout: timeoutMs }, relay);
  server.maxConnections = 32;
  server.setTimeout(timeoutMs + 1000);
  server.on('error', close);
  socket.on('close', close);
  socket.on('error', close);
  socket.on('message', receive);
  signal.addEventListener('abort', close, { once: true });

  function close() {
    if (stop.signal.aborted) {
      return;
    }
    clearTimeout(startup);
    signal.removeEventListener('abort', close);
    stop.abort();
    ready.reject(new Error('Tunnel unavailable.'));
    server.close();
    server.closeAllConnections();
    socket.terminate();
    for (const { timer } of pending.values()) {
      clearTimeout(timer);
    }
    pending.clear();
  }

  function send(frame) {
    socket.send(JSON.stringify(frame), (error) => {
      if (error) {
        close();
      }
    });
  }

  function dispatch() {
    if (stop.signal.aborted || remainingBytes <= 0) {
      return;
    }
    let active = 0;
    for (const [request_id, request] of pending) {
      if (!request.sent) {
        request.sent = true;
        send({
          command: 'message',
          identifier,
          data: JSON.stringify({
            action: 'relay',
            request_id,
            path: request.path,
            accept: request.accept,
          }),
        });
      }
      if (++active === 4) {
        break;
      }
    }
  }

  function release(request_id) {
    const request = pending.get(request_id);
    if (request) {
      clearTimeout(request.timer);
      pending.delete(request_id);
      dispatch();
    }
  }

  function receive(data, binary) {
    if (binary || stop.signal.aborted) {
      return close();
    }
    try {
      const frame = JSON.parse(data.toString());
      if (frame.type === 'ping') {
        return;
      }
      if (phase === 'welcome' && frame.type === 'welcome') {
        phase = 'subscribing';
        return send({ command: 'subscribe', identifier });
      }
      if (frame.identifier !== identifier) {
        return close();
      }
      if (phase === 'subscribing' && frame.type === 'confirm_subscription') {
        phase = 'ready';
        clearTimeout(startup);
        return ready.resolve();
      }
      const { message } = frame;
      if (phase !== 'ready' || frame.type || !message || message.closed === true) {
        return close();
      }
      const request = pending.get(message.request_id);
      if (!request?.sent) {
        return;
      }
      const { response, entry, method } = request;
      const bytes = decode(message, entry);
      if (!bytes || bytes.length > remainingBytes || (entry && !bytes.length)) {
        release(message.request_id);
        return reject(response, message.status === 404 ? 404 : 502);
      }
      remainingBytes -= bytes.length;
      release(message.request_id);
      response.writeHead(200, {
        ...headers,
        'Content-Security-Policy': contentPolicy('http://' + authority),
        'Content-Type': message.type,
        'Content-Length': bytes.length,
      });
      response.end(bytes);
      if (entry && method === 'GET') {
        loaded = true;
      }
    } catch {
      close();
    }
  }

  function relay(request, response) {
    const { url, method } = request;
    const entry = url === path;
    if (
      !authority ||
      request.headers.host !== authority ||
      request.headersDistinct.host?.length !== 1 ||
      (method !== 'GET' && method !== 'HEAD') ||
      !validPath(url) ||
      (!entry && request.headers['sec-fetch-dest'] === 'document') ||
      (request.headers.origin !== undefined && request.headers.origin !== 'http://' + authority) ||
      request.headers['sec-fetch-site'] === 'cross-site' ||
      request.headers.upgrade !== undefined ||
      request.headers.authorization !== undefined ||
      request.headers['proxy-authorization'] !== undefined ||
      request.headers.cookie !== undefined ||
      request.headers['transfer-encoding'] !== undefined ||
      (request.headers['content-length'] ?? '0') !== '0'
    ) {
      return reject(response, 403);
    }
    if (stop.signal.aborted || remainingRequests <= 0 || remainingBytes <= 0 || pending.size >= 32) {
      return reject(response);
    }
    remainingRequests--;
    const request_id = randomUUID();
    const timer = setTimeout(() => {
      release(request_id);
      reject(response);
    }, timeoutMs);
    pending.set(request_id, {
      timer,
      response,
      entry,
      method,
      path: url,
      accept: acceptType(request, entry),
      sent: false,
    });
    response.once('close', () => release(request_id));
    dispatch();
  }

  try {
    await ready.promise;
    stop.signal.throwIfAborted();
    server.listen({ host: '127.0.0.1', port: 0, signal: stop.signal });
    await once(server, 'listening', { signal: stop.signal });
    authority = '127.0.0.1:' + server.address().port;
    return {
      url: new URL('http://' + authority + path),
      signal: stop.signal,
      get loaded() {
        return loaded;
      },
      close,
    };
  } catch {
    close();
    throw new Error('Tunnel unavailable.');
  }
}
