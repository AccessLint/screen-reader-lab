import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import { test } from 'node:test';
import { appleEventsCommandSchema } from '@accesslint/voiceover';
import WebSocket, { WebSocketServer } from 'ws';
import { claimSession } from '../api.mjs';
import { runSession } from '../session.mjs';
import { openTunnel, validPath } from '../tunnel.mjs';

const entry = { id: randomUUID(), path: '/demo' };
const sessionId = randomUUID();
const token = randomUUID();
const body = Buffer.from('hello').toString('base64');
const html = { status: 200, type: 'text/html', body };
const css = { ...html, type: 'text/css' };

function claim(target, connect) {
  const env = {
    REQUEST_ID: sessionId,
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://host.actions.githubusercontent.com/identity',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: randomUUID(),
  };
  const replies = [
    Response.json({ value: randomUUID() }),
    Response.json({ token, expires_at: Math.floor(Date.now() / 1000) + 60, ...target }),
  ];
  return claimSession(env, new AbortController().signal, {
    send: async () => replies.shift(),
    connect,
  });
}

function get(url, path = entry.path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: url.port, path, ...options }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function fixture(t, respond, confirm = 'confirm_subscription') {
  const cable = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(cable, 'listening');
  const stop = new AbortController();
  const requests = [];
  let worker;
  let identifier;
  const send = (message) => worker.send(JSON.stringify({ identifier, message }));
  cable.on('connection', (socket, req) => {
    worker = socket;
    assert.equal(req.url, '/cable');
    assert.equal(req.headers.authorization, 'Bearer ' + token);
    assert.equal(req.headers.origin, 'https://app.accesslint.com');
    socket.on('message', (data) => {
      const frame = JSON.parse(data);
      if (frame.command === 'subscribe') {
        identifier = frame.identifier;
        assert.deepEqual(JSON.parse(identifier), {
          channel: 'VoiceoverTunnelChannel', role: 'worker', id: entry.id, session_id: sessionId,
        });
        socket.send(JSON.stringify({ type: confirm, identifier }));
        return;
      }
      assert.equal(frame.command, 'message');
      assert.equal(frame.identifier, identifier);
      const relay = JSON.parse(frame.data);
      assert.deepEqual(Object.keys(relay).sort(), ['accept', 'action', 'path', 'request_id']);
      assert.equal(relay.action, 'relay');
      assert.match(relay.request_id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
      requests.push(relay);
      const result = respond(relay, send);
      if (result) {
        send({ ...result, request_id: relay.request_id });
      }
    });
    socket.send(JSON.stringify({ type: 'welcome' }));
    socket.send(JSON.stringify({ type: 'ping', message: 1 }));
  });
  t.after(() => {
    stop.abort();
    worker?.terminate();
    cable.close();
  });
  const connect = (endpoint, options) => {
    assert.equal(endpoint, 'wss://app.accesslint.com/cable');
    assert.equal(options.followRedirects, false);
    assert.equal(options.perMessageDeflate, false);
    const url = 'ws://127.0.0.1:' + cable.address().port + '/cable';
    return new WebSocket(url, 'actioncable-v1-json', options);
  };
  const lease = await claim({ tunnel: entry }, connect);
  assert.equal(lease.approveDestination, undefined);
  assert.equal(lease.url, undefined);
  assert.ok(!JSON.stringify(lease).includes(token));
  return { lease, signal: stop.signal, requests, send, connect };
}

test('the authenticated claim accepts one explicit mode and a bounded ASCII path', async () => {
  for (const path of [
    '/', '/demo', '/Demo_2-3/file.css', '/demo/', '/' + 'a'.repeat(2047),
    '/@vite/client', '/@id/react', '/node_modules/.vite/deps/react.js?v=f0d2',
    '/src/a.css?import', '/x?next=/a/b&encoded=%2f%25', '/component%20file.tsx',
  ]) {
    assert.ok(validPath(path));
  }
  for (const path of [
    '', undefined, '/.hidden', '/a/../b', '//', '/a%2Fb', '/b#top', '/x?%0a', '/x%0D',
    '/é', '/x\\y', 'https://example.org/', '/' + 'a'.repeat(2048), '/%2evite', '/.env',
    '/@fs/path', '/%40FS/path', '/x%5cfile', '/%252e', '/%00', '/a b',
    '/a%', '/a?malformed=%zx', '/a%7f', '/a%ff', '/a%1c',
  ]) {
    assert.equal(validPath(path), false);
    await assert.rejects(claim({ tunnel: { ...entry, path } }));
  }
  for (const target of [
    {}, { url: null }, { tunnel: null }, { tunnel: entry, url: null },
    { tunnel: entry, url: 'https://example.org/' },
    { tunnel: { ...entry, id: 'invalid' } }, { tunnel: { ...entry, port: 80 } },
  ]) {
    await assert.rejects(claim(target));
  }
});

test('only a confirmed subscription can start a listener', async (t) => {
  const f = await fixture(t, () => html, 'reject_subscription');
  await assert.rejects(f.lease.openTunnel(f.signal));
  assert.equal(f.requests.length, 0);
});

test('the loopback listener relays only paths, accepts HEAD and refresh and enforces a sandbox', async (t) => {
  const f = await fixture(t, ({ path }) => path === entry.path ? html : css);
  const tunnel = await f.lease.openTunnel(f.signal);
  assert.equal(tunnel.url.hostname, '127.0.0.1');
  assert.equal(tunnel.url.pathname, '/demo');
  assert.equal(tunnel.loaded, false);
  const head = await get(tunnel.url, '/demo', { method: 'HEAD' });
  assert.equal(head.headers['content-length'], '5');
  assert.equal(head.body.length, 0);
  assert.equal(tunnel.loaded, false);
  const page = await get(tunnel.url, '/demo', { headers: { 'X-Private': 'test' } });
  assert.ok(tunnel.loaded);
  assert.equal(page.body.toString(), 'hello');
  assert.equal(page.headers['content-type'], 'text/html');
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  const csp = page.headers['content-security-policy'];
  assert.match(csp, /sandbox allow-scripts allow-same-origin;/);
  assert.match(csp, /script-src 'self' 'unsafe-inline'/);
  assert.match(csp, /style-src 'self' 'unsafe-inline'/);
  assert.doesNotMatch(csp, /unsafe-eval|allow-forms|wss?:/);
  assert.ok(csp.includes('connect-src ' + tunnel.url.origin + ';'));
  for (const directive of ['default-src', 'frame-src', 'form-action', 'base-uri']) {
    assert.ok(csp.includes(directive + " 'none'"));
  }
  assert.equal((await get(tunnel.url)).status, 200);
  assert.equal((await get(tunnel.url, '/x.css')).headers['content-type'], 'text/css');
  assert.equal(new Set(f.requests.map((r) => r.request_id)).size, 4);
  for (const [path, options] of [
    ['/demo', { method: 'POST' }],
    ['/demo', { headers: { Host: 'localhost:' + tunnel.url.port } }],
    ['/demo', { headers: { Cookie: 'a=b' } }],
    ['/demo', { headers: { Authorization: 'Bearer secret' } }],
    ['/x.css', { headers: { 'Sec-Fetch-Dest': 'document' } }],
    ['/../hidden'], ['/%2e%2e/secret'], ['/demo?q=%0d'], ['/.env'], ['//wrong'],
  ]) {
    assert.equal((await get(tunnel.url, path, options)).status, 403);
  }
  assert.equal(f.requests.length, 4);
  tunnel.close();
  await assert.rejects(get(tunnel.url));
});

test('rejects bad content, redirects and noncanonical encodings and bounds each decoded response', async (t) => {
  const limit = 2 * 1024 * 1024;
  const queue = [
    css, { ...css, type: 'application/xml' }, { status: 404 }, { status: 502 }, { status: 302, location: 'https://example.org' },
    { ...html, type: 'text/html; charset=utf-8' }, { ...html, body: 'bad!' },
    { ...html, body: '' }, { ...html, body: 'AA' }, { ...html, body: Buffer.alloc(limit + 1).toString('base64') },
    { ...html, body: Buffer.alloc(limit).toString('base64') },
  ];
  const f = await fixture(t, () => queue.shift());
  const tunnel = await f.lease.openTunnel(f.signal);
  for (const [i, status] of [502, 502, 404, 502, 502, 502, 502, 502, 502, 502].entries()) {
    const result = await get(tunnel.url, i === 1 ? '/x.css' : '/demo');
    assert.equal(result.status, status);
    assert.equal(result.headers.location, undefined);
    assert.equal(result.body.length, 0);
    assert.equal(tunnel.loaded, false);
  }
  assert.equal((await get(tunnel.url)).body.length, limit);
});

test('unknown replies cannot satisfy a request, and a lost relay times out', async (t) => {
  const f = await fixture(t, (_, send) => {
    send({ ...html, request_id: randomUUID() });
  });
  const tunnel = await openTunnel(entry, { ...f, sessionId, token, timeoutMs: 300 });
  assert.equal((await get(tunnel.url)).status, 502);
  assert.equal(f.requests.length, 1);
  const closed = once(tunnel.signal, 'abort');
  f.send({ closed: true });
  await closed;
  await assert.rejects(get(tunnel.url));
});

test('same-origin dev requests relay MIME preferences without raw headers', async (t) => {
  const f = await fixture(t, ({ accept }) => accept === 'html' ? html : css);
  const tunnel = await f.lease.openTunnel(f.signal);
  for (const [path, headers, expected] of [
    ['/demo', {}, 'html'],
    ['/partial', { Accept: 'text/html' }, 'html'],
    ['/api/items?limit=2', { Accept: 'application/json' }, 'json'],
    ['/x.css', { 'Sec-Fetch-Dest': 'style' }, 'css'],
    ['/x.css?import', { 'Sec-Fetch-Dest': 'script', Accept: 'text/css' }, 'any'],
    ['/@vite/client', { Accept: '*/*' }, 'any'],
    ['/node_modules/.vite/deps/react.js?v=1234', { Accept: '*/*' }, 'any'],
  ]) {
    const result = await get(tunnel.url, path, { headers: { Origin: tunnel.url.origin, ...headers } });
    assert.equal(result.status, 200);
    assert.equal(result.headers['access-control-allow-origin'], undefined);
    assert.equal(f.requests.at(-1).path, path);
    assert.equal(f.requests.at(-1).accept, expected);
  }
  const count = f.requests.length;
  for (const headers of [{ Origin: 'null' }, { Origin: 'https://example.org' }, { Upgrade: 'websocket' }]) {
    assert.equal((await get(tunnel.url, '/demo', { headers })).status, 403);
  }
  assert.equal(f.requests.length, count);
});

test('a burst of imports waits behind four concurrent requests', async (t) => {
  let active = 0;
  let peak = 0;
  const f = await fixture(t, ({ request_id }, send) => {
    peak = Math.max(peak, ++active);
    setTimeout(() => {
      active--;
      send({ ...css, request_id });
    }, 20);
  });
  const tunnel = await f.lease.openTunnel(f.signal);
  const replies = await Promise.all(Array.from({ length: 12 }, () => get(tunnel.url, '/app.css')));
  assert.ok(replies.every(reply => reply.status === 200));
  assert.equal(peak, 4);
});

test('the per-session request and decoded byte limits apply across paths', async (t) => {
  for (const count of [512, 16]) {
    const reply = count === 512 ? css : { ...css, body: Buffer.alloc(2 * 1024 * 1024).toString('base64') };
    const f = await fixture(t, () => reply);
    const tunnel = await f.lease.openTunnel(f.signal);
    for (let i = 0; i < count; i++) {
      assert.equal((await get(tunnel.url, '/asset.css?v=' + i)).status, 200);
    }
    assert.equal((await get(tunnel.url, '/too-many.css')).status, 502);
    assert.equal(f.requests.length, count);
    tunnel.close();
  }
});

async function simulateSession(t, respond = () => html) {
  const f = await fixture(t, respond);
  const events = [];
  const sdk = {
    appleEventsCommandSchema,
    async openVoiceOver(page, options) {
      assert.equal(options.navigation, 'exact-url');
      assert.equal(options.isolated, true);
      f.page = page;
      await get(page);
      return {
        url: page.href,
        signal: new AbortController().signal,
        capabilities: ['read', 'navigate'],
        window: async () => ({ bundleId: 'com.apple.Safari', processId: 1, windowId: 2 }),
        async run({ command }) {
          events.push(command.kind);
          return { outcome: 'completed', dispatch: 'sent', source: 'cursor-text', speech: 'demo' };
        },
        async close() {
          events.push('close');
          return { status: 'verified', browser: 'closed', voiceover: 'unchanged' };
        },
      };
    },
  };
  f.lease.finish = async ({ failed, cleanup }) => events.push({ failed, cleanup: cleanup.status });
  f.run = () => runSession(f.lease, f.signal, { sdk });
  f.events = events;
  return f;
}

test('the worker admits the exact HTML entry, handles reads and never advertises navigation', async (t) => {
  const f = await simulateSession(t);
  f.lease.poll = async (message) => {
    assert.equal(message.navigate, false);
    if (message.receipt) {
      assert.equal(message.receipt.speech, 'demo');
      return { action: 'close' };
    }
    return { action: 'command', commandId: 'one', command: { kind: 'read' } };
  };
  await f.run();
  assert.deepEqual(f.events, ['read', 'close', { failed: false, cleanup: 'verified' }]);
  await assert.rejects(get(f.page));
});

test('an unavailable entry and a navigation instruction both stop before input', async (t) => {
  for (const unavailable of [true, false]) {
    const f = await simulateSession(t, () => unavailable ? { status: 404 } : html);
    let polls = 0;
    f.lease.poll = async () => {
      polls++;
      return { action: 'command', commandId: 'one', command: { kind: 'navigate', url: 'https://example.org/' } };
    };
    await assert.rejects(f.run());
    assert.equal(polls, unavailable ? 0 : 1);
    assert.deepEqual(f.events, ['close', { failed: true, cleanup: 'verified' }]);
    await assert.rejects(get(f.page));
  }
});

test('a closed tunnel or expired lease interrupts polling and disposes the listener', async (t) => {
  for (const expired of [false, true]) {
    const f = await simulateSession(t);
    if (expired) {
      f.lease.expiresAt = Date.now() + 500;
    }
    f.lease.poll = async (_, signal) => {
      if (!expired) {
        f.send({ closed: true });
      }
      await once(signal, 'abort');
      signal.throwIfAborted();
    };
    await assert.rejects(f.run());
    assert.deepEqual(f.events, ['close', { failed: true, cleanup: 'verified' }]);
    await assert.rejects(get(f.page));
  }
});
