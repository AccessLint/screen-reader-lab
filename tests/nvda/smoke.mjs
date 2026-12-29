import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { nvda } from "@guidepup/guidepup";
import { chromium } from "playwright-core";

const fixture = new URL("./reading-list.html", import.meta.url).href;

async function check(page, command, expected, focus) {
  assert.equal(page.url(), fixture);
  assert.ok(await page.evaluate(() => document.hasFocus()));
  await nvda.clearSpokenPhraseLog();
  await command();
  for (let attempt = 0; attempt < 40; attempt++) {
    const speech = (await nvda.spokenPhraseLog()).join(" ").replace(/\s+/g, " ");
    if (expected.test(speech)) {
      console.log(JSON.stringify({ speech, focus }));
      if (focus) assert.equal(await page.evaluate(() => document.activeElement.id), focus);
      return;
    }
    await delay(100);
  }
  assert.fail(`Expected ${expected}, heard ${JSON.stringify(await nvda.spokenPhraseLog())}`);
}

assert.equal(process.platform, "win32");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
await nvda.start();
try {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: false,
    args: ["--force-renderer-accessibility"],
  });
  try {
    console.log("Chrome", browser.version());
    const page = await browser.newPage();
    await page.goto(fixture);
    await page.bringToFront();
    await delay(2000);
    await nvda.press("Control+Home");
    await check(page, () => nvda.nextHeading(), /Reading list/i);
    await check(page, () => nvda.nextHeading(), /Preferences/i);
    await check(page, () => nvda.nextHeading(), /Reader\b/i);
    await check(page, () => nvda.previousHeading(), /Preferences/i);
    await check(page, () => nvda.press("Tab"), /Show finished books/i, "finished");
    await check(page, () => nvda.press("Tab"), /\bName\b/i, "name");
  } finally {
    await browser.close();
  }
} finally {
  await nvda.stop();
}
