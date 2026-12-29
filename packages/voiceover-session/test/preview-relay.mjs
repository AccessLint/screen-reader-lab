import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { claimNvdaSession, claimSession } from '../api.mjs';

export async function previewRelay(html, reader = 'nvda') {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const token = randomUUID();
  const sessionId = randomUUID();
  const target = { id: randomUUID(), path: '/reading-list' };
  const requests = [];
  server.on('connection', (socket, request) => {
    assert.equal(request.headers.authorization, 'Bearer ' + token);
    socket.on('message', (bytes) => {
      const { identifier, command, data } = JSON.parse(bytes);
      assert.deepEqual(JSON.parse(identifier), {
        channel: 'VoiceoverTunnelChannel', role: 'worker', id: target.id, session_id: sessionId,
      });
      if (command === 'subscribe') {
        return socket.send(JSON.stringify({ type: 'confirm_subscription', identifier }));
      }
      assert.equal(command, 'message');
      const { request_id, path, action } = JSON.parse(data);
      assert.equal(action, 'relay');
      requests.push(path);
      const reply = path === target.path
        ? { status: 200, type: 'text/html', body: html.toString('base64') }
        : { status: 404 };
      socket.send(JSON.stringify({ identifier, message: { request_id, ...reply } }));
    });
    socket.send(JSON.stringify({ type: 'welcome' }));
  });
  return {
    requests,
    claim(signal, worker) {
      const identity = randomUUID();
      const env = {
        REQUEST_ID: sessionId,
        ACTIONS_ID_TOKEN_REQUEST_URL: 'https://test.actions.githubusercontent.com/identity',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: randomUUID(),
      };
      const claim = reader === 'nvda' ? claimNvdaSession : claimSession;
      const base = 'https://app.accesslint.com/api/v1/' + reader + '_cloud_workers/' + sessionId + '/';
      return claim(env, signal, {
        async send(endpoint, options) {
          if (endpoint instanceof URL) {
            assert.equal(endpoint.searchParams.get('audience'), 'https://app.accesslint.com/' + reader + '-cloud');
            return Response.json({ value: identity });
          }
          if (endpoint === base + 'claim') {
            assert.equal(options.headers.Authorization, 'Bearer ' + identity);
            return Response.json({
              ...(reader === 'nvda' && { reader, browser: 'chrome' }), tunnel: target,
              token, expires_at: Math.floor(Date.now() / 1000) + 120,
            });
          }
          assert.equal(options.headers.Authorization, 'Bearer ' + token);
          const payload = JSON.parse(options.body);
          if (endpoint === base + 'poll') return Response.json(await worker.poll(payload));
          assert.equal(endpoint, base + 'finish');
          await worker.finish(payload);
          return new Response(null, { status: 204 });
        },
        connect: (_, options) => new WebSocket(
          'ws://127.0.0.1:' + server.address().port, 'actioncable-v1-json', options,
        ),
      });
    },
    close() {
      for (const client of server.clients) client.terminate();
      server.close();
    },
  };
}
