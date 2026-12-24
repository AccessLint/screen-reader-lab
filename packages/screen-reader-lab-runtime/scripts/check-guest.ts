import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import dependencies from '../deploy/runtime-dependencies.json' with { type: 'json' };
import manifest from '../package.json' with { type: 'json' };
import { checkArchive, observerPath, sha256, verifyObserver } from './packaging.ts';

const observer = `guest/${observerPath}/Contents`;
const executable = `${observer}/MacOS/voiceover-observer`;
const worker = 'guest/voiceover-worker';
const required = [
  'guest/bin/cloudflared',
  'guest/lib/worker.cjs',
  'guest/native/send-key.applescript',
  'guest/node_modules/tldts/dist/index.cjs.min.js',
  'guest/session.html',
  worker,
  `${observer}/Info.plist`,
  executable,
  `${observer}/_CodeSignature/CodeResources`,
  'runtime/bun',
  'licenses/AccessLint.txt',
  'licenses/Bun.md',
  'licenses/cloudflared.txt',
  'payload.sha256',
  'release.json',
];

function verifyArchive(archive: string, root: string) {
  const names = execFileSync('/usr/bin/unzip', ['-Z1', archive], { encoding: 'utf8' })
    .trimEnd()
    .split('\n');
  assert.equal(names.length, new Set(names).size, 'Duplicate archive member');
  const notices = /^licenses\/[@\w.-]+-\d[^/]*-(license|notice|copying)[^/]*\.txt$/i;
  assert.deepEqual(
    names.filter((name) => name !== `${observer}/CodeResources` && !notices.test(name)).sort(),
    [...required].sort(),
  );
  execFileSync('/usr/bin/unzip', ['-q', archive, '-d', root]);
  const files: Record<string, string> = {};
  const payload = [];
  for (const name of names.sort()) {
    const path = join(root, name);
    assert.ok(lstatSync(path).isFile(), name);
    if (name === 'release.json') {
      continue;
    }
    files[name] = sha256(path);
    if (name.startsWith('guest/') || name === 'runtime/bun') {
      payload.push(`${files[name]}  ${name}\n`);
    }
  }
  assert.equal(readFileSync(join(root, 'payload.sha256'), 'utf8'), payload.join(''));
  const release = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8'));
  assert.match(release.screenreaders, /^[0-9a-f]{40}$/);
  assert.equal(typeof release.development, 'boolean');
  assert.equal(typeof release.modified, 'boolean');
  assert.deepEqual(release, {
    screenreaders: release.screenreaders,
    modified: release.modified,
    development: release.development,
    worker: manifest.version,
    observer: files[executable],
    bun: dependencies.bun.version,
    cloudflared: dependencies.cloudflared.version,
    payload: files['payload.sha256'],
    files,
  });
  verifyObserver(join(root, 'guest', observerPath), !release.development);
  for (const file of ['runtime/bun', 'guest/bin/cloudflared']) {
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', join(root, file)]);
  }
}

await checkArchive('guest', process.argv.slice(2), async (archive) => {
  const temp = mkdtempSync(join(tmpdir(), 'Guest test '));
  const home = join(temp, 'empty home');
  const root = join(home, 'Library/Application Support/AccessLint/ScreenReaderLab');
  const env = { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  const client = new Client({ name: 'check-guest', version: '1' });
  const guest = join(root, worker);
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    verifyArchive(archive, root);
    assert.equal(
      execFileSync(guest, ['version'], { cwd: home, env, encoding: 'utf8' }).trim(),
      manifest.version,
    );
    const errors: Error[] = [];
    client.onerror = (error) => errors.push(error);
    const mode = join(root, 'clone-mode');
    writeFileSync(mode, 'local', { mode: 0o600 });
    await client.connect(
      new StdioClientTransport({ command: guest, args: ['stdio'], env, cwd: home }),
    );
    assert.equal(client.getServerVersion()?.version, manifest.version);
    const { tools } = await client.listTools();
    const expected = {
      open: [false, true, false],
      command: [false, true, true],
      status: [true, false, false],
      close: [false, false, true],
      view: [true, false, false],
      preview: [false, false, false],
    };
    assert.equal(tools.length, 6);
    for (const [suffix, [readOnlyHint, openWorldHint, destructiveHint]] of Object.entries(
      expected,
    )) {
      const tool = tools.find(({ name }) => name === `voiceover_session_${suffix}`);
      assert.deepEqual(tool?.annotations, { readOnlyHint, openWorldHint, destructiveHint });
    }
    const ui = tools.find(({ name }) => name === 'voiceover_session_open')?._meta?.ui;
    assert.ok(
      ui && typeof ui === 'object' && 'resourceUri' in ui && typeof ui.resourceUri === 'string',
    );
    const uri = ui.resourceUri;
    const {
      contents: [view],
    } = await client.readResource({ uri });
    assert.ok(view && 'text' in view);
    assert.deepEqual(view._meta?.ui, {
      prefersBorder: true,
      domain: 'https://www.accesslint.com',
      csp: { connectDomains: [], resourceDomains: [] },
    });
    assert.equal(view.text, readFileSync(join(root, 'guest/session.html'), 'utf8'));
    assert.match(view.text, /Watch live/);
    const open = (url: string) =>
      client.callTool({ name: 'voiceover_session_open', arguments: { url } });
    const { structuredContent } = await open('file:///test');
    assert.ok(
      structuredContent && typeof structuredContent === 'object' && 'outcome' in structuredContent,
    );
    assert.equal(structuredContent.outcome, 'blocked');
    assert.deepEqual(errors, []);
    const options = { cwd: home, env, encoding: 'utf8', timeout: 5000 } as const;
    const unattended = spawnSync(guest, ['connect'], options);
    assert.equal(unattended.status, 1);
    assert.match(unattended.stderr, /Run screen-reader-lab connect in Terminal/);
    assert.equal(readFileSync(mode, 'utf8'), 'local');
    writeFileSync(mode, 'paired');
    const pairing = spawnSync(guest, ['stdio'], options);
    assert.equal(pairing.status, 1);
    assert.match(pairing.stderr, /Use separate Tart clones/);
    writeFileSync(join(root, 'enrollment.json'), '', { mode: 0o600 });
    const paired = spawnSync(guest, ['stdio'], options);
    assert.equal(paired.status, 1);
    assert.match(paired.stderr, /Use a fresh, unpaired Tart clone/);
    console.log('Guest archive checks passed.');
  } finally {
    await client.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
