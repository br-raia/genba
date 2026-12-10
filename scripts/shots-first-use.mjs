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

    // With no line yet, every page of the top bar says why it is empty and where a line is made.
    await page.goto(address + "/work");
    await page.waitForSelector("[data-page=work] [data-empty=no-line]");
    await shot(page, size, "p2-work-no-line", true);
    await page.goto(address + "/lines");
    await page.waitForSelector("[data-page=lines] [data-empty=no-line]");
    await shot(page, size, "p2-lines-no-line", true);
    await page.goto(address + "/numbers");
    await page.waitForSelector("[data-empty=numbers]");
    await shot(page, size, "p2-numbers-no-line", true);
    await page.goto(address + "/settings/lines");
    await page.waitForSelector("[data-says=lines]");
    await shot(page, size, "p2-settings-files-no-line");
    await page.goto(address + "/settings/limits");
    await page.waitForSelector("[data-says=limits]");
    await shot(page, size, "p2-settings-limits-no-line");
    await page.goto(address + "/");
    await page.waitForSelector("[data-path=no_line]");

    await page.click(".pathc [data-do=next]");
    await page.waitForSelector("[data-setup=new] button.src[data-source]");
    await shot(page, size, "02-setup-1-choose-repository", true);

    await page.click("[data-do=next]");
    await page.waitForSelector("[data-shape]");
    await page.waitForSelector("[data-label]");
    await shot(page, size, "03-setup-2-what-it-does", true);

    // Leaving before the line is saved: the browser kept the choices, and the setup says they are not saved yet.
    await page.goto(address + "/lines");
    await page.waitForSelector("[data-page=lines]");
    await page.goto(address + "/start");
    await page.waitForSelector("[data-kept]");
    await page.waitForSelector("[data-shape]");
    await shot(page, size, "p2-setup-choices-kept-not-saved", true);

    await page.click("[data-do=save-line]");
    await page.waitForSelector("[data-setup=made]");
    const line = await page.locator("[data-page=setup]").getAttribute("data-line");
    await page.waitForSelector(".issues li");
    await shot(page, size, "p2-setup-3-no-issue-ticked");
    await pick(page, [471, 472, 473]);
    await page.waitForFunction(() => document.querySelector("[data-cost]")?.textContent?.includes("$"));
    await shot(page, size, "04-setup-3-try-pick-issues", true);

    // The line is saved and off: its own page, the list of lines, Work and Numbers each say so.
    await page.goto(`${address}/lines/${line}`);
    await page.waitForSelector("[data-page=line] .lane svg.pic");
    await shot(page, size, "p2-line-saved-off", true);
    await page.goto(address + "/lines");
    await page.waitForSelector("[data-lines-rows] li");
    await shot(page, size, "p2-lines-one-line-strip-is-a-link");
    await page.goto(address + "/work");
    await page.waitForSelector("[data-page=work] [data-empty=nothing-ran]");
    await shot(page, size, "p2-work-nothing-ran");
    await page.goto(address + "/numbers");
    await page.waitForSelector("[data-empty=numbers]");
    await shot(page, size, "p2-numbers-no-line-on");

    // Leaving and coming back: Home knows the line, every other page says the next step, and the setup opens where it was left.
    await page.goto(address + "/");
    await page.waitForSelector("[data-path=made]");
    await page.waitForSelector(".lane svg.pic");
    await shot(page, size, "05-home-line-saved-not-on", true);
    // Numbers offers the line's next step itself, so the strip is shown on a page that does not: Work.
    await page.goto(address + "/work");
    await page.waitForSelector("[data-next=made]");
    await shot(page, size, "06-next-strip-on-another-page");
    // The strip hidden by mistake: Home says so, and shows it again.
    await page.click(".nextstrip .hide");
    await page.waitForSelector(".nextstrip", { state: "detached" });
    await page.goto(address + "/");
    await page.waitForSelector("[data-strip-hidden]");
    await page.waitForSelector(".lane svg.pic");
    await shot(page, size, "p2-home-strip-hidden");
    await page.click("[data-do=show-strip]");
    await page.waitForSelector("[data-strip-hidden]", { state: "detached" });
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

    // After a try: Numbers says a try is not counted and links to it, Work lists its issues as tries, the line's page lists it, and the palette finds it.
    await page.goto(address + "/numbers");
    await page.waitForSelector("[data-empty=numbers] [data-tries='1']");
    await shot(page, size, "p2-numbers-empty-with-a-try", true);
    await page.goto(address + "/work");
    await page.waitForSelector("[data-work-rows] li");
    await shot(page, size, "p2-work-only-a-try");
    await page.goto(`${address}/lines/${line}`);
    await page.waitForSelector("[data-page=line] [data-card=tries] li");
    await shot(page, size, "p2-line-tried-not-on");
    await page.click("footer .keys");
    await page.fill("[data-dialog=palette] input", "try");
    await page.waitForSelector("#palette-list li");
    await shot(page, size, "p2-palette-finds-the-try");
    await page.fill("[data-dialog=palette] input", "472");
    await page.waitForFunction(() => [...document.querySelectorAll("#palette-list li")].some((one) => one.textContent?.includes("#472")));
    await shot(page, size, "p2-palette-finds-an-issue-by-number");
    await page.keyboard.press("Escape");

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
    await page.goto(`${address}/lines/${line}`);
    await page.waitForSelector("[data-page=line] .lane svg.pic");
    await shot(page, size, "p2-line-on-no-issue-yet");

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
    await page.goto(`${address}/lines/${line}`);
    await page.waitForSelector("[data-line-now=needs_person] ~ .floor svg.pic");
    await shot(page, size, "p2-line-an-issue-waits-for-you", true);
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

    // The line after its first pull request: on with nothing to do, then paused, with the way back.
    await page.goto(`${address}/lines/${line}`);
    await page.waitForSelector("[data-page=line] [data-card=recent] li");
    await shot(page, size, "p2-line-on-nothing-needed", true);
    await page.goto(address + "/work");
    await page.waitForSelector("[data-work-rows] li");
    await shot(page, size, "p2-work-a-pull-request-and-a-try", true);
    await page.goto(`${address}/work?tries=1`);
    await page.waitForSelector("[data-work-rows] li");
    await shot(page, size, "p2-work-only-tries");
    await page.goto(address + "/numbers");
    await page.waitForSelector("[data-chart=out] svg");
    await shot(page, size, "p2-numbers-first-issue-and-a-try");
    await page.goto(`${address}/lines/${line}`);
    await page.waitForSelector("[data-card=on] [role=switch]");
    await page.click("[data-card=on] [role=switch]");
    await page.waitForSelector("[data-line-now=stopped]");
    await shot(page, size, "p2-line-paused");
    await page.goto(address + "/");
    await page.waitForSelector("[data-page=home] .lane svg.pic");
    await shot(page, size, "p2-home-line-paused");
    await page.goto(`${address}/lines/${line}`);
    await page.waitForSelector("[data-line-now=stopped] [data-do=resume]");
    await page.click("[data-line-now] [data-do=resume]");
    await page.waitForSelector("[data-line-now=flowing], [data-line-now=quiet]");
    await page.goto(address + "/");
    await page.waitForSelector("[data-page=home]");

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

