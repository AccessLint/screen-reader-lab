import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const readme = readFileSync('plugins/screen-reader-lab/README.md', 'utf8');
const skill = readFileSync('plugins/screen-reader-lab/skills/setup/SKILL.md', 'utf8');
const workflow = readFileSync('plugins/screen-reader-lab/skills/setup/references/workflow.md', 'utf8');

for (const [file, content] of Object.entries({ readme, skill: [skill, workflow].join('\n') })) {
  test(`the hosted plugin keeps Mac and GitHub setup in AccessLint's guides in ${file}`, () => {
    expect(content).not.toContain('screen-reader-lab-mac/releases/');
    expect(content).not.toContain('github.com/apps/screen-reader-lab/installations');
    expect(content).toContain('https://www.accesslint.com/help/test-with-voiceover/#pair-your-mac');
    expect(content).toContain('https://www.accesslint.com/help/test-with-voiceover/#github-actions');
  });
}

test('setup checks the workspace and exact repository separately from page approval', () => {
  const calls = Array.from(skill.matchAll(/`voiceover_workers_list\((\{[^`]*\})\)`/g), match => JSON.parse(match[1]));
  expect(calls.slice(0, 2)).toEqual([{}, { repository: 'OWNER/REPO' }]);
  for (const args of calls) {
    expect('repository' in args && 'url' in args).toBe(false);
  }
});

test('setup handles every GitHub status and checks the ready repository list', () => {
  expect(skill).toContain('githubSetup.status');
  for (const status of ['unknown', 'not_connected', 'ready']) {
    expect(skill).toContain(`\`${status}\``);
  }
  expect(skill).toContain('cloud.repositories');
});

test('setup directs the developer to the local CLI and a pinned caller', () => {
  expect(skill).toContain('gh --version');
  expect(skill).toContain('gh auth status --active --hostname github.com');
  expect(skill).toContain('gh auth login');
  expect(skill).toContain('accesslint lab init --dry-run');
  expect(skill).toContain('in the foreground');
  expect(skill).toContain('Ctrl+C');
  expect(skill).toContain('accesslint lab connect --repo OWNER/REPO');
  expect(skill).toContain('pinned caller');
});

test('NVDA setup keeps unpinned drafts local and separates PR approval from initialization', () => {
  expect(skill).toContain('accesslint lab init --dry-run');
  expect(skill).toContain('nvda_workers_list({})');
  expect(skill).toContain('Keep drafts with `REVIEWED_SHA` local');
  expect(workflow).toContain('accesslint-lab.yml');
  expect(workflow).toContain('nvda_workflow_sha');
  expect(workflow).toContain('voiceover-session.yml');
  expect(workflow).toContain('nvda-session.yml');
  expect(workflow).toContain('explicit approval to publish');
  expect(workflow).toContain('gh pr create --draft');
  expect(workflow).toContain('one-file diff');
});
