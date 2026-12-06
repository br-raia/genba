/* global document */
// Pictures of the first use, from no line to the first pull request, in the
// order a person walks it. Each is the real page in a real browser, served
// by the demo: a made-up Sensei inside this process, an empty temporary home
// folder, no real key and no real endpoint.
//
//   npm run build && GENBA_SHOTS=/some/folder node scripts/shots-first-use.mjs
//
// The walk is done once for each window size. `key` pictures are also taken
// at the smallest one.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, openPage, removeHome, signInAs, startDemo } from "./stage.mjs";

const OUT = process.env.GENBA_SHOTS;
if (!OUT) throw new Error("Say where the pictures go with GENBA_SHOTS.");
const ONLY = process.env.GENBA_SIZES?.split(",") ?? null;
const SIZES = [
  { width: 1280, height: 800, all: true },
  { width: 1024, height: 640, all: true },
  { width: 1024, height: 535, all: false },
].filter((size) => !ONLY || ONLY.includes(`${size.width}x${size.height}`));
const PORT = 4861;
const KEY = "amfs_made_up_key_for_the_demo_0001";
const LONG = { timeout: 120_000 };

/** What the walk read off the pages, for the record: the titles of the tab and whether anything scrolled sideways. */
const notes = [];

async function shot(page, size, name, key = false) {
  if (!size.all && !key) return;
  await page.waitForSelector("main");
  await page.waitForFunction(() => !document.querySelector(".loading") && !document.querySelector(".toast") && document.fonts.status === "loaded");
  // The pointer is where the last press left it. Moved off the page, nothing is drawn as hovered.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350);
  mkdirSync(OUT, { recursive: true });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  notes.push({ name, size: `${size.width}x${size.height}`, title: await page.title(), sideways: wide });
  await page.screenshot({ path: join(OUT, `${name}-${size.width}x${size.height}.png`) });
}

const agent = (line, station) => `genba-${line}--${station}`;

async function pick(page, numbers) {
  await page.waitForSelector(".issues li");
  for (const number of numbers) await page.check(`[data-issue="${number}"]`);
}

/** Starts a try of the line on some issues from its setup, and leaves the page on the try. */
async function tryOn(page, address, line, numbers) {
  await page.goto(`${address}/start?line=${line}`);
  await page.waitForSelector("[data-page=setup]");
  if ((await page.locator("[data-step='3'][data-state=now]").count()) === 0) await page.click("[data-do=try-again]");
  await pick(page, numbers);
  await page.waitForFunction(() => document.querySelector("[data-cost]")?.textContent?.includes("$"));
  await page.click("[data-do=try]");
  await page.waitForSelector("[data-try]");
}

