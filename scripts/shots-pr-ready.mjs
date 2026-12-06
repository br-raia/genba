/* global document */
// Pictures of what the pages say once a pull request opened: as a draft,
// and ready for review. Each is the real page in a real browser, served by
// the demo: a made-up Sensei inside this process, an empty temporary home
// folder, no real key and no real endpoint.
//
//   npm run build && GENBA_SHOTS=/some/folder node scripts/shots-pr-ready.mjs
//
// A line is made on the pages, turned on, and given one issue. That is done
// twice: once as the starting shape has it (a person approves the change
// first, so the pull request opens ready for review), once with nobody
// asked (so it opens as a draft). Each page is then drawn at every size.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openBrowser, openPage, removeHome, startDemo } from "./stage.mjs";

const OUT = process.env.GENBA_SHOTS;
if (!OUT) throw new Error("Say where the pictures go with GENBA_SHOTS.");
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1024, height: 640 },
  { width: 1024, height: 535 },
];
const PORT = Number(process.env.GENBA_SHOTS_PORT ?? 4871);
const KEY = "amfs_made_up_key_for_the_demo_0001";
const LONG = { timeout: 120_000 };
const ISSUE = 474;

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const part = (path) => import(pathToFileURL(join(ROOT, "dist", path)).href);

/** What was read off each page, for the record: its top sentences, its pill, and whether anything scrolled sideways. */
const notes = [];

/**
 * The page as it is at each size: loaded again at that size, so nothing is
 * left over from a wider one. `press` is something to open first, such as
 * the words behind a question mark.
 */
async function shots(page, name, ready, read, press = null) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.reload();
    await page.waitForSelector("main");
    await page.waitForSelector(ready, LONG);
    await page.waitForFunction(() => !document.querySelector(".loading") && !document.querySelector(".toast") && document.fonts.status === "loaded");
    // The pointer is where the last press left it. Moved off the page, nothing is drawn as hovered.
    await page.mouse.move(0, 0);
    if (press) {
      await page.click(press.on);
      await page.waitForSelector(press.shows);
    }
    await page.waitForTimeout(350);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    notes.push({ name, size: `${size.width}x${size.height}`, sideways: wide, says: await page.evaluate(read) });
    await page.screenshot({ path: join(OUT, `${name}-${size.width}x${size.height}.png`) });
  }
}

/** One line, one issue, one pull request: `kind` is how it opens. */
async function walk(browser, kind) {
  const stage = await startDemo("first", PORT, { feed: false });
  const { address } = stage;
  const { engine } = stage.demo;
  const { planLine, turnOn } = await part("actions/lines.js");
  const { levelText } = await part("lines/levels.js");
  try {
    const page = await openPage(browser, SIZES[0]);
    await page.goto(address + "/");
    await page.waitForSelector("[data-page=sign-in]");
    await page.fill("input[type=password]", KEY);
    await page.click("[data-do=save-key]");

    // The line is made as a person makes it: the repository, the starting shape, saved.
    await page.waitForSelector("[data-path=no_line]");
    await page.click(".pathc [data-do=next]");
    await page.waitForSelector("[data-setup=new] button.src[data-source]");
    await page.click("[data-do=next]");
    await page.waitForSelector("[data-shape]");
    await page.waitForSelector("[data-label]");
    await page.click("[data-do=save-line]");
    await page.waitForSelector("[data-setup=made]");
    const line = await page.locator("[data-page=setup]").getAttribute("data-line");

    // A draft is what a line opens that asks nobody: its file says so. The other is the file as the shape wrote it.
    if (kind === "draft") engine.ctx.folder.write(line, levelText(engine.ctx.folder.get(line).text, "draft"));
    await turnOn(engine, line, (await planLine(engine, line)).digest);

    await page.goto(address + "/start");
    await page.waitForSelector("[data-setup=on] .issues li");
    await page.check(`[data-issue="${ISSUE}"]`);
    await page.click("[data-do=give]");
    await page.waitForSelector("[data-now]");
    if (kind === "ready") {
      await page.waitForSelector("[data-now=needs_person] [data-answer=approve]", LONG);
      await page.click("[data-now] [data-answer=approve]");
    }
    await page.waitForSelector("[data-now=out] [data-do=open-pr]", LONG);

    await shots(page, `issue-${kind}-pull-request`, "[data-now=out] [data-do=open-pr]", () => ({
      pill: document.querySelector("[data-now] .pill, [data-now] [data-pill]")?.textContent?.trim() ?? null,
      top: document.querySelector("[data-now]")?.innerText ?? null,
      after: document.querySelector("[data-after]")?.innerText ?? null,
      button: document.querySelector("[data-do=open-pr]")?.innerText ?? null,
    }));

    await page.goto(address + "/");
    await shots(page, `home-after-${kind}-pull-request`, "[data-path=done]", () => ({ top: document.querySelector("[data-path]")?.innerText ?? null }));

    // What the line may do, where its level is shown, with what the level means opened.
    await page.goto(`${address}/lines/${line}?tab=may`);
    await shots(
      page,
      `line-level-${kind === "draft" ? "draft" : "asks"}`,
      ".may .rung[data-at=now]",
      () => ({
        level: document.querySelector(".may .rung[data-at=now]")?.getAttribute("data-level") ?? null,
        means: document.querySelector(".may .rung[data-at=now] .help-text")?.innerText ?? null,
        allowed: document.querySelector(".mayside")?.innerText ?? null,
      }),
      { on: ".may .rung[data-at=now] .help-mark", shows: ".may .rung[data-at=now] .help-text" },
    );
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

mkdirSync(OUT, { recursive: true });
const browser = await openBrowser();
try {
  await walk(browser, "draft");
  await walk(browser, "ready");
  writeFileSync(join(OUT, "notes.json"), JSON.stringify(notes, null, 2));
  const sideways = notes.filter((note) => note.sideways !== 0);
  if (sideways.length > 0) throw new Error(`These scroll sideways: ${sideways.map((note) => `${note.name} at ${note.size} by ${note.sideways}px`).join(", ")}`);
} finally {
  await browser.close();
  removeHome();
}
