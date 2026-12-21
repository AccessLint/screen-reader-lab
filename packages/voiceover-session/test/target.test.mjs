import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvedPage, pageApproval } from '../target.mjs';

const initial = new URL('https://example.org/');
const resolve = async () => [{ address: '93.184.216.34' }, { address: '2606:4700:4700::1111' }];

test('allows simple public HTTPS destinations only', async () => {
  const page = await approvedPage('https://example.org/help', resolve);
  assert.equal(page.href, 'https://example.org/help');
  for (const url of [
    'http://example.org',
    'https://example.org/../page',
    'https://127.0.0.1',
    'https://example.org:443/',
    'https://example.org/#heading',
    'https://example.org/?id=3',
    'https://user@example.org',
    'https://example.local',
    'https://example.org/' + 'x'.repeat(2048),
  ]) {
    await assert.rejects(approvedPage(url, resolve));
  }
});

test('requires every DNS result to be public', async () => {
  await assert.rejects(approvedPage(initial.href, async () => []));
  for (const address of [
    '127.0.0.1',
    '10.0.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '2001:db8::1',
    'fe80::1',
    'fc00::1',
  ]) {
    await assert.rejects(
      approvedPage(initial.href, async () => [...(await resolve()), { address }]),
    );
  }
});

test('asks the service for each navigation and landing page and rejects denied redirects', async () => {
  const { signal } = new AbortController();
  const approvals = [];
  const lease = {
    async approveDestination(url, signal, id) {
      approvals.push([url, id]);
      if (url.endsWith('/denied')) {
        throw new Error('Denied.');
      }
    },
  };
  const approval = pageApproval(lease, resolve, initial);
  assert.equal(await approval.check(initial.href, { signal }), true);
  assert.equal(await approval.check(initial.href + 'changed', { signal }), false);
  assert.equal(
    await approval.check(initial.href + 'denied', { signal, redirectedFrom: initial.href }),
    false,
  );
  assert.equal(approval.hrefFor(), initial.href);
  const commandId = 'change';
  const destination = initial.href + 'destination';
  const landing = initial.href + 'final';
  assert.equal(await approval.check(destination, { signal, commandId }), true);
  assert.equal(
    await approval.check(landing, { signal, commandId, redirectedFrom: destination }),
    true,
  );
  assert.equal(await approval.check('https://127.0.0.1', { signal, commandId }), false);
  assert.equal(approval.hrefFor(commandId), landing);
  assert.equal(approval.hrefFor('other'), undefined);
  assert.deepEqual(approvals, [
    [initial.href + 'denied', undefined],
    [destination, commandId],
    [landing, commandId],
  ]);
});