/** The walk of the person who sets it up: from no line to the first pull request, then the other ways a try ends. */
async function walk(browser, size) {
  const stage = await startDemo("first", PORT, { feed: false });
  const { address } = stage;
  const fake = stage.demo.fake;
  try {
    const page = await openPage(browser, size);
    await page.goto(address + "/");
    await page.waitForSelector("[data-page=sign-in]");
    await page.fill("input[type=password]", KEY);
    await page.click("[data-do=save-key]");

    await page.waitForSelector("[data-path=no_line]");
    await shot(page, size, "01-home-no-line", true);

    await page.click(".pathc [data-do=next]");
    await page.waitForSelector("[data-setup=new] button.src[data-source]");
    await shot(page, size, "02-setup-1-choose-repository", true);

    await page.click("[data-do=next]");
    await page.waitForSelector("[data-shape]");
    await page.waitForSelector("[data-label]");
    await shot(page, size, "03-setup-2-what-it-does", true);

    await page.click("[data-do=save-line]");
    await page.waitForSelector("[data-setup=made]");
    const line = await page.locator("[data-page=setup]").getAttribute("data-line");
    await pick(page, [471, 472, 473]);
    await page.waitForFunction(() => document.querySelector("[data-cost]")?.textContent?.includes("$"));
    await shot(page, size, "04-setup-3-try-pick-issues", true);

    // Leaving and coming back: Home knows the line, every other page says the next step, and the setup opens where it was left.
    await page.goto(address + "/");
    await page.waitForSelector("[data-path=made]");
    await page.waitForSelector(".lane svg.pic");
    await shot(page, size, "05-home-line-saved-not-on", true);
    await page.goto(address + "/numbers");
    await page.waitForSelector("[data-next=made]");
    await shot(page, size, "06-next-strip-on-another-page");
    await page.goto(address + "/start");
    await page.waitForSelector("[data-setup=made] .issues li");
    await shot(page, size, "07-setup-came-back-not-blank", true);

    await tryOn(page, address, line, [471, 472, 473]);
    await page.waitForSelector("[data-try=running]");
    await page.waitForSelector(".tryp svg");
    await page.waitForSelector("[data-doing]", { timeout: 60_000 });
    await shot(page, size, "08-try-running", true);
    await page.waitForSelector("[data-try=done]", LONG);
    await shot(page, size, "09-try-finished-worked", true);
    const tryAddress = page.url();

    await page.goto(address + "/");
    await page.waitForSelector("[data-path=tried]");
    await shot(page, size, "10-home-after-the-try");

    // An issue of the try: its story says it was a rehearsal, leads back to its try, and has the next step.
    await page.goto(tryAddress);
    await page.locator("[data-result=would_open]").first().click();
    await page.waitForSelector("[data-now=out] [data-try-of]");
    await page.waitForSelector(".card.route svg");
    await shot(page, size, "11-issue-of-a-try-links-back", true);
    await page.click("[data-do=back-to-try]");
    await page.waitForSelector("[data-try=done]");

    await page.goto(address + "/start");
    await page.waitForSelector("[data-setup=tried]");
    await shot(page, size, "12-setup-4-turn-it-on");
    await page.click("[data-do=turn-on]");
    await page.waitForSelector("[data-dialog=plan] .plan-steps li");
    await shot(page, size, "13-turn-on-what-will-happen", true);
    await page.click("[data-do=plan-yes]");
    await page.waitForSelector("[data-setup=on] .issues li");
    await shot(page, size, "14-setup-5-give-first-issue", true);

    await page.goto(address + "/");
    await page.waitForSelector("[data-path=on]");
    await shot(page, size, "15-home-on-no-issue-yet");

    // The first real issue: it works, it waits for the person, it becomes a pull request.
    await page.goto(address + "/start");
    await page.waitForSelector("[data-setup=on]");
    await pick(page, [474]);
    await page.click("[data-do=give]");
    await page.waitForSelector("[data-now=working]");
    await page.waitForSelector("[data-now=working] [data-doing]");
    await page.waitForSelector(".card.route svg");
    await shot(page, size, "16-issue-working", true);
    await page.goto(address + "/");
    await page.waitForSelector("[data-path=working], [data-path=waiting]");
    await shot(page, size, "17-home-working");
    await page.waitForSelector("[data-path=waiting]", LONG);
    await page.waitForFunction(() => document.title.startsWith("(1)"));
    await shot(page, size, "18-home-waiting-for-you", true);
    await page.goto(address + "/numbers");
    await page.waitForSelector("[data-next=waiting]");
    await shot(page, size, "19-next-strip-says-it-waits");
    await page.click("[data-next=waiting] [data-do=next]");
    await page.waitForSelector("[data-now=needs_person] [data-answer=approve]");
    await page.waitForSelector(".card.route svg");
    await shot(page, size, "20-issue-waiting-decision-first", true);
    await page.click("[data-now] [data-answer=approve]");
    await page.waitForSelector("[data-now=out] [data-do=open-pr]", LONG);
    await page.waitForSelector(".card.route svg");
    await shot(page, size, "21-issue-pull-request-open", true);
    await page.goto(address + "/");
    await page.waitForSelector("[data-path=done]");
    await shot(page, size, "22-home-path-complete", true);

    // The other ways a try ends, as a person meets them: on a second line that is saved and still off.
    await page.click("[data-do=new-line]");
    await page.waitForSelector("[data-setup=new] button.src[data-source]");
    await page.click("[data-do=next]");
    await page.click("[data-shape=reproduce-first]");
    await page.waitForSelector("[data-label=there]");
    await page.click("[data-do=save-line]");
    await page.waitForSelector("[data-setup=made]");
    const second = await page.locator("[data-page=setup]").getAttribute("data-line");

    fake.script(agent(second, "reproduce"), { end: "send_back", why: "The issue does not say what the right total is, so there is nothing to check a change against.", summary: "The issue is not ready to be worked on." }, 475);
    fake.script(agent(second, "fix"), { end: "fail", why: "The tests could not be run: the install step ended with an error.", seconds: 6 }, 476);
    await tryOn(page, address, second, [475, 476, 477]);
    await page.waitForSelector("[data-try=done]", LONG);
    await shot(page, size, "23-try-finished-mixed", true);

    fake.script(agent(second, "reproduce"), { end: "send_back", why: "It asks for two different things. Split it into two issues.", summary: "The issue is not ready to be worked on." }, 484);
    fake.script(agent(second, "fix"), { end: "fail", why: "The tests could not be run: the install step ended with an error.", seconds: 5 }, 479);
    await tryOn(page, address, second, [484, 479]);
    await page.waitForSelector("[data-try=done]", LONG);
    await shot(page, size, "24-try-finished-none-worked", true);

    await tryOn(page, address, second, [480]);
    await page.waitForSelector("[data-try=done]", LONG);
    await shot(page, size, "25-try-finished-one-issue");

    fake.script(agent(second, "fix"), { seconds: 600, doing: ["Reading the code"] }, 481);
    await tryOn(page, address, second, [481]);
    await page.waitForSelector("[data-try=running]");
    // Cancelled the way a person does it, while a step works on it: the issue's page, then "Cancel this issue".
    await page.waitForSelector("[data-doing]", { timeout: 60_000 });
    await page.click("a[data-result=working]");
    await page.waitForSelector("[data-now]");
    await page.getByRole("button", { name: "Cancel this issue" }).click();
    await page.getByRole("button", { name: "Cancel it", exact: true }).click();
    await page.waitForSelector("[data-now=cancelled]", LONG);
    await page.click("[data-do=back-to-try]");
    await page.waitForSelector("[data-try=done]", LONG);
    await shot(page, size, "26-try-cancelled");

    await tryOn(page, address, second, [471, 472, 473, 482, 483]);
    await page.waitForSelector("[data-try=running]");
    await page.waitForSelector("[data-doing]", { timeout: 60_000 });
    await shot(page, size, "27-try-running-five-issues");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** The teammate who reviews, and the person who only looks: both arrive in the middle of a line that already runs. */
async function others(browser, size) {
  const stage = await startDemo("team", PORT);
  const { address } = stage;
  try {
    // A developer arrives from a link to one issue that waits.
    const dara = await openPage(browser, size);
    await signInAs(dara, address, "Dara Okafor", "/needs-you");
    const waiting = await dara.evaluate(async () => (await (await fetch("/api/needs-you")).json()).items.find((one) => one.kind === "item"));
    await dara.goto(`${address}/items/${waiting.id}`);
    await dara.waitForSelector("[data-now=needs_person]");
    await dara.waitForSelector(".card.route svg");
    await shot(dara, size, "28-teammate-arrives-at-one-issue", true);
    await dara.goto(address + "/");
    await dara.waitForSelector("[data-page=home]");
    await dara.waitForSelector(".lane svg.pic, [data-section]");
    await shot(dara, size, "29-teammate-home");
    await dara.context().close();

    // A viewer sees the same and is told why they cannot act.
    const sam = await openPage(browser, size);
    await signInAs(sam, address, "Sam Reed");
    await sam.waitForSelector("[data-page=home]");
    await sam.waitForSelector(".lane svg.pic, [data-section]");
    await shot(sam, size, "30-viewer-home");
    await sam.goto(`${address}/items/${waiting.id}`);
    await sam.waitForSelector("[data-now=needs_person]");
    await sam.waitForSelector(".card.route svg");
    await shot(sam, size, "31-viewer-issue-may-not-answer", true);
    await sam.context().close();
  } finally {
    await stage.stop();
  }
}

const browser = await openBrowser();
try {
  for (const size of SIZES) {
    await walk(browser, size);
    if (process.env.GENBA_ONLY !== "walk") await others(browser, size);
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "walk-notes.json"), JSON.stringify(notes, null, 2));
  const sideways = notes.filter((note) => note.sideways !== 0);
  if (sideways.length > 0) throw new Error(`These scroll sideways: ${sideways.map((note) => `${note.name} at ${note.size} by ${note.sideways}px`).join(", ")}`);
} finally {
  await browser.close();
  removeHome();
}
