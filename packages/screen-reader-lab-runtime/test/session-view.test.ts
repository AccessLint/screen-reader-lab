import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { createSessionServer, viewUri } from '../src/mcp-server.ts';

test('widget discovery is local and only opening a session renders the widget', async (t) => {
  const unexpected = () => {
    throw new Error('Discovery should not start a VM.');
  };
  const server = createSessionServer({
    open: unexpected,
    command: unexpected,
    status: unexpected,
    close: unexpected,
    view: unexpected,
    preview: unexpected,
    widget: () => readFileSync(new URL('../deploy/session.html', import.meta.url), 'utf8'),
  });
  const [host, endpoint] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'session-widget-test', version: '1' });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(endpoint);
  await client.connect(host);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.find((tool) => tool.name === 'voiceover_session_open')?._meta?.ui, {
    resourceUri: viewUri,
  });
  for (const name of ['voiceover_session_preview', 'voiceover_session_view']) {
    assert.deepEqual(tools.find((tool) => tool.name === name)?._meta?.ui, { visibility: ['app'] });
  }
  const resource = await client.readResource({ uri: viewUri });
  const content = resource.contents[0];
  assert.ok(content && 'text' in content);
  assert.equal(content.mimeType, 'text/html;profile=mcp-app');
  assert.match(String(content.text), /Watch live/);
  assert.doesNotMatch(String(content.text), /getDisplayMedia|window picker/);
});

test('widget polling never starts or reschedules preview renewal', async () => {
  const html = readFileSync(new URL('../deploy/session.html', import.meta.url), 'utf8');
  const script = html.split('<script>')[1]?.split('</script>')[0];
  assert.ok(script);
  const elements = new Map();
  const timers = new Map<() => void, number>();
  const messages: { id: number; params: { name: string; arguments: unknown } }[] = [];
  const parent = { postMessage: (message: (typeof messages)[number]) => messages.push(message) };
  let receive: (event: unknown) => void;
  function getElementById(id: string) {
    if (!elements.has(id)) {
      const attributes = new Map();
      elements.set(id, {
        classList: { toggle() {} },
        setAttribute: (key: string, value: string) => attributes.set(key, value),
        removeAttribute: (key: string) => attributes.delete(key),
        hasAttribute: (key: string) => attributes.has(key),
        getAttribute: (key: string) => attributes.get(key),
      });
    }

    return elements.get(id);
  }

  runInNewContext(script, {
    parent,
    URL,
    window: {
      addEventListener(_: string, listener: typeof receive) {
        receive = listener;
      },
    },
    document: { getElementById },
    setTimeout(callback: () => void, ms: number) {
      timers.set(callback, ms);

      return callback;
    },
    clearTimeout: (callback: () => void) => timers.delete(callback),
  });
  function send(message: object) {
    receive({ source: parent, data: { jsonrpc: '2.0', ...message } });
  }

  function respond(watching: boolean) {
    send({ id: messages.at(-1)?.id, result: { _meta: { phase: 'ready', watching } } });

    return new Promise<void>((resolve) => setImmediate(resolve));
  }

  function scheduled(ms: number) {
    return [...timers].find(([, delay]) => delay === ms)?.[0];
  }

  const sessionId = 'session';
  const opened = { sessionId, outcome: 'opened', url: 'https://fixture.test/', sessionView: true };
  send({ method: 'ui/notifications/tool-result', params: { structuredContent: opened } });
  await respond(true);
  assert.equal(scheduled(3000), undefined);
  const watch = getElementById('watch');
  watch.onclick();
  await respond(true);
  const renew = scheduled(3000);
  assert.ok(renew);
  for (let index = 0; index < 5; index++) {
    const poll = scheduled(400);
    assert.ok(poll);
    poll();
    assert.equal(messages.at(-1)?.params.name, 'voiceover_session_view');
    await respond(true);
    assert.equal(scheduled(3000), renew);
  }
  renew();
  assert.equal(messages.at(-1)?.params.name, 'voiceover_session_preview');
  assert.deepEqual(
    { ...(messages.at(-1)?.params.arguments as object) },
    { sessionId, enabled: true, renew: true },
  );
  watch.onclick();
  await respond(false);
  assert.equal(scheduled(3000), undefined);
  const count = messages.length;
  renew();
  assert.equal(messages.length, count);
});