const json = (page, path) => page.evaluate(async (at) => (await fetch(at)).json(), path);

/** The pages of the top bar and what is under them, on lines that already run: a few lines, then many. */
async function scenes(browser, size) {
  let stage = await startDemo("floor", PORT, { readAll: true });
  try {
    const { address } = stage;
    const page = await openPage(browser, size);
    const at = (path) => page.goto(address + path);
    await at("/");
    await page.waitForSelector("[data-page=home] .lane svg.pic");
    await shot(page, size, "p2-home-four-lines", true);

    await at("/work");
    await page.waitForSelector("[data-work-rows] li");
    await shot(page, size, "p2-work-rows", true);
    await at("/work?ended=stopped");
    await page.waitForSelector("[data-work-rows] li, [data-empty]");
    await shot(page, size, "p2-work-only-stopped");
    const some = (await json(page, "/api/work?limit=3")).items[1];
    const number = some.item.ref.replace("#", "");
    await at(`/work?q=${number}`);
    await page.waitForSelector("[data-work-rows] li");
    await shot(page, size, "p2-work-found-by-number");
    await at("/work?q=zebra%20crossing");
    await page.waitForSelector("[data-empty=filtered]");
    await shot(page, size, "p2-work-nothing-fits");

    await at("/lines");
    await page.waitForSelector("[data-lines-rows] li");
    await shot(page, size, "p2-lines-four-lines", true);
    const lines = (await json(page, "/api/floor?limit=200")).items;
    for (const state of ["needs_person", "flowing", "stopped", "quiet"]) {
      // A line that is offered a level says that first, and has its own picture below.
      const one = lines.find((line) => line.state === state && !line.offer) ?? lines.find((line) => line.state === state);
      if (!one) continue;
      await at(`/lines/${one.id}`);
      await page.waitForSelector(`[data-line-now=${state}] ~ .floor svg.pic`);
      await shot(page, size, `p2-line-${state === "flowing" ? (one.offer ? "is-offered-a-level" : "working-nothing-needed") : state.replace("_", "-")}`, state === "needs_person");
    }
    const open = lines.find((line) => line.state === "needs_person") ?? lines[0];
    await at(`/lines/${open.id}?tab=history`);
    await page.waitForSelector(".list .rows li");
    await shot(page, size, "p2-line-its-issues");
    await at(`/lines/${open.id}?tab=may`);
    await page.waitForSelector(".crumbs .seg a.on");
    await page.waitForTimeout(400);
    await shot(page, size, "p2-line-what-it-may-do");
    await at(`/lines/${open.id}?tab=rules`);
    await page.waitForSelector(".editor textarea");
    await shot(page, size, "p2-line-its-file");
    await at(`/lines/${open.id}/steps/${open.stations[1].id}`);
    await page.waitForSelector(".machine svg");
    await shot(page, size, "p2-step-of-a-line", true);
    await at(`/lines/${open.id}/steps/${open.stations[1].id}?tab=history`);
    await page.waitForSelector(".list");
    await shot(page, size, "p2-step-its-issues");
    // An address kept from before the pages were renamed still opens the same step.
    await at(`/lines/${open.id}/stations/${open.stations[1].id}`);
    await page.waitForSelector(".machine svg");
    await shot(page, size, "p2-old-address-of-a-step");

    await at("/numbers");
    await page.waitForSelector("[data-chart=out] svg");
    await shot(page, size, "p2-numbers-charts", true);
    await at(`/numbers?days=7&line=${open.id}`);
    await page.waitForSelector("[data-chart=out] svg");
    await shot(page, size, "p2-numbers-one-line-7-days");

    await at("/settings");
    await page.waitForSelector("[data-says=genba]");
    await shot(page, size, "p2-settings-this-genba", true);
    await at("/settings/repositories");
    await page.waitForSelector("[data-repositories]");
    await page.waitForSelector("[data-list=issues] .rows li");
    await shot(page, size, "p2-settings-repositories");
    await at("/sources");
    await page.waitForSelector("[data-repositories]");
    await shot(page, size, "p2-old-address-sources");
    await at("/settings/limits");
    await page.waitForSelector("[data-says=limits]");
    await shot(page, size, "p2-settings-limits");
    await at("/settings/lines");
    await page.waitForSelector("[data-says=lines]");
    await shot(page, size, "p2-settings-files-of-the-lines");
    await at("/settings/usage");
    await page.waitForSelector("[data-usage]");
    await shot(page, size, "p2-settings-usage-events");

    await at("/needs-you");
    await page.waitForSelector("[data-need]");
    await shot(page, size, "p2-needs-you");
    const waits = (await json(page, "/api/needs-you")).items.find((one) => one.kind === "item");
    await at(`/items/${waits.id}`);
    await page.waitForSelector("[data-now=needs_person]");
    await page.waitForSelector(".card.route svg");
    await shot(page, size, "p2-issue-where-it-sits");

    await page.click("footer .keys");
    await page.waitForSelector("[data-dialog=palette] #palette-list li");
    await shot(page, size, "p2-palette-open");
    await page.fill("[data-dialog=palette] input", number);
    await page.waitForFunction((ref) => [...document.querySelectorAll("#palette-list li")].some((one) => one.textContent?.includes(ref)), some.item.ref);
    await shot(page, size, "p2-palette-a-number");
    await page.fill("[data-dialog=palette] input", open.name.split(" ")[0]);
    await page.waitForSelector("#palette-list li");
    await shot(page, size, "p2-palette-a-line");
    await page.fill("[data-dialog=palette] input", "qqqq");
    await page.waitForSelector("[data-dialog=palette] .none");
    await shot(page, size, "p2-palette-nothing-fits");
    await page.keyboard.press("Escape");
    await page.context().close();
  } finally {
    await stage.stop();
  }

  stage = await startDemo("many", PORT, { readAll: true });
  try {
    const { address } = stage;
    const page = await openPage(browser, size);
    const at = (path) => page.goto(address + path);
    await at("/work");
    await page.waitForSelector("[data-work-rows] li");
    await shot(page, size, "p2-work-many-rows", true);
    await page.getByRole("button", { name: "Next" }).click();
    await page.waitForFunction(() => document.querySelector(".workp .pager .mute")?.textContent?.startsWith("51 to"));
    await shot(page, size, "p2-work-many-rows-second-page");
    const lines = (await json(page, "/api/floor?limit=200")).items;
    await at(`/work?line=${lines[2].id}&ended=finished`);
    await page.waitForSelector("[data-work-rows] li, [data-empty]");
    await shot(page, size, "p2-work-one-line-finished");

    await at("/lines");
    await page.waitForSelector("[data-lines-rows] li");
    await shot(page, size, "p2-lines-many", true);
    await at("/lines?q=docs");
    await page.waitForSelector("[data-lines-rows] li, [data-empty=filtered]");
    await shot(page, size, "p2-lines-found");
    await at("/lines?q=zebra");
    await page.waitForSelector("[data-empty=filtered]");
    await shot(page, size, "p2-lines-nothing-fits");

    // An offer of a level, a merge to allow and a revert: each on the line's page and on the issue's page.
    const needs = (await json(page, "/api/needs-you?limit=200")).items;
    const offer = needs.find((one) => one.kind === "offer");
    if (offer) {
      await at(`/lines/${offer.line}`);
      await page.waitForSelector("[data-page=line] .lane svg.pic");
      await shot(page, size, "p2-line-is-offered-a-level");
      await at(`/lines/${offer.line}?tab=may`);
      await page.waitForSelector(".crumbs .seg a.on");
      await page.waitForTimeout(400);
      await shot(page, size, "p2-line-the-offer");
    }
    const merge = needs.find((one) => one.kind === "merge" && !String(one.id).startsWith("revert:"));
    if (merge) {
      await at(`/needs-you?at=${encodeURIComponent(merge.id)}`);
      await page.waitForSelector("[data-merge]");
      await page.waitForTimeout(600);
      await shot(page, size, "p2-needs-you-a-merge");
      await at(`/items/${merge.item.id}`);
      await page.waitForSelector("[data-now]");
      await page.waitForSelector(".mergec");
      await page.waitForTimeout(600);
      await shot(page, size, "p2-issue-with-a-merge-to-allow");
      await at(`/lines/${merge.line}`);
      await page.waitForSelector("[data-page=line] .lane svg.pic");
      await shot(page, size, "p2-line-a-merge-waits");
    }
    const revert = needs.find((one) => one.kind === "merge" && String(one.id).startsWith("revert:"));
    if (revert) {
      await at(`/needs-you?at=${encodeURIComponent(revert.id)}`);
      await page.waitForSelector("[data-merge]");
      await page.waitForTimeout(600);
      await shot(page, size, "p2-needs-you-a-revert");
      await at(`/items/${revert.item.id}`);
      await page.waitForSelector("[data-now]");
      await page.waitForSelector(".mergec");
      await page.waitForTimeout(600);
      await shot(page, size, "p2-issue-with-a-revert-open");
    }
    const working = lines.find((line) => line.state === "flowing" && !line.offer && !line.merges);
    if (working) {
      await at(`/lines/${working.id}`);
      await page.waitForSelector("[data-line-now=flowing] ~ .floor svg.pic");
      await shot(page, size, "p2-line-working-nothing-needed");
    }
    const stopped = lines.find((line) => line.state === "stopped" && line.paused?.by !== "person");
    if (stopped) {
      await at(`/lines/${stopped.id}`);
      await page.waitForSelector("[data-page=line] .lane svg.pic");
      await shot(page, size, "p2-line-stopped-itself");
      const need = needs.find((one) => one.kind === "line" && one.line === stopped.id);
      if (need) {
        await at(`/needs-you?at=${encodeURIComponent(need.id)}`);
        await page.waitForSelector(".nqd [data-do=resume]");
        await shot(page, size, "p2-needs-you-a-line-stopped-itself");
      }
    }
    await at("/settings/limits");
    await page.waitForSelector("[data-says=limits]");
    await shot(page, size, "p2-settings-limits-many-lines");
    await at("/numbers");
    await page.waitForSelector("[data-chart=out] svg");
    await shot(page, size, "p2-numbers-many-lines");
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
    // Nobody is signed in on this browser: the one way in.
    const nobody = await openPage(browser, size);
    await nobody.goto(address + "/lines");
    await nobody.waitForSelector("[data-page=team-sign-in]");
    await shot(nobody, size, "p2-team-sign-in", true);
    await nobody.context().close();

    // An admin: the team and the server, and a line she may change.
    const ana = await openPage(browser, size);
    await signInAs(ana, address, "Ana Lima", "/settings");
    await ana.waitForSelector("[data-page=team] [data-team]");
    await shot(ana, size, "p2-team-and-server-admin", true);
    await ana.context().close();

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

    // The same viewer on the pages of the top bar: each shows everything, and says who can act where they cannot.
    const lines = (await json(sam, "/api/floor?limit=200")).items;
    const first = lines.find((line) => line.state === "needs_person") ?? lines[0];
    await sam.goto(`${address}/lines/${first.id}`);
    await sam.waitForSelector("[data-page=line] .lane svg.pic");
    await shot(sam, size, "p2-viewer-line", true);
    await sam.goto(`${address}/lines/${first.id}?tab=rules`);
    await sam.waitForSelector(".editor textarea");
    await shot(sam, size, "p2-viewer-line-its-file");
    await sam.goto(`${address}/lines/${first.id}?tab=may`);
    await sam.waitForSelector(".crumbs .seg a.on");
    await sam.waitForTimeout(400);
    await shot(sam, size, "p2-viewer-line-what-it-may-do");
    await sam.goto(address + "/lines");
    await sam.waitForSelector("[data-lines-rows] li");
    await shot(sam, size, "p2-viewer-lines");
    await sam.goto(address + "/work");
    await sam.waitForSelector("[data-work-rows] li");
    await shot(sam, size, "p2-viewer-work");
    await sam.goto(address + "/needs-you");
    await sam.waitForSelector("main h1");
    await sam.waitForTimeout(400);
    await shot(sam, size, "p2-viewer-needs-you");
    await sam.goto(address + "/settings");
    await sam.waitForSelector("[data-page=team] [data-team]");
    await shot(sam, size, "p2-viewer-team-and-server");
    await sam.goto(address + "/settings/limits");
    await sam.waitForSelector("[data-says=limits]");
    await shot(sam, size, "p2-viewer-settings-limits");
    await sam.goto(address + "/start");
    await sam.waitForSelector("main");
    await sam.waitForTimeout(500);
    await shot(sam, size, "p2-viewer-setup-of-a-line");
    await sam.context().close();
  } finally {
    await stage.stop();
  }
}

