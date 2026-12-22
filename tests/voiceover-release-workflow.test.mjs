import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

function workflow(name) {
  return Bun.YAML.parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
}

const signer = workflow('sign-voiceover-observer');
const runtime = workflow('screen-reader-lab-runtime');

test('both release paths forward the named secrets to the protected signing job', () => {
  const secrets = Object.fromEntries(
    Object.keys(signer.on.workflow_call.secrets).map((name) => [name, `\${{ secrets.${name} }}`]),
  );
  expect(signer.jobs.observer.environment).toBe('voiceover-signing');
  expect(workflow('publish-voiceover').jobs.observer.secrets).toEqual(secrets);
  expect(workflow('publish-hosted-runtime').jobs.runtime.secrets).toEqual(secrets);
  expect(runtime.jobs.observer.secrets).toEqual(secrets);
  for (const name of Object.keys(secrets)) {
    expect(runtime.on.workflow_call.secrets[name].required).toBe(false);
  }
});

test('pull request builds can package a development runtime without signing secrets', () => {
  expect(runtime.on.workflow_call.inputs.release.default).toBe(false);
  expect(workflow('required-checks').jobs.runtime.secrets).toBeUndefined();
});
