import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const mac = { skip: process.platform !== 'darwin' || process.arch !== 'arm64' };
const recipe = fileURLToPath(new URL('../tart/', import.meta.url));

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'Tart recipe '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const template = join(home, 'screen-reader-lab-template');
  const tart = join(home, 'tart');
  copyFileSync(new URL('./template-tart.sh', import.meta.url), tart);
  chmodSync(tart, 0o700);
  const archive = join(home, 'tools.zip');
  const data = Buffer.alloc(4 * 1024 * 1024 + 37, 7);
  const checksum = createHash('sha256').update(data).digest('hex');
  writeFileSync(archive, data);
  writeFileSync(`${archive}.sha256`, `${checksum}  tools.zip\n`);

  function build(...args: string[]) {
    const result = spawnSync('/bin/bash', [join(recipe, 'build.sh'), ...args, archive], {
      env: { HOME: home, PATH: `${home}:/usr/bin:/bin:/usr/sbin:/sbin` },
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.ifError(result.error);

    return result;
  }

  return { home, template, archive, build };
}

test('the default recipe still provisions and verifies a template for pairing', mac, (t) => {
  const { home, template, build } = fixture(t);
  const result = build();
  assert.equal(result.status, 0, result.stderr);
  const calls = readFileSync(join(home, 'calls'), 'utf8');
  assert.match(calls, /^get\nclone\n(exec\n)?run\n(exec\n)+stop\nrename\n$/);
  assert.equal(readFileSync(join(template, 'install-mode'), 'utf8'), 'paired');
  for (const script of [
    'install.sh',
    'screen-reader-lab',
    'start-voiceover.sh',
    'voiceover-preferences.sh',
    'setup-voiceover.sh',
  ]) {
    const dir = script.includes('voiceover') ? '../deploy' : '.';
    const expected = readFileSync(join(recipe, dir, script), 'utf8');
    assert.equal(readFileSync(join(template, script), 'utf8'), expected);
  }
});

test(
  'the local template excludes automatic grants and leaves the paired template alone',
  mac,
  (t) => {
    const { home, template, build } = fixture(t);
    mkdirSync(template);
    const result = build('--local');
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /permission prompts inside the virtual Mac/);
    const local = join(home, 'screen-reader-lab-local-template');
    assert.equal(readFileSync(join(local, 'install-mode'), 'utf8'), 'local');
    assert.equal(existsSync(join(local, 'verified')), true);
    assert.equal(existsSync(join(local, 'setup-voiceover.sh')), false);
    const preferences = readFileSync(join(local, 'voiceover-preferences.sh'), 'utf8');
    assert.match(preferences, /WebKit2GPUProcessForDOMRendering/);
    assert.match(preferences, /SCRCUserDefaultsAutomaticallySpeakWebPage/);
    assert.doesNotMatch(preferences, /AppleScript|TCC|sqlite3|csrutil/);
    assert.match(build('--local').stderr, /screen-reader-lab-local-template already exists/);
  },
);

test('a damaged archive fails before Tart runs and an existing template stays intact', mac, (t) => {
  const { home, template, archive, build } = fixture(t);
  mkdirSync(template);
  assert.match(build().stderr, /already exists/);
  writeFileSync(archive, 'damaged');
  assert.match(build().stderr, /checksum mismatch/);
  assert.equal(readFileSync(join(home, 'calls'), 'utf8'), 'get\n');
});

test('failed guest verification stops the temporary VM without promoting it', mac, (t) => {
  const { home, template, build } = fixture(t);
  writeFileSync(join(home, 'fail-check'), '');
  const result = build();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Build incomplete/);
  assert.equal(existsSync(template), false);
  assert.match(readFileSync(join(home, 'calls'), 'utf8'), /stop\n$/);
});
