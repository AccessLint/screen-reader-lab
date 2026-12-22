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
  for (const status of ['unknown', 'not_connected', 'workflow_pending', 'ready']) {
    expect(skill).toContain(`\`${status}\``);
  }
  expect(skill).toContain('cloud.repositories');
});

test('setup distinguishes lost access from a first connection', () => {
  const nextStep = skill.split('\n').find(line => line.startsWith('| `not_connected`'));
  expect(nextStep).toMatch(/previously connected/i);
  expect(nextStep).toMatch(/stop/i);
  expect(nextStep).toMatch(/ask/i);
});