/** The walk of someone who clicks the wrong thing: what each page says then, and the way back it offers. */
async function wrong(browser, size) {
  const stage = await startDemo("floor", PORT, { readAll: true });
  try {
    const { address } = stage;
    const page = await openPage(browser, size);
    const at = (path) => page.goto(address + path);
    const LINE = "issues-to-prs";

    // Addresses of things that are not there.
    for (const [path, name] of [
      ["/lines/nope", "a-line"],
      ["/items/nope", "an-issue"],
      [`/lines/${LINE}/steps/nope`, "a-step"],
      ["/nope", "a-page"],
    ]) {
      await at(path);
      await page.waitForSelector(path === "/nope" ? "main .btn" : "[data-problem=not_found]");
      await shot(page, size, `p2-not-there-${name}`, name === "a-line");
    }

    // An answer in Needs you, with the list slow to come: the panel says what became of the issue.
    await at("/needs-you");
    await page.locator("a.nq[data-kind=item]").first().click();
    await page.waitForSelector(".nqd [data-answer]");
    let release = () => {};
    const held = new Promise((done) => (release = done));
    await page.route("**/api/needs-you*", async (route) => {
      await held;
      await route.continue().catch(() => {});
    });
    await page.keyboard.press("r");
    await page.waitForSelector(".nqd[data-answered]");
    await shot(page, size, "p2-needs-you-just-answered");
    release();
    await page.unroute("**/api/needs-you*", { behavior: "ignoreErrors" });

    // An issue that is being worked on is cancelled: it asks first, then says so.
    const going = (await json(page, "/api/work?ended=going")).items.find((row) => row.words.startsWith("Being worked on"));
    await at(`/items/${going.item.id}`);
    await page.getByRole("button", { name: "Cancel this issue" }).click();
    await page.waitForSelector("[data-dialog]");
    await shot(page, size, "p2-issue-cancel-asks-first");
    await page.getByRole("button", { name: "Cancel it" }).click();
    await page.waitForSelector("[data-now=cancelled]");
    await page.waitForSelector(".card.route svg");
    await shot(page, size, "p2-issue-cancelled");

    // The setup of a line that has no room.
    await at(`/start?line=${LINE}`);
    await page.waitForSelector("[data-issue], [data-full]");
    if ((await page.locator("[data-full]").count()) === 0) {
      const room = Number(/\d+/.exec(await page.locator(".sucount").innerText())[0]);
      const free = await page.locator("[data-issue]:not(:disabled)").evaluateAll((all) => all.map((one) => one.getAttribute("data-issue")));
      for (const number of free.slice(0, room)) await page.check(`[data-issue="${number}"]`);
      await page.click("[data-do=give]");
      await page.waitForURL((url) => url.pathname !== "/start");
      await at(`/start?line=${LINE}`);
    }
    await page.waitForSelector("[data-full]");
    await shot(page, size, "p2-setup-5-no-room");

    // The line turned off by mistake, the plan of turning it on again, and the list of lines.
    await at(`/lines/${LINE}`);
    await page.click("[data-page=line] [data-do=turn-off]");
    await page.waitForSelector("[data-page=line] [data-line-now=off]");
    await page.waitForSelector("[data-page=line] .lane svg.pic");
    await shot(page, size, "p2-line-turned-off", true);
    await page.locator("[data-page=line] .btn.primary:visible").click();
    await page.waitForSelector("[data-dialog=plan] .plan-steps li");
    await shot(page, size, "p2-line-plan-of-turning-on-again");
    await page.keyboard.press("Escape");
    await page.waitForSelector("[data-dialog=plan]", { state: "detached" });
    await at("/lines");
    await page.waitForSelector(`[data-lines-rows] li[data-line=${LINE}]`);
    await shot(page, size, "p2-lines-one-turned-off");

    // Stop all lines: it asks first, says what it paused, and each line then says how to resume it.
    await page.getByRole("button", { name: "Stop all lines" }).click();
    await page.waitForSelector("[data-dialog=stop-all]");
    await shot(page, size, "p2-stop-all-asks-first");
    await page.click("[data-dialog=stop-all] [data-first]");
    await page.waitForSelector("[data-dialog=stop-all-done] .results li");
    await shot(page, size, "p2-stop-all-says-what-it-paused");
    await page.click("[data-dialog=stop-all-done] [data-first]");
    await at("/lines/bugs-reproduced-first");
    await page.waitForSelector("[data-page=line] [data-line-now]");
    await page.waitForSelector("[data-page=line] .lane svg.pic");
    await shot(page, size, "p2-line-paused-by-stop-all");
    await at("/");
    await page.waitForSelector("[data-page=home] .lane svg.pic");
    await shot(page, size, "p2-home-lines-paused-and-off");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

const browser = await openBrowser();
try {
  // GENBA_ONLY takes one part of the pictures: walk, scenes, others or wrong. Left out: all four.
  const only = process.env.GENBA_ONLY ?? null;
  for (const size of SIZES) {
    if (!only || only === "walk") await walk(browser, size);
    if (!only || only === "scenes") await scenes(browser, size);
    if (!only || only === "others") await others(browser, size);
    if (!only || only === "wrong") await wrong(browser, size);
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "walk-notes.json"), JSON.stringify(notes, null, 2));
  const sideways = notes.filter((note) => note.sideways !== 0);
  if (sideways.length > 0) throw new Error(`These scroll sideways: ${sideways.map((note) => `${note.name} at ${note.size} by ${note.sideways}px`).join(", ")}`);
} finally {
  await browser.close();
  removeHome();
}
