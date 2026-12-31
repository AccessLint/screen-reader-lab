import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const worker = 'packages/voiceover-session';
const workflow = '.github/workflows/voiceover-session.yml';
const shared = Bun.YAML.parse(readFileSync(workflow, 'utf8'));
const job = shared.jobs.session;
const setup = job.steps.find((step) => step.uses === './');
const install = job.steps.find((step) => step.id === 'sdk');
const run = job.steps.find((step) => step.run?.includes('node session.mjs'));
const release = 'a'.repeat(40);
const request = '2f3096e8-186b-4f86-b25a-0c3a883f5ced';

test('the setup skill provides a pinned, dispatch-only caller for the shared request', () => {
  const directory = 'plugins/screen-reader-lab/skills/setup';
  const skill = readFileSync(`${directory}/SKILL.md`, 'utf8');
  expect(skill).toContain('(references/workflow.md)');
  const instructions = readFileSync(`${directory}/references/workflow.md`, 'utf8');
  const template = instructions.match(/```yaml\n([\s\S]+?)\n```/)[1];
  const caller = Bun.YAML.parse(template.replaceAll('REVIEWED_SHA', release));
  expect(caller.name).toBe('accesslint-lab');
  expect(caller.on).toEqual({ workflow_dispatch: {inputs:{
    ...shared.on.workflow_call.inputs,
    reader:{description:'Screen reader',type:'choice',required:true,options:['voiceover','nvda']},
  }} });
  expect(Object.keys(caller.jobs)).toEqual(['voiceover','nvda']);
  for (const reader of ['voiceover','nvda']) {
    expect(caller.jobs[reader]).toEqual({
      if: `inputs.reader == '${reader}'`,
      uses: `AccessLint/screen-reader-lab/.github/workflows/${reader}-session.yml@${release}`,
      with: { request_id: '${{ inputs.request_id }}' },
    });
  }
  expect(shared.on).toEqual({
    workflow_call: {
      inputs: { request_id: { description: expect.any(String), type: 'string', required: true } },
    },
  });
  expect(shared.permissions).toEqual({ contents: 'read', 'id-token': 'write' });
  expect(caller.permissions).toEqual(shared.permissions);
  expect(Object.keys(shared.jobs)).toEqual(['session']);
  expect(job.permissions).toBeUndefined();
});

test('invalid UUIDs and missing reusable workflow identity fail before checkout', () => {
  const validate = job.steps[0];
  expect(validate.env).toEqual({
    REQUEST_ID: '${{ inputs.request_id }}',
    WORKFLOW_REPOSITORY: '${{ job.workflow_repository }}',
    WORKFLOW_SHA: '${{ job.workflow_sha }}',
  });
  function check(overrides) {
    return spawnSync('bash', ['-eo', 'pipefail', '-c', validate.run], {
      env: {
        PATH: process.env.PATH,
        GITHUB_ENV: '/dev/null',
        WORKFLOW_REPOSITORY: 'AccessLint/screen-reader-lab',
        WORKFLOW_SHA: release,
        REQUEST_ID: request,
        ...overrides,
      },
    }).status;
  }
  expect(check({})).toBe(0);
  expect(check({ REQUEST_ID: request + '\n' })).toBe(1);
  expect(check({ REQUEST_ID: 'not-a-request' })).toBe(1);
  expect(check({ REQUEST_ID: request.replace('4f86', '1f86') })).toBe(1);
  expect(check({ WORKFLOW_REPOSITORY: 'other/project' })).toBe(1);
  expect(check({ WORKFLOW_SHA: '' })).toBe(1);
  expect(check({ WORKFLOW_SHA: 'main' })).toBe(1);
});

test('the runner uses its own revision, locked SDK and Safari preview by default', () => {
  const actions = job.steps.filter((step) => step.uses);
  expect(actions.map((step) => step.uses)).toEqual([
    expect.stringMatching(/^actions\/checkout@[0-9a-f]{40}$/),
    expect.stringMatching(/^actions\/setup-node@[0-9a-f]{40}$/),
    './',
  ]);
  expect(actions[0].with).toEqual({
    repository: '${{ job.workflow_repository }}',
    ref: '${{ job.workflow_sha }}',
    'persist-credentials': false,
  });
  expect(actions[1].with['package-manager-cache']).toBe(false);
  expect(install['working-directory']).toBe(worker);
  expect(install.run).toContain('npm ci --workspaces=false --ignore-scripts');
  expect(setup.with).toEqual({ 'working-directory': worker, preview: 'true' });
  expect(job.steps.indexOf(install)).toBeLessThan(job.steps.indexOf(setup));
  expect(job.steps.indexOf(setup)).toBeLessThan(job.steps.indexOf(run));
});

test('the worker keeps the job cleanup budget and hides page output even on failure', () => {
  expect(job['timeout-minutes']).toBe(10);
  expect(job.steps[0].run).toContain('JOB_STARTED_AT=');
  expect(run['timeout-minutes']).toBeUndefined();
  expect(run['working-directory']).toBe(worker);
  expect(run.env).toEqual({
    REQUEST_ID: '${{ inputs.request_id }}',
    WORKFLOW_REPOSITORY: '${{ job.workflow_repository }}',
  });
  const command = 'node() { echo sensitive; echo sensitive >&2; return 1; }\n' + run.run;
  const failure = spawnSync('bash', ['-eo', 'pipefail', '-c', command], { encoding: 'utf8' });
  expect(failure.status).toBe(1);
  expect(failure.stdout + failure.stderr).not.toContain('sensitive');
  const cleanup = job.steps.at(-1);
  expect(cleanup.if).toBe("always() && steps.sdk.outcome == 'success'");
  expect(cleanup.run).toContain('voiceover-diagnostics status');
  expect(cleanup.run).toContain('.state == "free"');
});

