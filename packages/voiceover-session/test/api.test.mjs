import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { claimSession } from '../api.mjs';

const signal = new AbortController().signal;
const service = 'https://app.accesslint.com';
const credentials = () => ({
  REQUEST_ID: randomUUID(),
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://host.actions.githubusercontent.com/identity?version=1',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: randomUUID(),
  ACTIONS_RUNTIME_TOKEN: randomUUID(),
  GH_TOKEN: randomUUID(),
  GITHUB_TOKEN: randomUUID(),
});

test('scopes identity to the claim and the lease to this session', async () => {
  const env = credentials();
  const { ACTIONS_ID_TOKEN_REQUEST_TOKEN, REQUEST_ID } = env;
  const base = service + '/api/v1/voiceover_cloud_workers/' + REQUEST_ID + '/';
  const identity = randomUUID();
  const token = randomUUID();
  const url = 'https://example.org/';
  const expires_at = Math.floor(Date.now() / 1000) + 60;
  const requests = [];
  const responses = [
    Response.json({ value: identity }),
    new Response(null, { status: 409 }),
    Response.json({ token, url, expires_at }),
    new Response(null, { status: 204 }),
    new Response(null, { status: 503 }),
    Response.json({ action: 'close' }),
    new Response(null, { status: 204 }),
  ];
  const lease = await claimSession(env, signal, {
    pause: async () => {},
    async send(endpoint, options) {
      requests.push([endpoint, options]);
      return responses.shift();
    },
  });

  assert.deepEqual(env, {});
  assert.equal(lease.reader, 'voiceover');
  assert.equal(lease.browser, 'safari');
  assert.equal(lease.url, url);
  assert.equal(lease.expiresAt, expires_at * 1000);
  await lease.approveDestination(url, signal, 'navigation');
  const ready = { ready: true, navigate: true };
  assert.deepEqual(await lease.poll(ready, signal), { action: 'close' });
  const report = { cleanup: { status: 'unverified' }, failed: true };
  await lease.finish(report);

  const [endpoint, options] = requests.shift();
  assert.equal(endpoint.origin, 'https://host.actions.githubusercontent.com');
  assert.equal(endpoint.searchParams.get('audience'), service + '/voiceover-cloud');
  assert.equal(options.headers.Authorization, 'Bearer ' + ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  assert.equal(options.redirect, 'error');
  const actions = ['claim', 'claim', 'redirect', 'poll', 'poll', 'finish'];
  const payloads = [{}, {}, { url, commandId: 'navigation' }, ready, ready, report];
  assert.equal(requests.length, actions.length);
  for (const [index, [route, request]] of requests.entries()) {
    assert.equal(route, base + actions[index]);
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.deepEqual(JSON.parse(request.body), payloads[index]);
    const key = actions[index] === 'claim' ? identity : token;
    assert.equal(request.headers.Authorization, 'Bearer ' + key);
  }
});

test('rejects invalid IDs and untrusted identity endpoints before any network request', async () => {
  const sent = [];
  for (const override of [
    { REQUEST_ID: '../elsewhere' },
    { ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'missing' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: 'http://host.actions.githubusercontent.com/identity' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://host.actions.githubusercontent.com.evil.test' },
    { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://host.actions.githubusercontent.com:8443/' },
  ]) {
    await assert.rejects(
      claimSession({ ...credentials(), ...override }, signal, {
        send: async (url) => sent.push(url),
      }),
    );
  }
  assert.deepEqual(sent, []);
});

test('does not replay an uncertain claim or accept malformed credentials', async () => {
  for (const response of [
    undefined,
    new Response(null, { status: 500 }),
    new Response(null, { status: 401 }),
    Response.json({ token: 'short', expires_at: 1 }),
    Response.json({ token: randomUUID(), expires_at: '1' }),
    Response.json({ token: randomUUID(), expires_at: 1, extra: 'a'.repeat(32_768) }),
  ]) {
    let calls = 0;
    await assert.rejects(
      claimSession(credentials(), signal, {
        async send() {
          calls++;
          return calls === 1 ? Response.json({ value: randomUUID() }) : response;
        },
      }),
    );
    assert.equal(calls, 2);
  }
});

test('a revoked request ends without a lease', async () => {
  const replies = [Response.json({ value: randomUUID() }), new Response(null, { status: 410 })];
  const result = await claimSession(credentials(), signal, { send: async () => replies.shift() });
  assert.equal(result, undefined);
  assert.equal(replies.length, 0);
});

test('cancellation interrupts claim progress', async () => {
  const stop = new AbortController();
  const replies = [Response.json({ value: randomUUID() }), new Response(null, { status: 409 })];
  await assert.rejects(
    claimSession(credentials(), stop.signal, {
      send: async () => replies.shift(),
      pause: async () => stop.abort(),
    }),
    { name: 'AbortError' },
  );
  assert.equal(replies.length, 0);
});
