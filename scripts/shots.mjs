/* global document */
// Saves a picture of every page and important state, at the two window sizes
// Genba must look right in. Run it with `npm run shots` (it builds first).
//
//   /tmp/genba/shots/1280x800/<name>.png
//   /tmp/genba/shots/1024x640/<name>.png
//
// With --full it also saves each page whole (not only what the window shows)
// under <size>/full/. It says so when a page scrolls sideways, and ends with
// an error then.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, openPage, removeHome, startDemo } from "./stage.mjs";

const OUT = process.env.GENBA_SHOTS ?? "/tmp/genba/shots";
const FULL = process.argv.includes("--full");
const ONLY = process.argv.filter((one) => !one.startsWith("--")).slice(2);
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1024, height: 640 },
];

const saved = [];
const sideways = [];

/** Waits until the page has read what it shows. */
async function settled(page) {
  await page.waitForSelector("main");
  // What a page says after an action goes away by itself: the picture is of the page.
  await page.waitForFunction(() => !document.querySelector(".loading") && !document.querySelector(".toast") && document.fonts.status === "loaded");
  // The drawings measure their own width after the first paint.
  await page.waitForTimeout(350);
}

async function shot(page, size, name) {
  if (ONLY.length > 0 && !ONLY.includes(name)) return;
  await settled(page);
  const dir = join(OUT, `${size.width}x${size.height}`);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}.png`);
  await page.screenshot({ path });
  saved.push(path);
  if (FULL) {
    mkdirSync(join(dir, "full"), { recursive: true });
    await page.screenshot({ path: join(dir, "full", `${name}.png`), fullPage: true });
  }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) sideways.push(`${size.width}x${size.height} ${name}: ${wide}px too wide`);
}

const api = async (address, path) => (await fetch(address + path)).json();

/** The demo with three lines: most pages. */
async function floorPages(browser, size) {
  const stage = await startDemo("floor", 4811, { readAll: true });
  const { address } = stage;
  try {
    const page = await openPage(browser, size);
    await page.goto(address + "/");
    await page.waitForSelector(".lane[data-line]");
    await shot(page, size, "floor-few");

    // The station with the most on it shows the most.
    const lines = (await api(address, "/api/floor")).items;
    const busy = lines
      .flatMap((line) => line.stations.map((station) => ({ line: line.id, station })))
      .filter((one) => one.station.kind !== "person")
      .sort((a, b) => Number(b.station.lamp === "working") - Number(a.station.lamp === "working") || b.station.on - a.station.on)[0];
    await page.goto(`${address}/lines/${busy.line}/stations/${busy.station.id}`);
    await page.waitForSelector(".machine svg");
    await shot(page, size, "station");

    await page.goto(address + "/lines/issues-to-prs");
    await page.waitForSelector(".code textarea");
    await shot(page, size, "station-rules");

    const out = (await api(address, "/api/lines/issues-to-prs/items?state=out&limit=5")).items[0];
    await page.goto(`${address}/items/${out.id}`);
    await page.waitForSelector(".route svg");
    await shot(page, size, "item");

    const needs = (await api(address, "/api/needs-you")).items;
    const waiting = needs.find((need) => need.kind === "item");
    await page.goto(`${address}/items/${waiting.item.id}`);
    await page.waitForSelector("[data-answer]");
    await shot(page, size, "item-waiting");

    // What became of a pull request: one merged, one closed without merging, one whose checks fail.
    const withPull = stage.demo.engine.ctx.store.recent("issues-to-prs").filter((item) => item.pull);
    const fates = {
      "item-merged": withPull.find((item) => item.pull.state === "merged"),
      "item-closed": withPull.find((item) => item.pull.state === "closed"),
      "item-checks-failing": withPull.find((item) => item.pull.state === "open" && item.pull.checks === "failing"),
    };
    for (const [name, item] of Object.entries(fates)) {
      if (!item) throw new Error(`The demo has no item for the picture ${name}.`);
      await page.goto(`${address}/items/${item.id}`);
      await page.waitForSelector(".route svg");
      await page.waitForSelector("[data-fate]");
      await shot(page, size, name);
    }

    await page.goto(`${address}/items/${out.id}?tab=change`);
    await page.waitForSelector(".patch, .why");
    await shot(page, size, "item-change");

    await page.goto(`${address}/needs-you?at=${waiting.id}`);
    await page.waitForSelector(".nqd .journey svg");
    await shot(page, size, "needs-you");

    // A line that stopped itself, where it waits for someone.
    await page.goto(address + "/needs-you?at=fix-failing-checks");
    await page.waitForSelector("[data-need=fix-failing-checks] [data-do=resume]");
    await shot(page, size, "needs-stopped");

    // An offer to let a line do more, with its numbers.
    const offer = needs.find((need) => need.kind === "offer");
    await page.goto(`${address}/needs-you?at=${offer.id}`);
    await page.waitForSelector(".nqd .ladder");
    await shot(page, size, "needs-offer");

    // What a line may do: the steps, the one it is on, and the offer.
    await page.goto(`${address}/lines/${offer.line}?tab=may`);
    await page.waitForSelector(".may .ladder");
    await shot(page, size, "line-may");
    await page.click(".may [data-do=accept]");
    await page.waitForSelector("[data-dialog=level] .plan-steps");
    await shot(page, size, "line-may-plan");
    await page.keyboard.press("Escape");

    // The same for the line that stopped itself: no offer, and when it stopped.
    await page.goto(address + "/lines/fix-failing-checks?tab=may");
    await page.waitForSelector(".may .ladder");
    await shot(page, size, "line-may-stopped");

    await page.goto(address + "/numbers");
    await page.waitForSelector("[data-chart=out] svg");
    await page.waitForSelector("[data-chart=fates] .fbar");
    await shot(page, size, "numbers");
    // On a small window the pull requests are a scroll away.
    await page.locator("[data-chart=fates]").scrollIntoViewIfNeeded();
    await shot(page, size, "numbers-fates");

    await page.goto(address + "/numbers?line=issues-to-prs");
    await page.waitForSelector("[data-chart=fates] .fbar");
    await shot(page, size, "numbers-line");

    await page.goto(address + "/sources");
    await page.waitForSelector("[data-list=issues] .rows li");
    await shot(page, size, "sources");

    await page.goto(address + "/settings");
    await page.waitForSelector("[data-sign-in]");
    await shot(page, size, "settings-genba");

    await page.goto(address + "/settings/limits");
    await page.waitForSelector("[data-list=limits]");
    await shot(page, size, "settings-limits");

    await page.goto(address + "/settings/lines");
    await page.waitForSelector("[data-list=lines] .rows li");
    await shot(page, size, "settings-lines");

    await page.goto(address + "/settings/usage");
    await page.waitForSelector("[data-list=events] .rows li");
    await shot(page, size, "settings-usage");

    await page.goto(address + "/");
    await page.waitForSelector(".lane[data-line]");
    await page.keyboard.press("Control+k");
    await page.waitForSelector("[data-dialog=palette]");
    await shot(page, size, "palette");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Stop all lines" }).click();
    await page.waitForSelector("[data-dialog=stop-all]");
    await shot(page, size, "stop-all");
    await page.keyboard.press("Escape");
    // Closing the dialog gives the button its focus back. The next picture is of the page at rest.
    await page.evaluate(() => document.activeElement?.blur());

    // Sensei goes away: the pages keep what they had and say so.
    stage.demo.fake.down = true;
    await page.waitForSelector("[data-banner]", { timeout: 60_000 });
    await shot(page, size, "sensei-unreachable");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** Made-up names for an account with many people. None of them is anyone. */
const FIRST = ["Abel", "Bea", "Chidi", "Dana", "Elio", "Farah", "Gus", "Hana", "Ivo", "Jun", "Kira", "Lars"];
const LAST = ["Arden", "Bakshi", "Castell", "Dvorak", "Eze"];

/** Asking someone else about an item that waits: the floor, Needs you, the item and the dialog. */
async function askPages(browser, size) {
  const stage = await startDemo("floor", 4811, { readAll: true });
  const { address } = stage;
  try {
    const page = await openPage(browser, size);
    // The floor says who a station waits for when that is not you.
    await page.goto(address + "/");
    await page.waitForSelector(".lane [data-waits-for]");
    await shot(page, size, "ask-floor");

    const needs = (await api(address, "/api/needs-you")).items;
    const handed = needs.find((need) => need.kind === "item" && !need.waits_for.you);
    const mine = needs.find((need) => need.kind === "item" && need.waits_for.you);
    if (!handed || !mine) throw new Error("The demo has no item that was handed on, or none that waits for you.");

    // Needs you: the handed-on item is last, under its own words, and open here.
    await page.goto(`${address}/needs-you?at=${handed.id}`);
    await page.waitForSelector(".nqd [data-asked]");
    await shot(page, size, "ask-needs-you");

    // The item says who was asked, and when.
    await page.goto(`${address}/items/${handed.item.id}`);
    await page.waitForSelector("[data-now] [data-asked]");
    await shot(page, size, "ask-item");

    // The station it waits at says who, too.
    await page.goto(`${address}/lines/issues-to-prs/stations/triage`);
    await page.waitForSelector(".machine");
    await shot(page, size, "ask-station");

    // The dialog, on an item that waits for you: a few people, one picked, a note.
    await page.goto(`${address}/needs-you?at=${mine.id}`);
    await page.waitForSelector(".nqd [data-do=ask]");
    await shot(page, size, "ask-needs-mine");
    await page.click(".nqd [data-do=ask]");
    await page.waitForSelector("[data-dialog=ask] .people label");
    await page.locator("[data-dialog=ask] .people label", { hasText: "Sam Reed" }).click();
    await page.fill("[data-dialog=ask] textarea", "You know the invoice totals best. Is rounding each line right?");
    await shot(page, size, "ask-dialog");
    await page.keyboard.press("Escape");

    // The same on an account with many people: a search box, and the list still fits.
    for (const last of LAST) for (const first of FIRST) stage.demo.fake.person({ name: `${first} ${last}` });
    await page.click(".nqd [data-do=ask]");
    await page.waitForSelector("[data-dialog=ask] input[type=search]");
    await shot(page, size, "ask-dialog-many");
    await page.fill("[data-dialog=ask] input[type=search]", "ba");
    await page.locator("[data-dialog=ask] .people label", { hasText: "Dana Bakshi" }).click();
    await shot(page, size, "ask-dialog-search");
    await page.keyboard.press("Escape");

    // More people than Sensei lists: the dialog says the list is not whole.
    for (let number = 0; number < 160; number++) stage.demo.fake.person({ name: `Person ${String(number).padStart(3, "0")}` });
    await page.click(".nqd [data-do=ask]");
    await page.waitForSelector("[data-dialog=ask] [data-truncated]");
    await page.locator("[data-dialog=ask] [data-truncated]").scrollIntoViewIfNeeded();
    await shot(page, size, "ask-dialog-truncated");
    await page.keyboard.press("Escape");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** The demo with seventeen lines. */
async function manyPages(browser, size) {
  const stage = await startDemo("many");
  try {
    const page = await openPage(browser, size);
    await page.goto(stage.address + "/");
    await page.waitForSelector("[data-section]");
    await shot(page, size, "floor-many");
    await page.goto(stage.address + "/numbers?days=30");
    await page.waitForSelector("[data-chart=out] svg");
    await shot(page, size, "numbers-many");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** The first run: no sign-in, then Start, a try, and the plan. */
async function firstPages(browser, size) {
  const stage = await startDemo("first");
  try {
    const page = await openPage(browser, size);
    await page.goto(stage.address + "/");
    await page.waitForSelector("[data-page=sign-in]");
    await shot(page, size, "sign-in");

    await page.fill("input[type=password]", "amfs_made_up_key_for_the_demo_0001");
    await page.click("[data-do=save-key]");
    await page.waitForSelector(".steps");
    await page.waitForSelector(".issues li");
    await shot(page, size, "start-1-found");

    await page.click("[data-shape=reproduce-first]");
    await shot(page, size, "start-2-shape");

    for (const number of [471, 472, 473]) await page.check(`[data-issue="${number}"]`);
    await page.waitForFunction(() => document.querySelector(".trybar .tl span")?.textContent?.includes("$"));
    await shot(page, size, "start-3-pick");

    await page.click("[data-do=try]");
    await page.waitForSelector("[data-try=running]");
    await page.waitForSelector(".tryp svg");
    await shot(page, size, "try-running");

    await page.waitForSelector("[data-try=done]", { timeout: 120_000 });
    await shot(page, size, "try-done");

    await page.click("[data-do=turn-on]");
    await page.waitForSelector("[data-dialog=plan] .plan-steps");
    await shot(page, size, "plan");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

const browser = await openBrowser();
try {
  for (const size of SIZES) {
    // With names given, only the demos those pictures come from are started.
    const asked = ONLY.length === 0 || ONLY.some((name) => name.startsWith("ask-"));
    const rest = ONLY.length === 0 || ONLY.some((name) => !name.startsWith("ask-"));
    if (rest) await floorPages(browser, size);
    if (asked) await askPages(browser, size);
    if (rest) await manyPages(browser, size);
    if (rest) await firstPages(browser, size);
  }
} finally {
  await browser.close();
  removeHome();
}

console.log(`Saved ${saved.length} pictures in ${OUT}.`);
for (const path of saved) console.log(`  ${path}`);
if (sideways.length > 0) {
  console.error("These pages scroll sideways:");
  for (const one of sideways) console.error(`  ${one}`);
  process.exitCode = 1;
}