test('the smoke test exercises the same runner, Finder focus and locked SDK without OIDC', () => {
  const smoke = Bun.YAML.parse(readFileSync('.github/workflows/setup-voiceover.yml', 'utf8'));
  const steps = smoke.jobs.safari.steps;
  const focus = steps.find((step) => step.run?.includes('/usr/bin/open -R'));
  expect(smoke.permissions).toEqual({ contents: 'read' });
  expect(smoke.on.workflow_dispatch.inputs.runner.default).toBe(job['runs-on']);
  expect(smoke.jobs.safari.defaults.run['working-directory']).toBe(worker);
  expect(String(smoke.on.workflow_dispatch.inputs.preview.default)).toBe(setup.with.preview);
  expect(job.steps[job.steps.indexOf(setup) - 1].run).toBe(focus.run);
  expect(install.run).toContain(steps.find((step) => step.id === 'sdk').run);
  const lock = JSON.parse(readFileSync(worker + '/package-lock.json', 'utf8'));
  const sdk = lock.packages['node_modules/@accesslint/voiceover'];
  expect(sdk.version).toBe(lock.packages[''].dependencies['@accesslint/voiceover']);
  expect(sdk.integrity).toMatch(/^sha512-/);
  expect(sdk.resolved).toStartWith('https://registry.npmjs.org/@accesslint/voiceover/');
});

test('Windows uses the same opaque dispatch contract and verifies desktop cleanup', () => {
  const windows = Bun.YAML.parse(readFileSync('.github/workflows/nvda-session.yml', 'utf8'));
  const instructions = readFileSync(worker + '/windows/README.md', 'utf8');
  const template = instructions.match(/```yaml\n([\s\S]+?)\n```/)[1];
  const caller = Bun.YAML.parse(template.replaceAll('REVIEWED_SHA', release));
  expect(caller.name).toBe('accesslint-lab');
  expect(instructions).toContain('.github/workflows/accesslint-lab.yml');
  const reference = readFileSync('plugins/screen-reader-lab/skills/setup/references/workflow.md', 'utf8');
  expect(reference).toContain(template);
  expect(caller.on.workflow_dispatch.inputs.request_id).toEqual(windows.on.workflow_call.inputs.request_id);
  expect(caller.permissions).toEqual(shared.permissions);
  expect(caller.jobs.nvda).toEqual({
    if: "inputs.reader == 'nvda'",
    uses: 'AccessLint/screen-reader-lab/.github/workflows/nvda-session.yml@' + release,
    with: { request_id: '${{ inputs.request_id }}' },
  });
  expect(windows.on).toEqual(shared.on);
  expect(windows.permissions).toEqual(shared.permissions);
  const win = windows.jobs.session;
  expect(win.if).toBe(job.if);
  expect(win.if).toContain("github.actor_id != ''");
  expect(win.if).toContain("!endsWith(github.actor, '[bot]')");
  expect(win['runs-on']).toBe('windows-2025');
  expect(win.steps[1].with).toEqual(job.steps[1].with);
  expect(win.steps.at(-1).if).toBe("always() && steps.setup.outcome == 'success'");
  expect(win.steps.at(-1).run).toContain('desktop.ps1 -Mode cleanup');
  expect(win.steps.find(step => step.run?.includes('node windows/worker.mjs')).run).toContain('*> $null');
});

test('only the Windows runner installs and prepares Guidepup', () => {
  const windows = Bun.YAML.parse(readFileSync('.github/workflows/nvda-session.yml', 'utf8'));
  const smoke = Bun.YAML.parse(readFileSync('.github/workflows/nvda-smoke.yml', 'utf8'));
  const mac = JSON.parse(readFileSync(worker + '/package-lock.json', 'utf8'));
  const lock = JSON.parse(readFileSync(worker + '/windows/package-lock.json', 'utf8'));
  expect(JSON.stringify(job.steps)).not.toMatch(/guidepup/i);
  expect(Object.keys(mac.packages).some(name => name.includes('@guidepup/'))).toBe(false);
  for (const name of ['@guidepup/guidepup', '@guidepup/setup']) {
    expect(lock.packages['node_modules/' + name].version).toBe(lock.packages[''].dependencies[name]);
    expect(lock.packages['node_modules/' + name].integrity).toMatch(/^sha512-/);
  }
  const prepare = windows.jobs.session.steps.find(step => step.id === 'setup');
  expect(prepare.run).toContain('ACTIONS_ID_TOKEN_REQUEST_TOKEN');
  expect(prepare.run).toContain('Set-Location windows');
  expect(prepare.run).toContain('guidepup setup --ci');
  expect(prepare.run).toContain('guidepup install nvda');
  const smokeStep = smoke.jobs.nvda.steps.find(step => step.run?.includes('guidepup setup --ci'));
  expect(smokeStep['working-directory'] ?? smoke.jobs.nvda.defaults.run['working-directory'])
    .toBe(worker + '/windows');
  expect(smokeStep.run).toContain('guidepup install nvda');
});
