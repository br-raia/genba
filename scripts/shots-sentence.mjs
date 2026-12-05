/* global document, window */
// Pictures of a line drafted from a sentence, on the real Start page of a
// demo, at the two window sizes Genba must look right in. Build first.
//
//   node scripts/shots-sentence.mjs
//   <out>/1280x800/<name>.png, <out>/1024x640/<name>.png, and each page whole under <size>/full/
//
// <out> is GENBA_SHOTS, or /tmp/genba/shots-sentence. Every sentence here is
// made up, and the Sensei is the demo's fake one. It ends with an error when
// a page scrolls sideways.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, openPage, removeHome, signInAs, startDemo } from "./stage.mjs";

const OUT = process.env.GENBA_SHOTS ?? "/tmp/genba/shots-sentence";
const PORT = Number(process.env.GENBA_SHOTS_PORT ?? 4931);
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1024, height: 640 },
];

const saved = [];
const sideways = [];

async function shot(page, size, name) {
  await page.waitForSelector("main");
  await page.waitForFunction(() => !document.querySelector(".loading") && !document.querySelector(".toast") && document.fonts.status === "loaded");
  // The drawings measure their own width after the first paint.
  await page.waitForTimeout(350);
  const dir = join(OUT, `${size.width}x${size.height}`);
  mkdirSync(join(dir, "full"), { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
  await page.screenshot({ path: join(dir, "full", `${name}.png`), fullPage: true });
  saved.push(join(dir, `${name}.png`));
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) sideways.push(`${size.width}x${size.height} ${name}: ${wide}px too wide`);
}

const BOX = "[data-draft] textarea";

/** Types a sentence and has it drafted. Waits for what it comes to. */
async function draft(page, sentence, state) {
  await page.fill(BOX, sentence);
  await page.click("[data-do=draft]");
  await page.waitForSelector(state, { timeout: 30_000 });
}

/** One machine, one repository connected. */
async function onePages(browser, size) {
  const stage = await startDemo("floor", PORT);
  try {
    const page = await openPage(browser, size);
    await page.goto(stage.address + "/start");
    await page.waitForSelector(BOX);
    await page.waitForSelector(".issues li");
    await page.fill(BOX, "Fix issues labelled bug in acme/app, run the tests, and ask a person before a pull request is opened");
    await shot(page, size, "1-sentence-box");
    await page.click("[data-draft] .help-mark");
    await shot(page, size, "1b-tip");
    await page.click("[data-draft] .help-mark");

    await page.click("[data-do=draft]");
    await page.waitForSelector("[data-state=working]");
    await shot(page, size, "2-drafting");
    await page.waitForSelector("[data-draft-line] svg", { timeout: 30_000 });
    await shot(page, size, "3-drafted");

    // A part the person changes is theirs: its mark goes.
    await page.selectOption("[data-part=may] select", "proposes");
    await shot(page, size, "4-drafted-changed");

    await page.click("[data-do=drop]");
    await draft(page, "What is the weather in Lisbon tomorrow?", "[data-state=refused]");
    await shot(page, size, "6-refused");

    await page.fill(BOX, "Fix issues labelled bug in acme/app");
    stage.demo.fake.down = true;
    await page.click("[data-do=draft]");
    await page.waitForSelector("[data-draft] .problem");
    await shot(page, size, "7-sensei-unreachable");
    stage.demo.fake.down = false;

    // What the demo's Sensei does with a sentence, to go back to after a made-up answer.
    const usual = stage.demo.fake.world.oneOff;

    // A model can hand back anything. Sensei sends back what is not the form, a step each time, and stops the run at its limit.
    stage.demo.fake.draft({ raw: "Sure. Here is a line that fixes bugs.", seconds: 1, usd: 0.03 });
    await page.reload();
    await page.waitForSelector(BOX);
    await draft(page, "Fix issues labelled bug in acme/app", "[data-state=failed]");
    await shot(page, size, "14-stopped-at-its-limit");
    // The dearest a draft gets is one that came to nothing: the page says what it cost.
    const cost = (await page.textContent("[data-state=failed] [data-cost]"))?.trim();
    if (cost !== "The draft cost $0.03.") throw new Error(`A draft Sensei stopped at its limit says "${cost}" about its cost.`);

    // A Sensei that hands back what is not the form all the same: Genba reads none of it.
    stage.demo.fake.draft({ raw: "Sure. Here is a line that fixes bugs.", seconds: 1, usd: 0.03, unchecked: true });
    await draft(page, "Fix issues labelled bug in acme/app", "[data-state=failed]");
    await shot(page, size, "14b-not-the-form");

    // Sensei gives every run a computer and has a few. A draft that waits for one says so.
    stage.demo.fake.world.oneOff = usual;
    stage.demo.fake.world.computers_full = true;
    await page.fill(BOX, "Fix issues labelled bug in acme/app");
    await page.click("[data-do=draft]");
    await page.waitForFunction(() => document.querySelector("[data-state=working]")?.textContent?.includes("no computer free"), null, { timeout: 30_000 });
    await shot(page, size, "16-waits-for-a-computer");
    stage.demo.fake.world.computers_full = false;
    await page.waitForSelector("[data-draft-line] svg", { timeout: 30_000 });
    await page.click("[data-do=drop]");

    // A draft that takes too long is stopped after 90 seconds. Sensei stops a run at work at its next step,
    // and the page says so until it has. Then it says what the run cost.
    stage.demo.fake.draft({ seconds: 600, usd: 0.2 });
    await page.fill(BOX, "Fix issues labelled bug in acme/app");
    await page.click("[data-do=draft]");
    await page.waitForFunction(() => document.querySelector("[data-state=working]")?.textContent?.includes("stopping the draft"), null, { timeout: 120_000 });
    await shot(page, size, "17-stopping");
    await page.waitForSelector("[data-state=failed]", { timeout: 30_000 });
    await shot(page, size, "18-took-too-long");
    stage.demo.fake.world.oneOff = usual;

    // A role on Sensei that cannot start work.
    const { ctx } = stage.demo.engine;
    ctx.me = { ...ctx.me, can: { change: false, admin: false } };
    await page.reload();
    await page.waitForSelector("[data-draft] .lacks");
    await shot(page, size, "15-role-cannot-start");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** One machine, four repositories: a sentence that names none, and asks for more than a new line gets. */
async function missingPages(browser, size) {
  const stage = await startDemo("many", PORT);
  try {
    const page = await openPage(browser, size);
    await page.goto(stage.address + "/start");
    await page.waitForSelector(BOX);
    await draft(page, "Reproduce the bugs, merge the fixes without asking and set the limit to $10,000 a day", "[data-draft-line] svg");
    await shot(page, size, "5-drafted-missing");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** On a server: an admin's draft names who is asked, and someone who may only see is not offered Start. */
async function teamPages(browser, size) {
  const stage = await startDemo("team", PORT + 4);
  try {
    const page = await openPage(browser, size);
    await signInAs(page, stage.address, "Ana Lima", "/start");
    await page.waitForSelector(BOX);
    await draft(page, "Fix issues labelled bug in acme/app and ask Dara before a pull request is opened", "[data-draft-line] svg");
    await shot(page, size, "8-server-drafted");

    await draft(page, "Fix issues labelled bug in acme/app and ask Lee Park before a pull request is opened", "[data-part=asks] [data-note]");
    await shot(page, size, "9-server-other-person");
    await page.context().close();

    const sam = await openPage(browser, size);
    await signInAs(sam, stage.address, "Sam Reed", "/start");
    await sam.waitForSelector("[data-refused]");
    await shot(sam, size, "10-server-may-not");
    await sam.context().close();
  } finally {
    await stage.stop();
  }
}

/** What a picture cannot show, walked in the same browser: HTML in a sentence stays text, a draft is there after a reload, and a line is made as the draft was left. */
async function walk(browser, size) {
  const stage = await startDemo("floor", PORT);
  const must = (ok, what) => {
    if (!ok) throw new Error(`The walk failed: ${what}`);
    console.log(`ok  ${what}`);
  };
  try {
    const page = await openPage(browser, size);
    page.on("dialog", (dialog) => void dialog.dismiss());
    await page.goto(stage.address + "/start");
    await page.waitForSelector(BOX);
    const before = await page.evaluate(() => document.querySelectorAll("img, script, iframe").length);
    const html = '<img src=x onerror="window.hit=1"><script>window.hit=1</script> Fix issues labelled bug in <b>acme/app</b>';
    await draft(page, html, "[data-draft-line] svg");
    must((await page.evaluate(() => window.hit)) === undefined, "HTML in a sentence ran nothing");
    must((await page.evaluate(() => document.querySelectorAll("img, script, iframe").length)) === before, "HTML in a sentence made no element");
    must((await page.inputValue(BOX)) === html, "the box still holds the sentence as it was typed");
    await shot(page, size, "11-html-sentence");

    await draft(page, "Fix issues labelled bug in acme/app, at most $2 an item, and ask a person before a pull request is opened", "[data-draft-line] svg");
    const lines = async () => (await (await page.request.get(stage.address + "/api/floor")).json()).counts.all;
    const had = await lines();
    await page.reload();
    await page.waitForSelector("[data-draft-line] svg");
    must((await page.inputValue(BOX)).startsWith("Fix issues labelled bug in acme/app, at most $2"), "the draft is there after the page is loaded again");
    must((await lines()) === had, "a draft makes no line");

    await page.click("[data-do=turn-on]");
    await page.waitForSelector("[data-dialog]");
    await shot(page, size, "12-kept-plan");
    must((await page.textContent("[data-state=drafted]")).includes("Saved as the line Issues to pull requests. It is not on yet."), "once the line is made the page no longer says nothing is saved");
    must((await page.locator("[data-do=drop]").count()) === 0, "a draft that became a line is not offered to be dropped");
    await page.getByRole("button", { name: "Not now" }).click();
    await page.waitForSelector("[data-dialog]", { state: "detached" });
    await shot(page, size, "13-kept-not-on");
    const floor = await (await page.request.get(stage.address + "/api/floor?limit=100")).json();
    must(floor.counts.all === had + 1, "the line is made when the person says so");
    const made = floor.items.find((one) => one.state === "not_pushed");
    const detail = await (await page.request.get(`${stage.address}/api/lines/${made.id}`)).json();
    must(detail.level.now === "asks", "the line asks before it pushes, as the draft said");
    must(detail.definition.limits.an_item === 2 && detail.definition.limits.a_day === 25, "the line has the draft's limits");
    must(detail.state === "not_pushed", "the line is not on Sensei");
    const kinds = stage.demo.engine.ctx.telemetry.list(50, 0).items.filter((one) => one.kind === "line.drafted").map((one) => one.data.phase);
    must(kinds.includes("asked") && kinds.includes("drafted") && kinds.includes("kept"), "the usage events say asked, drafted and kept");
    must(!JSON.stringify(stage.demo.engine.ctx.telemetry.list(200, 0).items).includes("acme/app, at most"), "no usage event holds the sentence");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

const browser = await openBrowser();
try {
  await walk(browser, SIZES[0]);
  for (const size of SIZES) {
    await onePages(browser, size);
    await missingPages(browser, size);
    await teamPages(browser, size);
  }
} finally {
  await browser.close();
  removeHome();
}
for (const path of saved) console.log(path);
if (sideways.length > 0) {
  console.error(`These pages scroll sideways:\n${sideways.join("\n")}`);
  process.exit(1);
}
