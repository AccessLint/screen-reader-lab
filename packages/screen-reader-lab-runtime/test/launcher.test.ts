import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runtimeFixture } from './runtime-fixture.ts';

const mac = { skip: process.platform !== 'darwin' };

test('the hosted launcher handles help and rejects unsupported commands offline', mac, (t) => {
  const { home, launcher } = runtimeFixture(t);

  function run(...args: string[]) {
    const result = spawnSync(launcher, args, {
      env: { HOME: home },
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.ifError(result.error);

    return result;
  }

  for (const args of [['--help'], ['hosted', '--help'], ['hosted', 'connect', '--help']]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.ok(result.stdout.includes('screen-reader-lab hosted'));
  }
  const version = run('--version');
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stdout, /\b1\b/);
  for (const args of [
    [],
    ['unknown'],
    ['connect'],
    ['hosted'],
    ['hosted', 'unknown'],
    ['hosted', 'connect', '--bad'],
    ['local', 'setup'],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 2, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /screen-reader-lab/);
  }
  assert.equal(existsSync(join(home, 'calls')), false);
  assert.equal(existsSync(join(home, 'Library')), false);
});
