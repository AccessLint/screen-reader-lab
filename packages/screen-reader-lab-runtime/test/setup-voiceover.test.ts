import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const mac = { skip: process.platform !== 'darwin' };
const installer = fileURLToPath(new URL('../deploy/setup-voiceover.sh', import.meta.url));
const desktop = `
function /usr/sbin/sysctl { if [[ $scenario = host ]]; then echo Mac; else echo VirtualMac2,1; fi; }
function /usr/bin/id { echo "$user"; }
function /usr/bin/stat { if [[ $scenario = console ]]; then echo root; else echo "$user"; fi; }
function /usr/bin/pgrep {
  if [[ $scenario = unavailable ]]; then return 2; fi
  [[ $scenario = running ]]
}
function /bin/mkdir { :; }
function /bin/sleep { :; }
function /usr/bin/xcrun { [[ $scenario != untrusted && $1 = stapler && $2 = validate ]]; }
function /usr/bin/lsappinfo { echo ASN:VoiceOver; }
function /usr/bin/open {
  if [[ $1 = -b && $2 = com.apple.VoiceOver ]]; then echo start >&2; return; fi
  [[ $4 = "$observer" && $5 = --stdout && $8 = --reply ]] || exit 1
  echo "$9" >&2
  if [[ $scenario = slow && $6 = *reply-1 ]]; then
    echo '{"code":1,"output":"private error"}' > "$6"
  elif [[ $scenario = malformed ]]; then
    echo 'private data' > "$6"
  elif [[ $scenario = denied ]]; then
    echo '{"code":0,"output":"screen-recording"}' > "$6"
  else
    echo '{"code":0,"output":"verified"}' > "$6"
  fi
}
function /usr/bin/defaults {
  if [[ $1 = write ]]; then echo "$*" >&2
  elif [[ $2 = -g ]]; then echo 1
  else echo 0; fi
}
function /usr/bin/codesign { [[ $scenario != unsigned && $* = *S67XH5G33M* ]]; }
function /usr/bin/csrutil { if [[ $scenario != protected ]]; then echo 'System Integrity Protection status: disabled.'; fi; }
function /usr/bin/sw_vers { if [[ $scenario = ambiguous ]]; then echo 27.2; else echo 26.1; fi; }
function /usr/bin/csreq { printf fixture > "$4"; }
function /usr/bin/sudo {
  case "$2" in
    /bin/test) return 0 ;;
    /usr/bin/safaridriver) echo driver >&2; [[ $scenario != driver-error ]] ;;
    /usr/sbin/lsof)
      for id in one two; do
        echo "n/private/var/containers/Data/ProtectedSystem/$id/Data/Library/Application Support/com.apple.TCC/TCC.db"
      done ;;
    /usr/bin/sqlite3)
      [[ "$6" = "$HOME/Library/Application Support/com.apple.TCC/TCC.db" ]] || exit 1
      cat ;;
    *) exit 1 ;;
  esac
}
source "$installer" "$@"`;

function prepare(profile: string, scenario = 'tahoe') {
  return spawnSync('/bin/bash', ['-s', '--', 'prepare-guest', 'a'.repeat(64), profile], {
    input: desktop,
    encoding: 'utf8',
    env: { HOME: '/Users/admin', user: 'admin', scenario, installer },
  });
}

function runner(t: TestContext) {
  const workspace = mkdtempSync(join(tmpdir(), 'VoiceOver action '));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const cwd = join(workspace, 'client app');
  const directory = join(
    cwd,
    'node_modules/@accesslint/voiceover/native/darwin-arm64/Screen Reader Lab observer.app/Contents/MacOS',
  );
  mkdirSync(directory, { recursive: true });
  const executable = join(directory, 'voiceover-observer');
  writeFileSync(executable, '', { mode: 0o700 });

  function run(preview: string, scenario = 'ready', env = {}) {
    return spawnSync('/bin/bash', ['-s', '--', 'prepare-runner', preview], {
      cwd,
      input: desktop,
      encoding: 'utf8',
      timeout: 5000,
      env: {
        installer,
        scenario,
        user: 'runner',
        HOME: '/Users/runner',
        GITHUB_WORKSPACE: workspace,
        GITHUB_ACTIONS: 'true',
        RUNNER_ENVIRONMENT: 'github-hosted',
        RUNNER_OS: 'macOS',
        RUNNER_ARCH: 'ARM64',
        ...env,
      },
    });
  }

  return { run, executable };
}

