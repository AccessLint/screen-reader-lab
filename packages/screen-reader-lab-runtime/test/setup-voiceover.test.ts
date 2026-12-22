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
function /bin/sleep { SECONDS=$((SECONDS + $1)); }
function /usr/bin/xcrun { [[ $scenario != untrusted && $1 = stapler && $2 = validate ]]; }
function /usr/bin/lsappinfo { echo ASN:VoiceOver; }
function /usr/bin/perl {
  [[ $1 = -e && $2 = 'alarm shift; exec @ARGV' && $3 -gt 0 && $3 -le 65 && $4 = /usr/bin/open ]] || exit 1
  shift 3
  "$@"
}
checks=0
function /usr/bin/open {
  if [[ $1 = -b && $2 = com.apple.VoiceOver ]]; then echo start >&2; return; fi
  [[ "$1 $2 $3 $4" = '-W -n -g -a' && $5 = "$observer" && $6 = --stdout && $8 = --args && $9 = --reply ]] || exit 1
  local target=$7
  shift 9
  echo "$*" >&2
  checks=$((checks + 1))
  case "$scenario:$checks" in
    slow:[1-3]|failed:*) echo '{"code":1,"output":"private error"}' ;;
    expired:*) SECONDS=$((SECONDS + 45)); echo '{"code":1,"output":"private error"}' ;;
    malformed:*) echo 'private data' ;;
    partial:*) echo '{"code":0,"output":"verified"' ;;
    duplicate:*) echo '{"code":0,"output":"verified"}{"code":0,"output":"verified"}' ;;
    unknown:*) echo '{"code":0,"output":"private data"}' ;;
    restarted:*) echo '{"code":1,"output":"The VoiceOver process changed during startup.\\n"}' ;;
    denied:*) echo '{"code":0,"output":"screen-recording"}' ;;
    launch-error:*) return 1 ;;
    *) echo '{"code":0,"output":"verified"}' ;;
  esac > "$target"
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

function runner(t: TestContext, waitReady = true) {
  const workspace = mkdtempSync(join(tmpdir(), 'VoiceOver action '));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const cwd = join(workspace, 'client app');
  const directory = join(
    cwd,
    'node_modules/@accesslint/voiceover/native/darwin-arm64/Screen Reader Lab observer.app/Contents/MacOS',
  );
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, '..', 'Info.plist'),
    JSON.stringify(waitReady ? { SRLWaitReady: true } : {}),
  );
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

test('the action waits for one signed readiness reply', mac, (t) => {
  const { run } = runner(t);
  for (const preview of ['false', 'true']) {
    const result = run(preview);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stderr.trim().split('\n').slice(-3), [
      'write com.apple.VoiceOverTraining doNotShowSplashScreen -bool true',
      'start',
      preview === 'true' ? 'wait-ready --preview' : 'wait-ready',
    ]);
    assert.match(result.stdout, /VoiceOver are ready/);
  }
});

test('the action reports only recognized readiness failures without retrying', mac, (t) => {
  const { run } = runner(t);
  for (const scenario of [
    'malformed',
    'partial',
    'duplicate',
    'unknown',
    'failed',
    'launch-error',
  ]) {
    const result = run('false', scenario);
    assert.equal(result.status, 1, scenario);
    assert.equal(result.stderr.match(/^wait-ready$/gm)?.length, 1);
    assert.doesNotMatch(result.stdout + result.stderr, /private|VoiceOver are ready/);
  }
  const restarted = run('false', 'restarted');
  assert.equal(restarted.status, 1);
  assert.match(restarted.stderr, /process changed/);
  const denied = run('true', 'denied');
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /lacks Screen Recording/);
  const driver = run('false', 'driver-error');
  assert.equal(driver.status, 1);
  assert.doesNotMatch(driver.stderr, /\nstart\n/);
});

test('older observers get sequential permission checks within one deadline', mac, (t) => {
  const { run } = runner(t, false);
  for (const preview of ['false', 'true']) {
    const result = run(preview, 'slow');
    assert.equal(result.status, 0, result.stderr);
    const probe = preview === 'true' ? 'permissions-preview' : 'permissions';
    assert.deepEqual(result.stderr.trim().split('\n').slice(-4), Array(4).fill(probe));
    assert.match(result.stdout, /VoiceOver are ready/);
    assert.doesNotMatch(result.stdout + result.stderr, /private/);
  }
  const denied = run('true', 'denied');
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /lacks Screen Recording/);
  assert.equal(denied.stderr.match(/^permissions-preview$/gm)?.length, 1);
  const failed = run('false', 'expired');
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stdout + failed.stderr, /private/);
  assert.equal(failed.stderr.match(/^permissions$/gm)?.length, 1);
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
