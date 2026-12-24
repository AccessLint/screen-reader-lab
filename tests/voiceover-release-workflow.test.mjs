import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

function workflow(name) {
  return Bun.YAML.parse(readFileSync(`.github/workflows/${name}.yml`, 'utf8'));
}

const signer = workflow('sign-voiceover-observer');
const runtime = workflow('screen-reader-lab-runtime');
const guest = workflow('publish-tart-guest');
const artifact = 'screen-reader-lab-guest-darwin-arm64';

test('all release paths forward the named secrets to the protected signing job', () => {
  const secrets = Object.fromEntries(
    Object.keys(signer.on.workflow_call.secrets).map((name) => [name, `\${{ secrets.${name} }}`]),
  );
  expect(signer.jobs.observer.environment).toBe('voiceover-signing');
  expect(workflow('publish-voiceover').jobs.observer.secrets).toEqual(secrets);
  expect(workflow('publish-hosted-runtime').jobs.runtime.secrets).toEqual(secrets);
  expect(guest.jobs.runtime.secrets).toEqual(secrets);
  expect(runtime.jobs.observer.secrets).toEqual(secrets);
  for (const name of Object.keys(secrets)) {
    expect(runtime.on.workflow_call.secrets[name].required).toBe(false);
  }
});

test('pull request builds can package a development runtime without signing secrets', () => {
  expect(runtime.on.workflow_call.inputs.release.default).toBe(false);
  expect(workflow('required-checks').jobs.runtime.secrets).toBeUndefined();
});

test('runtime builds upload the verified guest archive alongside the hosted Mac runtime', () => {
  const { steps } = runtime.jobs.package;
  const uploads = steps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'));
  const suffix = "${{ inputs.release && '-release' || '' }}";
  expect(uploads.map((step) => step.with.name)).toEqual([
    'screen-reader-lab-hosted-runtime-darwin-arm64' + suffix,
    artifact + suffix,
  ]);
  const [hosted, upload] = uploads;
  expect(steps[steps.indexOf(hosted) - 1].run).toContain('scripts/package-desktop.ts --hosted');
  const archive = `tmp/guest/${artifact}.zip`;
  expect(upload.with.path.trim().split('\n')).toEqual([archive, `${archive}.sha256`]);
  const verify = steps[steps.indexOf(upload) - 1].run;
  expect(verify).toContain("scripts/package-guest.ts ${{ inputs.release && '--release' || '' }}");
  expect(verify).toContain(`shasum -a 256 -c ${artifact}.zip.sha256`);
  expect(verify).toContain(`scripts/check-guest.ts ${archive}`);
});

test('publishing uses the signed guest artifact from main and links to the Tart recipe', () => {
  expect(Object.keys(guest.on)).toEqual(['workflow_dispatch']);
  expect(guest.jobs.runtime.uses).toBe('./.github/workflows/screen-reader-lab-runtime.yml');
  expect(guest.jobs.runtime.with.release).toBe(true);
  expect(guest.jobs.runtime.if).toBe(
    "github.repository == 'AccessLint/screen-reader-lab' && github.ref == 'refs/heads/main'",
  );
  expect(guest.jobs.publish.needs).toBe('runtime');
  const [download, publish] = guest.jobs.publish.steps;
  expect(download.with.name).toBe(`${artifact}-release`);
  expect(publish.run).toContain(`archive=${artifact}.zip`);
  expect(publish.run).toContain('sha256sum "$archive"');
  expect(publish.run).toContain('.development == false and .modified == false');
  expect(publish.run).toContain('.screenreaders == env.GITHUB_SHA');
  expect(publish.run).toContain('gh release create "screen-reader-lab-guest-$GITHUB_SHA"');
  expect(publish.run).toContain('/blob/main/packages/screen-reader-lab-runtime/tart/README.md');
});
