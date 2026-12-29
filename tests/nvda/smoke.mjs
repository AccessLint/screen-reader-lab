import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { nvda } from "@guidepup/guidepup";
import { chromium } from "playwright-core";

const fixture = new URL("./reading-list.html", import.meta.url).href;

async function moveHeading(page, direction) {
  const safe = await page.evaluate(() =>
    document.hasFocus() && document.activeElement.matches("body, h1, h2")
  );
  if (!safe) throw new Error("Heading shortcut blocked");
  if (direction === "next") return nvda.nextHeading();
  assert.equal(direction, "previous");
  return nvda.previousHeading();
}

async function check(page, command, expected, focus) {
  assert.equal(page.url(), fixture);
  assert.ok(await page.evaluate(() => document.hasFocus()));
  await nvda.clearSpokenPhraseLog();
  await command();
  for (let attempt = 0; attempt < 40; attempt++) {
    const speech = (await nvda.spokenPhraseLog()).join(" ").replace(/\s+/g, " ");
    if (expected.test(speech)) {
      assert.ok(await page.evaluate(() => document.hasFocus()));
      if (focus) assert.equal(await page.evaluate(() => document.activeElement.id), focus);
      console.log(JSON.stringify({ speech, focus }));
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
    await check(page, () => moveHeading(page, "next"), /Reading list, heading, level 1/i);
    await check(page, () => moveHeading(page, "next"), /Preferences, heading, level 2/i);
    await check(page, () => moveHeading(page, "next"), /Reader, heading, level 2/i);
    await check(page, () => moveHeading(page, "previous"), /Preferences, heading, level 2/i);
    await check(
      page,
      () => nvda.press("Tab"),
      /Show finished books, check box, not checked/i,
      "finished"
    );
    assert.equal(await page.locator("#finished").isChecked(), false);
    await check(page, () => nvda.press("Space"), /^(?:.*?, )?checked$/i, "finished");
    assert.equal(await page.locator("#finished").isChecked(), true);
    await check(page, () => nvda.press("Tab"), /Name, edit, blank/i, "name");
    await assert.rejects(moveHeading(page, "next"), /Heading shortcut blocked/);
    assert.equal(await page.locator("#name").inputValue(), "");
    assert.ok(await page.locator("#name:focus").count());
    console.log("Heading shortcut blocked in the empty Name field");
  } finally {
    await browser.close();
  }
} finally {
  await nvda.stop();
}