test('the action rejects unsupported runners and SDKs before changing any settings', mac, (t) => {
  const { run, executable } = runner(t);
  for (const env of [
    { GITHUB_ACTIONS: '' },
    { RUNNER_ENVIRONMENT: 'self-hosted' },
    { RUNNER_OS: 'Linux' },
    { RUNNER_ARCH: 'X64' },
    { GITHUB_WORKSPACE: '/usr' },
    { HOME: '/Users/admin' },
  ]) {
    const result = run('false', 'ready', env);
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stderr, /write |driver|start/);
  }
  assert.equal(run('true; echo unexpected').status, 1);
  for (const scenario of ['host', 'console', 'unavailable', 'untrusted', 'unsigned', 'protected']) {
    const result = run('true', scenario);
    assert.equal(result.status, 1, scenario);
    assert.doesNotMatch(result.stderr, /write |driver|start/);
    assert.equal(result.stdout, '');
  }
  rmSync(executable);
  assert.match(run('false').stderr, /Install @accesslint\/voiceover/);
});

test('the action checks the installed observer before handing off to customer tests', mac, (t) => {
  const { run } = runner(t);
  for (const preview of ['false', 'true']) {
    const result = run(preview, 'slow');
    assert.equal(result.status, 0, result.stderr);
    const probe = preview === 'true' ? 'permissions-preview' : 'permissions';
    assert.deepEqual(result.stderr.trim().split('\n').slice(-4), [
      'write com.apple.VoiceOverTraining doNotShowSplashScreen -bool true',
      'start',
      probe,
      probe,
    ]);
    assert.match(result.stdout, /VoiceOver are ready/);
    assert.doesNotMatch(result.stdout + result.stderr, /private/);
  }
  const denied = run('true', 'denied');
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /lacks Screen Recording/);
  const failed = run('false', 'malformed');
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stdout + failed.stderr, /private/);
  assert.equal(failed.stderr.match(/^permissions$/gm)?.length, 3);
  const driver = run('false', 'driver-error');
  assert.equal(driver.status, 1);
  assert.doesNotMatch(driver.stderr, /\nstart\n/);
});

test('provisioning requires an idle virtual Mac and a verified observer', mac, () => {
  for (const scenario of ['host', 'running', 'unsigned', 'protected', 'ambiguous']) {
    const result = prepare('preview', scenario);
    assert.equal(result.status, 1, scenario);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /SCREnableAppleScript/);
  }
  assert.equal(prepare('unexpected').status, 1);
});

test('the signed observer profiles preserve existing decisions and limit preview', mac, () => {
  for (const profile of ['standard', 'preview']) {
    const result = prepare(profile);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /SCRCUserDefaultsAutomaticallySpeakWebPage -bool false/);
    assert.match(result.stderr, /SCREnableAppleScript -bool true/);
    const sql = result.stdout.replace(/^ATTACH DATABASE .* AS system;\n/, '');
    assert.doesNotMatch(sql, /ATTACH|TCC\.db/);
    const fixture = `
      ATTACH DATABASE ':memory:' AS system;
      CREATE TABLE main.access (
        service, client, client_type, auth_value, auth_reason, auth_version, csreq,
        indirect_object_identifier_type, indirect_object_identifier, flags, last_modified,
        boot_uuid, last_reminded, PRIMARY KEY (service, client, client_type, indirect_object_identifier)
      );
      CREATE TABLE system.access AS SELECT * FROM main.access;
      CREATE UNIQUE INDEX system.identity ON access(service, client, client_type, indirect_object_identifier);
      ${sql}
      UPDATE main.access SET auth_value=0 WHERE service='kTCCServiceAppleEvents';
      ${sql}
      SELECT service,indirect_object_identifier,auth_value FROM main.access ORDER BY service;
      SELECT service FROM system.access ORDER BY service;`;
    const database = spawnSync('/usr/bin/sqlite3', ['-bail', ':memory:'], {
      input: fixture,
      encoding: 'utf8',
    });
    assert.equal(database.status, 0, database.stderr);
    assert.deepEqual(database.stdout.trim().split('\n'), [
      'kTCCServiceAccessibility|UNUSED|2',
      'kTCCServiceAppleEvents|com.apple.VoiceOver|0',
      'kTCCServiceAccessibility',
      ...(profile === 'preview' ? ['kTCCServiceScreenCapture'] : []),
    ]);
  }
});
