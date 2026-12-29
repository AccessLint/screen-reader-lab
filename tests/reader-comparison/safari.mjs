import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

export async function safari(url, data, test) {
  const socket = createServer();
  await once(socket.listen(0, '127.0.0.1'), 'listening');
  const port = socket.address().port;
  socket.close();
  await once(socket, 'close');
  const child = spawn('/usr/bin/safaridriver', ['--port', String(port)], { stdio: 'ignore' });
  const exit = once(child, 'exit');
  const endpoint = 'http://127.0.0.1:' + port;
  let session;
  async function request(method, path, body) {
    const res = await fetch(endpoint + path, {
      method,
      headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35000),
      redirect: 'error',
    });
    const value = (await res.json()).value;
    if (!res.ok) throw new Error('Safari driver: ' + value?.error);
    return value;
  }
  try {
    for (let i = 0; i < 80; i++) {
      if (await request('GET', '/status').catch(() => false)) break;
      await wait(100);
    }
    const created = await request('POST', '/session', {
      capabilities: { alwaysMatch: { browserName: 'safari', platformName: 'macOS' } },
    });
    session = '/session/' + encodeURIComponent(created.sessionId);
    await request('POST', session + '/url', { url });
    await wait(1200);
    const inspect = async () => {
      assert.equal(await request('GET', session + '/url'), url);
      const state = await request('POST', session + '/execute/sync', {
        script:
          'return [document.hasFocus(),document.activeElement.id,document.querySelector("button").textContent]',
        args: [],
      });
      return state;
    };
    const verify = async () => {
      const state = await inspect();
      assert.equal(state[0], true);
      return state;
    };
    await test(verify, inspect);
  } finally {
    try {
      if (session) await request('DELETE', session);
    } finally {
      child.kill();
      await exit;
    }
    if (session) data.cleanup = 'verified';
  }
}
