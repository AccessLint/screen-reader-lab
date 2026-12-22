import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

for (const file of ['README.md', 'skills/setup/SKILL.md']) {
  test(`the hosted plugin sends users to the Mac pairing guide in ${file}`, () => {
    const content = readFileSync(`plugins/screen-reader-lab/${file}`, 'utf8');
    expect(content).not.toContain('screen-reader-lab-mac/releases/');
    expect(content).toContain('https://www.accesslint.com/help/test-with-voiceover/#pair-your-mac');
  });
}
