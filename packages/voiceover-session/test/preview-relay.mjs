import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import WebSocket, { WebSocketServer } from 'ws';
import { openTunnel } from '../tunnel.mjs';

export async function previewRelay(html) {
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
    openTunnel(signal) {
      return openTunnel(target, {
        signal, sessionId, token,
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
