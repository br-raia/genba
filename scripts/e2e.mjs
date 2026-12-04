/* global document */
// Walks Genba in a real browser, the way a person would the first day.
// Run it with `npm run e2e` (it builds first). It is not part of `npm test`.
//
// Everything runs against the demo: a made-up Sensei inside this process, an
// empty temporary home folder, no real key and no real endpoint.
//
//   node scripts/e2e.mjs            the whole walk
//   node scripts/e2e.mjs --slow     the same, with motion left on
import { strict as assert } from "node:assert";
import { openBrowser, openPage, removeHome, startDemo } from "./stage.mjs";

const SIZE = { width: 1280, height: 800 };
const KEY = "amfs_made_up_key_for_the_walk_0001";
const FAILED = "/tmp/genba-e2e-failed.png";

let steps = 0;
let current = null;
const problems = [];

async function step(name, work) {
  const from = Date.now();
  await work();
  steps += 1;
  console.log(`  ok  ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
}

async function open(browser) {
  const page = await openPage(browser, SIZE, { reducedMotion: process.argv.includes("--slow") ? "no-preference" : "reduce", timeout: 20_000 });
  page.on("pageerror", (thrown) => problems.push(`The page threw: ${thrown.message}`));
  page.on("console", (said) => {
    // A request the walk makes fail on purpose is not a fault of the page.
    if (said.type() === "error" && !said.text().includes("Failed to load resource")) problems.push(`The page said: ${said.text()}`);
  });
  current = page;
  return page;
}

/** Nothing may scroll sideways, on any page of the walk. */
async function fits(page, where) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.equal(wide, 0, `${where} scrolls sideways by ${wide}px`);
}

const api = async (address, path) => (await fetch(address + path)).json();

/** The count beside "Needs you" is what the engine says, also a moment after the demo moved. */
async function countShown(page, address) {
  let said = -1;
  let shown = -2;
  for (let round = 0; round < 40 && said !== shown; round++) {
    if (round > 0) await page.waitForTimeout(250);
    said = (await api(address, "/api/session")).needs_you;
    shown = Number((await page.locator("i[data-needs]").getAttribute("data-needs")) ?? 0);
  }
  assert.equal(shown, said, "the count beside Needs you");
  return shown;
}

/** No sign-in, then Start, a try on three issues, and the line turned on. */
async function firstRun(browser) {
  const stage = await startDemo("first", 4821);
  const { address } = stage;
  try {
    const page = await open(browser);

    await step("first run: with no key, one page says how to sign in", async () => {
      await page.goto(address + "/");
      await page.waitForSelector("[data-page=sign-in]");
      assert.equal(await page.locator("input[type=password]").count(), 1, "the key goes in a password field");
      assert.equal(await page.locator("[data-demo]").count(), 1, "the demo mark is on the page");
      await fits(page, "The sign-in page");
    });

    await step("first run: a pasted key signs in and is not shown again", async () => {
      await page.fill("input[type=password]", KEY);
      await page.click("[data-do=save-key]");
      await page.waitForSelector(".steps");
      assert.equal((await page.content()).includes(KEY), false, "the key is nowhere on the page");
      const session = await api(address, "/api/session");
      assert.equal(JSON.stringify(session).includes(KEY), false, "the key is not in what the page is told");
      assert.equal(session.sign_in.state, "demo", "signed in to the demo's Sensei");
    });

    await step("Start: what was found, a shape, three real issues, the estimate", async () => {
      await page.waitForSelector(".issues li");
      assert.equal(await page.locator("button.src[data-source]:not([disabled])").count() >= 1, true, "a repository can be picked");
      assert.equal(await page.locator(".src.later").count(), 2, "Linear and Jira are shown as later");
      assert.equal(await page.locator("[data-do=try]").isDisabled(), true, "nothing can be tried before an issue is picked");
      await page.click("[data-shape=reproduce-first]");
      for (const number of [471, 472, 473]) await page.check(`[data-issue="${number}"]`);
      await page.waitForFunction(() => document.querySelector(".trybar .tl span")?.textContent?.includes("$"));
      await fits(page, "The Start page");
    });

    let line = "";
    await step("Start with a try: each item's journey fills in live, and nothing is opened", async () => {
      await page.click("[data-do=try]");
      await page.waitForSelector("[data-try=running]");
      await page.waitForSelector(".tryp svg");
      assert.equal(await page.locator("[data-result]").count(), 3);
      // The page is told by the stream alone: nothing here reloads it.
      await page.waitForSelector("[data-try=done]", { timeout: 120_000 });
      assert.equal(await page.locator("[data-result=would_open]").count(), 3, "each of the three would open a pull request");
      const floor = await api(address, "/api/floor");
      assert.equal(floor.items.length, 1);
      assert.equal(floor.items[0].state, "off", "a try leaves the line off");
      line = floor.items[0].id;
      await fits(page, "The try page");
    });

    await step("turn on: the plan says what will be made on Sensei, then it is made", async () => {
      await page.click("[data-do=turn-on]");
      await page.waitForSelector("[data-dialog=plan] .plan-steps li");
      assert.equal((await api(address, "/api/floor")).items[0].state, "off", "reading the plan changes nothing");
      await page.click("[data-dialog=plan] [data-first]");
      await page.waitForSelector(`.lane[data-line="${line}"]`);
      const floor = await api(address, "/api/floor");
      assert.equal(floor.items[0].sync.state, "in_sync", "the line is on Sensei as written");
      assert.notEqual(floor.items[0].state, "off");
    });

    await step("Floor: the new line is drawn in full, and its text opens in place", async () => {
      assert.equal(await page.locator(`.lane[data-line="${line}"] svg.pic`).count(), 1);
      await page.click(`.lane[data-line="${line}"] a[href$="/stations/fix"]`);
      await page.waitForSelector(".machine");
      await page.getByRole("link", { name: "Rules", exact: true }).click();
      await page.waitForSelector(".code textarea");
      assert.match(await page.inputValue(".code textarea"), /stations:/);
      await fits(page, "The line's text");
    });
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** A floor that is already at work: a station, an item, an answer, stop all, the switch. */
async function atWork(browser) {
  const stage = await startDemo("floor", 4831);
  const { address } = stage;
  try {
    const page = await open(browser);

    await step("Floor: three lines drawn as lanes, with the count of what needs you", async () => {
      await page.goto(address + "/");
      await page.waitForSelector(".lane[data-line]");
      assert.equal(await page.locator(".lane[data-line]").count(), 3);
      assert.equal((await countShown(page, address)) >= 2, true);
      await fits(page, "The floor");
    });

    await step("a station opened: what is on it, its charts and its controls", async () => {
      await page.click('.lane[data-line="issues-to-prs"] a[href$="/stations/review"]');
      await page.waitForSelector(".machine svg");
      await page.waitForSelector("aside.ctl");
      assert.equal(await page.getByRole("switch", { name: "Running" }).getAttribute("aria-checked"), "true");
      await fits(page, "The station page");
    });

    await step("an item's journey: its route, what was checked, the change", async () => {
      await page.locator('.machine a[href^="/items/"]').first().click();
      await page.waitForSelector(".card.route svg");
      await page.waitForSelector("[data-now]");
      await page.getByRole("link", { name: "The change", exact: true }).click();
      await page.waitForSelector("pre.patch");
      await fits(page, "The item page");
    });

    await step("Needs you: J and K move, A answers, and the count goes down", async () => {
      await page.getByRole("link", { name: /^Needs you/ }).click();
      await page.waitForSelector("a.nq[data-need]");
      const before = await countShown(page, address);
      await page.waitForFunction((many) => document.querySelectorAll("a.nq[data-need]").length === many, before);
      const first = await page.locator(".nqd[data-need]").getAttribute("data-need");
      await page.keyboard.press("j");
      await page.waitForFunction((was) => document.querySelector(".nqd[data-need]")?.getAttribute("data-need") !== was, first);
      await page.keyboard.press("k");
      await page.waitForFunction((was) => document.querySelector(".nqd[data-need]")?.getAttribute("data-need") === was, first);
      assert.equal(await page.locator(".nqd [data-answer]").count(), 3, "approve, say what to change, reject");
      await page.keyboard.press("a");
      await page.waitForFunction((was) => document.querySelectorAll("a.nq[data-need]").length === was - 1, before, { timeout: 30_000 });
      assert.equal(await countShown(page, address), before - 1);
      await fits(page, "Needs you");
    });

    await step("Stop all lines: asks once, then says which lines it paused", async () => {
      await page.getByRole("button", { name: "Stop all lines" }).click();
      await page.waitForSelector("[data-dialog=stop-all]");
      // One line of the demo had already stopped itself.
      const pausedNow = async () => (await api(address, "/api/floor")).items.filter((one) => one.paused).length;
      const before = await pausedNow();
      await page.waitForTimeout(300);
      assert.equal(await pausedNow(), before, "asking pauses nothing");
      await page.click("[data-dialog=stop-all] [data-first]");
      await page.waitForSelector("[data-dialog=stop-all-done] .results li");
      const after = await pausedNow();
      assert.equal(after, 3, "every line is paused");
      assert.equal(after > before, true);
      assert.equal(await page.locator("[data-dialog=stop-all-done] .results li").count() >= after - before, true, "each one it paused is named");
      await page.click("[data-dialog=stop-all-done] [data-first]");
      await page.waitForSelector("[data-dialog]", { state: "detached" });
    });

    await step("Settings: the usage switch turns recording off and on, and the list says what was kept", async () => {
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      await page.getByRole("link", { name: "Usage events", exact: true }).click();
      await page.waitForSelector("[data-usage=on]");
      assert.equal(await page.locator("li[data-event]").count() >= 1, true, "the walk itself was recorded");
      await page.getByRole("switch", { name: "Record usage events" }).click();
      await page.waitForSelector("[data-usage=off]");
      assert.equal((await api(address, "/api/telemetry")).state.on, false);
      await page.getByRole("switch", { name: "Record usage events" }).click();
      await page.waitForSelector("[data-usage=on]");
      assert.equal((await api(address, "/api/telemetry")).state.on, true);
      await fits(page, "Settings");
    });

    await step("everywhere: the palette goes to a page by its name", async () => {
      await page.keyboard.press("Control+k");
      await page.waitForSelector("[data-dialog=palette]");
      await page.keyboard.type("numbers");
      await page.keyboard.press("Enter");
      await page.waitForSelector("[data-chart=out]");
      assert.equal(new URL(page.url()).pathname, "/numbers");
    });
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

const browser = await openBrowser();
try {
  console.log("Walking Genba's demo in a browser.");
  await firstRun(browser);
  await atWork(browser);
  assert.deepEqual(problems, [], "the pages reported problems");
  console.log(`The walk passed: ${steps} steps.`);
} catch (thrown) {
  process.exitCode = 1;
  console.error(`The walk failed after ${steps} steps.`);
  console.error(thrown instanceof Error ? (thrown.stack ?? thrown.message) : thrown);
  try {
    if (current && !current.isClosed()) {
      await current.screenshot({ path: FAILED });
      console.error(`What the page showed is in ${FAILED}`);
    }
  } catch {
    // The picture is a help, not a part of the walk.
  }
} finally {
  await browser.close();
  removeHome();
}
