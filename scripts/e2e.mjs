/* global document */
// Walks Genba in a real browser, the way a person would the first day.
// Run it with `npm run e2e` (it builds first). It is not part of `npm test`.
//
// Everything runs against the demo: a made-up Sensei inside this process, an
// empty temporary home folder, no real key and no real endpoint. The last
// part walks the demo of a server, where people sign in with that made-up
// Sensei.
//
//   node scripts/e2e.mjs            the whole walk
//   node scripts/e2e.mjs --slow     the same, with motion left on
import { strict as assert } from "node:assert";
import { openBrowser, openPage, removeHome, signInAs, startDemo } from "./stage.mjs";

const SIZE = { width: 1280, height: 800 };
/** The smallest window Genba is drawn for. */
const SMALL = { width: 1024, height: 640 };
/** What Genba says when Sensei cannot make a person's key new for now. */
const WAIT = "Sensei is asked too often, so Genba cannot renew your sign-in yet. Try again in a minute.";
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
async function countShown(page, address, read = (path) => api(address, path)) {
  let said = -1;
  let shown = -2;
  for (let round = 0; round < 40 && said !== shown; round++) {
    if (round > 0) await page.waitForTimeout(250);
    said = (await read("/api/session")).needs_you;
    shown = Number((await page.locator("i[data-needs]").getAttribute("data-needs")) ?? 0);
  }
  assert.equal(shown, said, "the count beside Needs you");
  return shown;
}

/** The page's one main button: there is never more than one. */
async function oneMainButton(page, where) {
  const main = await page.locator("main .btn.primary:visible").count();
  assert.equal(main <= 1, true, `${where} has ${main} main buttons`);
  // The strip reminds of the next step. It is never a second main button.
  assert.equal(await page.locator(".nextstrip .btn.primary").count(), 0, `${where}: the strip holds a main button`);
}

/**
 * The first use, start to end: no sign-in, Home with no line, the setup one
 * step at a time, a try, the line turned on, its first issue given, the
 * answer, and the first pull request. At each place the page says what the
 * state is and what to do next.
 */
async function firstRun(browser) {
  // Nothing arrives by itself here: only what the walk starts runs.
  const stage = await startDemo("first", 4821, { feed: false });
  const { address } = stage;
  try {
    const page = await open(browser);
    const headline = (scope = "") => page.locator(`${scope} [data-headline]`.trim()).first().innerText();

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
      await page.waitForSelector("[data-page=home]");
      assert.equal((await page.content()).includes(KEY), false, "the key is nowhere on the page");
      const session = await api(address, "/api/session");
      assert.equal(JSON.stringify(session).includes(KEY), false, "the key is not in what the page is told");
      assert.equal(session.sign_in.state, "demo", "signed in to the demo's Sensei");
    });

    await step("Home with no line: it says so, what a line is, and has one button that sets one up", async () => {
      await page.waitForSelector("[data-path=no_line]");
      assert.equal(await headline(".pathc"), "There is no line yet.");
      assert.equal(await page.locator(".pathc [data-do=next]").innerText(), "Set up a line");
      assert.match(await page.locator(".pathc .does").innerText(), /^You choose a repository and what Sensei does with an issue\. Nothing runs until you say so\.$/);
      assert.deepEqual(await page.locator(".psteps li").evaluateAll((all) => all.map((one) => one.getAttribute("data-state"))), ["now", "ahead", "ahead", "ahead", "ahead", "ahead"]);
      // The three questions of Home are there from the first moment, each saying why it is empty.
      assert.deepEqual(await page.locator("h2.hq").allInnerTexts(), ["Needs you", "Working now", "What it did"]);
      assert.equal(await page.locator("[data-idle=working]").innerText(), "Nothing is being worked on. There is no line yet.");
      assert.equal(await page.locator("[data-idle=did]").innerText(), "Nothing has ended yet. Pull requests, stopped issues and tries are listed here.");
      assert.equal(await page.locator(".nextstrip").count(), 0, "Home says the next step itself, so it has no strip");
      await oneMainButton(page, "Home with no line");
      await fits(page, "Home with no line");
      // Work and Lines say there is no line and have the button themselves, so the strip stays away. Settings has no such button, so it has the strip.
      const tab = (name) => page.locator("header nav.tabs").getByRole("link", { name: new RegExp(`^${name}`) });
      for (const [name, mark] of [["Work", "[data-page=work]"], ["Lines", "[data-page=lines]"]]) {
        await tab(name).click();
        await page.waitForSelector(`${mark} .btn.primary[data-do=next]`);
        await page.waitForTimeout(300);
        assert.equal(await page.locator(".nextstrip").count(), 0, `${name} with no line says the next step itself, so it has no strip`);
        await oneMainButton(page, `${name} with no line`);
        await fits(page, `${name} with no line`);
      }
      await tab("Settings").click();
      await page.waitForSelector(".nextstrip [data-do=next]");
      await oneMainButton(page, "Settings with no line");
      await tab("Home").click();
      await page.waitForSelector("[data-path=no_line]");
    });

    await step("setup, step 1 and 2: one step in focus, the repository, what the line does, and whether its label exists", async () => {
      await page.click(".pathc [data-do=next]");
      await page.waitForSelector("[data-setup=new] button.src[data-source]");
      assert.equal(await page.locator("button.src[data-source]:not([disabled])").count() >= 1, true, "a repository can be picked");
      assert.equal(await page.locator(".src.later").count(), 2, "Linear and Jira are shown as later");
      assert.deepEqual(await page.locator(".sustep").evaluateAll((all) => all.map((one) => one.getAttribute("data-state"))), ["now", "ahead", "ahead", "ahead", "ahead"]);
      assert.equal(await page.locator(".issues").count(), 0, "no issue is asked for before there is a line");
      await oneMainButton(page, "Setup, step 1");
      await page.click("[data-do=next]");
      await page.waitForSelector("[data-shape]");
      assert.deepEqual(await page.locator(".sustep").evaluateAll((all) => all.map((one) => one.getAttribute("data-state"))), ["done", "now", "ahead", "ahead", "ahead"]);
      // The made-up repository has no label `genba`, and the page says so before the line is saved.
      await page.click("[data-shape=fix-it]");
      await page.waitForSelector("[data-label=missing]");
      assert.match(await page.locator("[data-label]").innerText(), /^acme\/app has no label genba yet\. Make it on GitHub, or pick a label it has\. Genba cannot make one\./);
      assert.equal(await page.locator("[data-label] a").getAttribute("href"), "https://github.com/acme/app/labels");
      // It has the label `bug`, and the page says that too.
      await page.click("[data-shape=reproduce-first]");
      await page.waitForSelector("[data-label=there]");
      assert.equal(await page.locator("[data-label]").innerText(), "acme/app has the label bug.");
      assert.equal((await api(address, "/api/floor")).items.length, 0, "nothing is saved before the button is pressed");
      await oneMainButton(page, "Setup, step 2");
      await fits(page, "Setup, step 2");
      // Leaving before the line is saved loses nothing: this browser kept the choices, and the page says they are not saved yet.
      await page.locator("header nav.tabs").getByRole("link", { name: "Home", exact: true }).click();
      await page.waitForSelector("[data-path=no_line]");
      assert.equal((await api(address, "/api/floor")).items.length, 0, "leaving saved nothing");
      await page.click(".pathc [data-do=next]");
      await page.waitForSelector("[data-setup=new] [data-kept]");
      assert.match(await page.locator("[data-kept]").innerText(), /^These choices are not saved yet\. This browser kept them from last time\. They are saved when you press Save the line in step 2\./);
      assert.deepEqual(await page.locator(".sustep").evaluateAll((all) => all.map((one) => one.getAttribute("data-state"))), ["done", "now", "ahead", "ahead", "ahead"]);
      await page.waitForSelector("[data-label=there]");
      assert.equal(await page.locator("[data-shape=reproduce-first]").getAttribute("aria-pressed"), "true", "the shape picked before is still picked");
      await oneMainButton(page, "Setup, come back to");
    });

    let line = "";
    await step("setup, step 3: the line is saved off, real issues are ticked, and the cost is said before anything runs", async () => {
      await page.click("[data-do=save-line]");
      await page.waitForSelector("[data-setup=made] .issues li");
      line = await page.locator("[data-page=setup]").getAttribute("data-line");
      const floor = await api(address, "/api/floor");
      assert.deepEqual(floor.items.map((one) => [one.id, one.state]), [[line, "not_pushed"]], "the line is saved, and not on Sensei");
      assert.equal(await page.locator("[data-do=try]").isDisabled(), true, "nothing can be tried before an issue is picked");
      for (const number of [471, 472, 473]) await page.check(`[data-issue="${number}"]`);
      await page.waitForFunction(() => document.querySelector("[data-cost]")?.textContent?.includes("$"));
      assert.equal(await page.locator("[data-do=try]").innerText(), "Try it on 3 issues");
      await oneMainButton(page, "Setup, step 3");
      await fits(page, "Setup, step 3");
    });

    await step("leaving and coming back: Home and every page say the next step, and the setup opens where it was left", async () => {
      await page.goto(address + "/");
      await page.waitForSelector("[data-path=made]");
      assert.match(await headline(".pathc"), / is saved\. It is off\.$/);
      assert.equal(await page.locator(".pathc [data-do=next]").innerText(), "Try it on a few issues");
      await oneMainButton(page, "Home with a saved line");
      // The top bar holds six words, and each leads where it says.
      assert.deepEqual(await page.locator("header nav.tabs a").allInnerTexts(), ["Home", "Needs you", "Work", "Lines", "Numbers", "Settings"]);
      // Numbers is empty, says why, and offers the line's own next step itself: so the strip stays away.
      await page.getByRole("link", { name: "Numbers", exact: true }).click();
      await page.waitForSelector("[data-empty=numbers]");
      assert.match(await headline("[data-empty=numbers]"), /^There are no numbers yet, because .+ has not been turned on\.$/);
      assert.equal(await page.locator("[data-empty=numbers] [data-do=next]").innerText(), "Try it on a few issues");
      assert.equal(await page.locator(".nextstrip").count(), 0, "Numbers says the next step itself");
      await oneMainButton(page, "Numbers with no line on");
      // Work says why it is empty too, and there the strip reminds of the next step.
      await page.getByRole("link", { name: "Work", exact: true }).click();
      await page.waitForSelector("[data-empty=nothing-ran]");
      await page.waitForSelector("[data-next=made]");
      assert.match(await page.locator(".nextstrip").innerText(), /^Next: try .+ on a few issues\./);
      await oneMainButton(page, "Work with nothing run");
      // The line's own page says how it stands and has the one button, so it has no strip.
      await page.getByRole("link", { name: "Lines", exact: true }).click();
      await page.waitForSelector(`[data-page=lines] li[data-line="${line}"][data-state=not_pushed]`);
      await page.click(`[data-page=lines] li[data-line="${line}"] a.lname`);
      await page.waitForSelector(`[data-page=line][data-line="${line}"] [data-line-now=not_pushed]`);
      assert.equal(await page.locator(".nextstrip").count(), 0, "the line's own page has no strip");
      assert.equal(await page.locator("[data-line-now] [data-do=next]").innerText(), "Try it on a few issues");
      assert.deepEqual(await page.locator(".crumbs > a").allInnerTexts(), ["Home"]);
      assert.equal(await page.locator(".crumbs .here").innerText(), (await api(address, "/api/floor")).items[0].name, "the trail ends at the line's own name");
      await oneMainButton(page, "The page of a line that is not on");
      await fits(page, "The page of a line that is not on");
      // A person can hide the strip. It stays hidden on the next page too.
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      await page.waitForSelector("[data-next=made]");
      await page.locator(".nextstrip").getByRole("button", { name: "Hide" }).click();
      await page.waitForSelector(".nextstrip", { state: "detached" });
      await page.getByRole("link", { name: "Work", exact: true }).click();
      await page.waitForSelector("[data-page=work]");
      assert.equal(await page.locator(".nextstrip").count(), 0, "a hidden strip stays hidden");
      // Home says that it is hidden, and is where it is shown again.
      await page.getByRole("link", { name: "Home", exact: true }).click();
      await page.waitForSelector("[data-path=made] [data-strip-hidden]");
      assert.equal((await page.locator("[data-strip-hidden]").innerText()).replace(/\s+/g, " "), "The reminder of this step on other pages is hidden. Show it again");
      await page.click("[data-strip-hidden] [data-do=show-strip]");
      await page.waitForSelector("[data-strip-hidden]", { state: "detached" });
      await oneMainButton(page, "Home after the strip is shown again");
      await page.getByRole("link", { name: "Work", exact: true }).click();
      await page.waitForSelector("[data-next=made]");
      // An address from before the top bar changed still lands on the right page.
      await page.goto(address + "/sources");
      await page.waitForSelector("[data-repositories]");
      assert.equal(await page.locator("header nav.tabs a[aria-current=page]").innerText(), "Settings", "the old address of Sources opens the repositories, under Settings");
      // The address a person remembers leads to the line they were setting up, never to a blank form.
      await page.goto(address + "/start");
      await page.waitForSelector(`[data-setup=made][data-line="${line}"] .issues li`);
      assert.deepEqual(await page.locator(".sustep").evaluateAll((all) => all.map((one) => one.getAttribute("data-state"))), ["done", "done", "now", "ahead", "ahead"]);
      // A new line is its own action, and it is the blank form.
      await page.goto(address + "/");
      await page.click("[data-do=new-line]");
      await page.waitForSelector("[data-setup=new]");
    });

    let tryAddress = "";
    await step("a try: it is visibly alive, each issue says its step, and when it ends it says what it did and did not do", async () => {
      await page.goto(`${address}/start?line=${line}`);
      await page.waitForSelector("[data-setup=made] .issues li");
      for (const number of [471, 472, 473]) await page.check(`[data-issue="${number}"]`);
      await page.waitForFunction(() => !document.querySelector("[data-do=try]")?.hasAttribute("disabled"));
      await page.click("[data-do=try]");
      await page.waitForSelector("[data-try=running]");
      await page.waitForSelector(".tryp svg");
      assert.equal(await page.locator("[data-result]").count(), 3);
      assert.match(await headline(), /^Sensei is trying .+ on 3 issues\./);
      // A try sits under its line: Home, the line, then the try.
      assert.deepEqual(await page.locator(".crumbs > a").evaluateAll((all) => all.map((one) => one.getAttribute("href"))), ["/", `/lines/${line}`]);
      assert.match(await page.locator(".crumbs .here").innerText(), /^A try, /);
      // A clock that ticks, and the step's own words under an issue.
      const clock = page.locator("[data-alive] [data-clock]");
      const before = await clock.innerText();
      await page.waitForFunction((was) => document.querySelector("[data-alive] [data-clock]")?.textContent !== was, before);
      await page.waitForSelector("[data-result=working] [data-doing]", { timeout: 60_000 });
      assert.equal(await page.locator("[data-did-not]").count(), 0, "what it did not do is said once it is done");
      // The page is told by the stream alone: nothing here reloads it.
      await page.waitForSelector("[data-try=done]", { timeout: 120_000 });
      assert.equal(await page.locator("[data-result=would_open]").count(), 3, "each of the three worked");
      assert.equal(await headline(), "It worked on 3 of 3 issues.");
      assert.equal(await page.locator("[data-did-not]").innerText(), "Nothing changed on GitHub. No pull request was opened and the issues are as they were. A try is a rehearsal.");
      assert.equal(await page.locator(".verdict [data-do=turn-on]").innerText(), "Turn the line on");
      // Under each issue that worked: what the step that made the change proved.
      assert.match(await page.locator("[data-result=would_open] [data-proof]").first().innerText(), /tests pass/);
      const floor = await api(address, "/api/floor");
      assert.equal(floor.items.length, 1);
      assert.equal(floor.items[0].state, "not_pushed", "a try does not turn the line on");
      tryAddress = page.url();
      await oneMainButton(page, "The try page");
      await fits(page, "The try page");
    });

    await step("an issue of the try: it says it was a rehearsal, leads back to its try, and Home lists it with its try", async () => {
      await page.locator("a[data-result=would_open]").first().click();
      await page.waitForSelector("[data-now=out] [data-try-of]");
      assert.equal(await headline(), "This was a try, and it worked.");
      assert.match(await page.locator("[data-now] .pill").first().innerText(), /^A try: worked$/i);
      assert.equal(await page.locator("[data-now] [data-do=turn-on]").count(), 1, "the next step of the path is on the issue of a try");
      assert.equal(await page.locator(".nextstrip").count(), 0, "so the strip does not say it a second time");
      await oneMainButton(page, "The page of an issue of a try");
      await page.click("[data-do=back-to-try]");
      await page.waitForSelector("[data-try=done]");
      assert.equal(page.url(), tryAddress);
      await page.goto(address + "/");
      await page.waitForSelector("[data-path=tried]");
      assert.equal(await page.locator("[data-did-rows] [data-did]").count(), 3, "the three tried issues are under What it did");
      assert.match(await page.locator("[data-did-rows] [data-did]").first().innerText(), /A try: it worked\. Nothing was opened\./);
      // The step that is done leads to its result: the try is two presses from Home.
      await page.locator(".psteps li[data-step=try] a").click();
      await page.waitForSelector("[data-try=done]");
      assert.equal(page.url(), tryAddress);
    });

    await step("turn on: the plan says what will be made on Sensei, then the setup moves to its last step", async () => {
      // Opened by mistake: Escape closes the plan at once, also while Sensei is still asked, and nothing was made.
      await page.click(".verdict [data-do=turn-on]");
      await page.waitForSelector("[data-dialog=plan]");
      await page.keyboard.press("Escape");
      await page.waitForSelector("[data-dialog=plan]", { state: "detached" });
      assert.equal(await page.locator(".verdict [data-do=turn-on]").innerText(), "Turn the line on", "the step and its button are as they were");
      await page.click(".verdict [data-do=turn-on]");
      await page.waitForSelector("[data-dialog=plan] .plan-steps li");
      await page.locator("[data-dialog=plan] .dialog-foot .btn", { hasText: "Not now" }).click();
      await page.waitForSelector("[data-dialog=plan]", { state: "detached" });
      await page.click(".verdict [data-do=turn-on]");
      await page.waitForSelector("[data-dialog=plan] .plan-steps li");
      assert.equal((await api(address, "/api/floor")).items[0].state, "not_pushed", "reading the plan and closing it change nothing");
      await page.click("[data-dialog=plan] [data-first]");
      await page.waitForSelector("[data-setup=on] .issues li");
      const floor = await api(address, "/api/floor");
      assert.equal(floor.items[0].sync.state, "in_sync", "the line is on Sensei as written");
      assert.equal(["off", "not_pushed"].includes(floor.items[0].state), false, "the line is on");
      assert.deepEqual(await page.locator(".sustep").evaluateAll((all) => all.map((one) => one.getAttribute("data-state"))), ["done", "done", "done", "done", "now"]);
      // The other way to start it is said in full: the label, whether the repository has it, and where to go.
      const way = await page.locator("[data-way=label]").innerText();
      assert.match(way, /Put the label\s+bug\s+on an issue of acme\/app\. Sensei starts on it within seconds of GitHub telling it, and it shows on Home by itself\./);
      assert.match(way, /acme\/app has the label bug\./);
      assert.equal(await page.locator("[data-way=label] a", { hasText: "Open the issues" }).getAttribute("href"), "https://github.com/acme/app/issues");
      // The demo leaves the first issue to the person: nothing started by itself.
      assert.equal((await api(address, "/api/home")).working.items.length, 0);
      await fits(page, "Setup, step 5");
    });

    await step("the first issue: given from Genba, it is watched working, and the path says there is nothing to do", async () => {
      assert.equal(await page.locator("[data-do=give]").isDisabled(), true, "nothing starts before an issue is ticked");
      await page.check('[data-issue="474"]');
      assert.equal(await page.locator("[data-do=give]").innerText(), "Start on #474");
      await oneMainButton(page, "Setup, step 5");
      await page.click("[data-do=give]");
      await page.waitForSelector("[data-now=working]");
      assert.match(await headline(), /^Sensei is working on it, at .+\.$/);
      await page.waitForSelector("[data-now] [data-doing] [data-clock]");
      assert.match(await page.locator("[data-after]").innerText(), /^When the change is ready it waits for a person here, before any pull request is opened\.$/);
      assert.equal(await page.locator(".nextstrip").count(), 0, "the page the strip would lead to has no strip");
      await page.goto(address + "/");
      await page.waitForSelector("[data-path=working], [data-path=waiting]");
    });

    await step("it waits for you: Home, the count in the tab's title, the strip, and the decision first on the issue's page", async () => {
      await page.waitForSelector("[data-path=waiting]", { timeout: 120_000 });
      assert.equal(await headline(".pathc"), "#474 is waiting for you.");
      assert.equal(await page.locator(".pathc [data-do=next]").innerText(), "Look at #474");
      await page.waitForFunction(() => document.title.startsWith("(1) "));
      assert.equal(await countShown(page, address), 1);
      await oneMainButton(page, "Home while an issue waits");
      await fits(page, "Home while an issue waits");
      await page.getByRole("link", { name: "Numbers", exact: true }).click();
      await page.waitForSelector("[data-next=waiting]");
      await page.click("[data-next=waiting] [data-do=next]");
      await page.waitForSelector("[data-now=needs_person] [data-answer=approve]");
      assert.equal(await headline(), "It is waiting for you.");
      // Each answer says what it does, beside its button.
      assert.deepEqual(await page.locator("[data-now] [data-does]").allInnerTexts(), [
        "Sensei opens a pull request on GitHub with this change.",
        "Sensei works on it again with your words, then asks you again.",
        "The change is dropped and nothing is opened. The issue stays as it is.",
      ]);
      // The decision is the first thing on the page: above what was asked, what was checked and the change.
      const answer = await page.locator("[data-now] [data-answer=approve]").boundingBox();
      const asked = await page.locator(".three").boundingBox();
      assert.equal(answer !== null && asked !== null && answer.y < asked.y && answer.y < 400, true, "the answers are at the top");
      await oneMainButton(page, "The page of an issue that waits");
      await fits(page, "The page of an issue that waits");
    });

    await step("the pull request: its number, the link to GitHub, what is left, and the path complete with how to go on", async () => {
      await page.click("[data-now] [data-answer=approve]");
      await page.waitForSelector("[data-now=out] [data-do=open-pr]", { timeout: 120_000 });
      assert.match(await headline(), /^It opened pull request #\d+\.$/);
      assert.match(await page.locator("[data-do=open-pr]").getAttribute("href"), /^https:\/\/github\.com\/acme\/app\/pull\/\d+$/);
      assert.equal(await page.locator("[data-after]").innerText(), "What is left is yours: read it and merge it on GitHub. The issue closes then.");
      await page.waitForFunction(() => !document.title.startsWith("("));
      await page.goto(address + "/");
      await page.waitForSelector("[data-path=done]");
      assert.match(await headline(".pathc"), /opened its first pull request: #\d+\.$/);
      assert.deepEqual(await page.locator(".psteps li").evaluateAll((all) => all.map((one) => one.getAttribute("data-state"))), ["done", "done", "done", "done", "done", "done"]);
      assert.equal(await page.locator(".pathc .pafter li").count(), 2, "two sentences on how to use the line from now on");
      assert.match(await page.locator("[data-did-rows] [data-did]").first().innerText(), /Opened pull request #\d+/);
      // The path goes once the person closes it, and stays gone.
      await page.click("[data-do=close-path]");
      await page.waitForSelector(".pathc", { state: "detached" });
      await page.reload();
      await page.waitForSelector("[data-page=home] .lane");
      assert.equal(await page.locator(".pathc").count(), 0);
      assert.equal(await page.locator("[data-nothing]").innerText().then((text) => text.startsWith("Nothing needs you.")), true);
      await fits(page, "Home with the path complete");
    });

    await step("a step no issue is at: its list says where its issues went, and leads to all the issues of the line", async () => {
      // The one issue of this line went through every step, so a step it passed has nothing at it and nothing that ended at it.
      const steps = (await api(address, `/api/lines/${line}`)).stations.map((one) => one.id);
      let empty = null;
      for (const one of steps) {
        if (empty === null && (await api(address, `/api/lines/${line}/items?limit=20&station=${one}`)).items.length === 0) empty = one;
      }
      assert.notEqual(empty, null, "a step the issue passed has nothing at it");
      await page.goto(`${address}/lines/${line}/steps/${empty}?tab=history`);
      await page.waitForSelector("[data-empty=issues]");
      assert.equal(await page.locator("[data-empty=issues]").innerText(), "No issue is at this step now, and none ended here. An issue that passed it has moved on. All the issues of the line");
      await page.locator("[data-empty=issues] a").click();
      await page.waitForSelector(".list ul.rows li");
      await fits(page, "The issues of a line");
      await page.goto(address + "/");
      await page.waitForSelector(`.lane[data-line="${line}"]`);
    });

    await step("Home: the line is drawn in full, and its file opens in place", async () => {
      assert.equal(await page.locator(`.lane[data-line="${line}"] svg.pic`).count(), 1);
      await page.click(`.lane[data-line="${line}"] a[href$="/steps/fix"]`);
      await page.waitForSelector(".machine");
      // A step sits under its line: the trail leads up to it, and the line's page holds its file.
      assert.equal(await page.locator(".crumbs > a").count(), 2, "Home, then the line");
      assert.equal(await page.locator(".crumbs > a").first().innerText(), "Home");
      await page.locator(".crumbs > a").nth(1).click();
      await page.waitForSelector(`[data-page=line][data-line="${line}"]`);
      await page.getByLabel("What to show of this line").getByRole("link", { name: "Its file", exact: true }).click();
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
  const stage = await startDemo("floor", 4826);
  const { address } = stage;
  try {
    const page = await open(browser);

    await step("Home at work: what needs you, what works now with four lines drawn as lanes, and what it did, in that order", async () => {
      await page.goto(address + "/");
      await page.waitForSelector(".lane[data-line]");
      assert.equal(await page.locator(".lane[data-line]").count(), 4);
      assert.equal((await countShown(page, address)) >= 2, true);
      const home = await api(address, "/api/home");
      // The three questions, top to bottom. The first carries the count of what waits for you.
      const parts = await page.locator("h2.hq").evaluateAll((all) => all.map((one) => [one.firstChild?.textContent, one.getBoundingClientRect().top]));
      assert.deepEqual(parts.map((part) => part[0]), ["Needs you", "Working now", "What it did"]);
      assert.equal(parts[0][1] < parts[1][1] && parts[1][1] < parts[2][1], true);
      // What waits is named where the eye lands first, each row leading to its question.
      const waits = home.needs.for_you - (home.path?.item ? 1 : 0);
      assert.equal(waits > 0, true, "something waits in this scene");
      assert.equal(await page.locator("[data-home-needs]").innerText(), String(waits));
      // The first of them has the page's main button. The lanes below keep theirs plain.
      assert.equal(await page.locator("[data-needs-rows] li[data-need]").first().locator(".btn.primary").count(), home.path?.action ? 0 : 1);
      assert.equal(await page.locator(".lane .btn.primary").count(), 0);
      assert.equal(await page.locator(".pathc").count(), home.path ? 1 : 0, "the path is there only while a line is on its way to a first pull request");
      assert.equal(await page.locator("[data-did-rows] [data-did]").count(), home.did.items.length);
      assert.equal(home.did.items.length > 0, true, "a floor at work has something it did");
      await oneMainButton(page, "Home at work");
      await fits(page, "Home at work");
    });

    await step("a step opened: what is at it, its charts, where it sits, and the way to the line's own page with its switch", async () => {
      await page.click('.lane[data-line="issues-to-prs"] a[href$="/steps/review"]');
      await page.waitForSelector(".machine svg");
      await page.waitForSelector("aside.ctl");
      assert.deepEqual(await page.locator(".crumbs > a").allInnerTexts(), ["Home", "Issues to pull requests"]);
      assert.equal(await page.locator(".crumbs .here").innerText(), "Review");
      await fits(page, "The page of a step");
      // An address from before a station was called a step opens the same page.
      await page.goto(address + "/lines/issues-to-prs/stations/review");
      await page.waitForSelector(".machine svg");
      assert.equal(await page.locator(".crumbs .here").innerText(), "Review");
      // The issues of a step are the ones at it now and the ones that ended at it. One that passed it has moved on, and the page says so.
      await page.goto(address + "/lines/issues-to-prs/steps/build?tab=history");
      await page.waitForSelector(".list .list-tools");
      const atBuild = await api(address, "/api/lines/issues-to-prs/items?limit=20&station=build");
      if (atBuild.items.length === 0) {
        await page.waitForSelector("[data-empty=issues]");
        assert.equal(await page.locator("[data-empty=issues]").innerText(), "No issue is at this step now, and none ended here. An issue that passed it has moved on. All the issues of the line");
      } else {
        await page.waitForFunction((n) => document.querySelectorAll(".list ul.rows li").length === n, atBuild.items.length);
      }
      await page.goto(address + "/lines/issues-to-prs/steps/review");
      await page.waitForSelector(".machine svg");
      // The switch of the line is on the line's page, and the step says so.
      await page.locator("aside.ctl a", { hasText: "the line's page" }).click();
      await page.waitForSelector("[data-page=line][data-line=issues-to-prs] [data-card=on]");
      assert.equal(await page.getByRole("switch", { name: "The line takes new issues" }).getAttribute("aria-checked"), "true");
      assert.equal(await page.locator("[data-card=limits]").count(), 1, "its limits are on its page");
      assert.equal(await page.locator("[data-card=recent] li").count() > 0, true, "its newest issues are on its page");
      // The headline says how the line stands and the card says whether it is on. The picture does not say it a third time.
      assert.equal(await page.locator("[data-page=line] .lane svg.pic").count(), 1, "the line is drawn");
      assert.equal(await page.locator("[data-page=line] .lane .pill").count(), 0, "the picture on a line's page has no pill of its own");
      assert.equal(await page.locator("[data-page=line] [data-card=on] .pill").count(), 1, "the card says once whether it is on");
      await oneMainButton(page, "The page of a line");
      await fits(page, "The page of a line");
      await page.goBack();
      await page.waitForSelector(".machine svg");
    });

    await step("the story of one issue: its route, what was checked, the change", async () => {
      await page.locator('.machine a[href^="/items/"]').first().click();
      await page.waitForSelector(".card.route svg");
      await page.waitForSelector("[data-now]");
      await page.getByRole("link", { name: "The change", exact: true }).click();
      await page.waitForSelector("pre.patch");
      await fits(page, "The item page");
    });

    // ---- asking someone else about an item that waits
    const MINE = "a.nq[data-need]:not([data-for=other])";
    const needsNow = () => api(address, "/api/needs-you");
    const askedOf = (id) =>
      [...stage.demo.fake.world.events.entries()].flatMap(([run, events]) => (stage.demo.fake.world.runs.get(run)?.run.parent_run_id === id ? events.filter((event) => event.kind === "asked") : []));
    /** The dialog's buttons are inside the window, whatever the list holds. */
    const buttonsInView = async (where) => {
      const box = await page.locator("[data-dialog=ask] .dialog-foot").boundingBox();
      assert.equal(box !== null && box.y >= 0 && box.y + box.height <= SIZE.height, true, `${where}: the dialog's buttons are in view`);
    };

    await step("Home: a step that waits for someone else says who, in words", async () => {
      await page.goto(address + "/");
      const who = page.locator('.lane[data-line="issues-to-prs"] [data-waits-for]');
      await who.waitFor();
      assert.equal(await who.textContent(), "asks Dara Okafor");
      const needs = await needsNow();
      assert.equal(needs.for_others, 1, "one item of the demo was handed on before it opened");
      assert.equal(await countShown(page, address), needs.for_you, "the count is of what waits for you");
      await fits(page, "The floor with a station that waits for someone else");
    });

    await step("Needs you: what waits for someone else is last, under its own words, and can still be answered", async () => {
      await page.getByRole("link", { name: /^Needs you/ }).click();
      await page.waitForSelector("a.nq[data-for=other]");
      assert.equal(await page.locator("[data-others]").innerText(), "Waiting for someone else");
      const order = await page.locator("a.nq[data-need]").evaluateAll((all) => all.map((one) => one.getAttribute("data-for") ?? one.getAttribute("data-kind")));
      assert.equal(order.at(-1), "other", "the handed-on item is the last in the list");
      assert.equal(order.indexOf("other"), order.length - 1, "and it is the only one there");
      assert.match(await page.locator("main").innerText(), /wait for you\. 1 waits for someone else\./);
      const other = page.locator("a.nq[data-for=other]");
      assert.match(await other.innerText(), /Waits for Dara Okafor/);
      await other.click();
      await page.waitForSelector(".nqd [data-asked]");
      assert.match(await page.locator(".nqd [data-asked]").innerText(), /^Dara Okafor was asked, \d\d:\d\d\. You can still answer it\.$/);
      assert.equal(await page.locator(".nqd [data-answer]").count(), 3, "it can still be answered here");
      await fits(page, "Needs you with a handed-on item");
    });

    let handedOn = "";
    await step("Ask someone: who can be asked, a note with its count, and the issue then says who was asked", async () => {
      await page.locator("a.nq[data-for=you]").first().click();
      await page.waitForSelector(".nqd [data-do=ask]");
      handedOn = await page.locator(".nqd[data-need]").getAttribute("data-need");
      const before = await countShown(page, address);
      await page.click(".nqd [data-do=ask]");
      await page.waitForSelector("[data-dialog=ask] .people label");
      const names = await page.locator("[data-dialog=ask] .people .nm").allInnerTexts();
      assert.deepEqual(names, ["Ana Lima", "Dara Okafor", "Noor Haddad", "Sam Reed", "A person with no name"], "the people who can answer, by name, the one with no name last");
      assert.equal(await page.locator("[data-dialog=ask] input[type=search]").count(), 0, "no search box for a few people");
      assert.match(await page.locator("[data-dialog=ask] .people label", { hasText: "Ana Lima" }).innerText(), /it waits for you/);
      assert.equal(await page.locator("[data-dialog=ask] .people label", { hasText: "Ana Lima" }).locator("input").isDisabled(), true);
      const yes = page.locator("[data-dialog=ask] [data-do=ask-yes]");
      assert.equal(await yes.isDisabled(), true, "nobody is picked yet");
      await page.locator("[data-dialog=ask] .people label", { hasText: "Sam Reed" }).click();
      assert.equal(await yes.innerText(), "Ask Sam Reed");
      // A note that is too long is counted, and cannot be sent.
      await page.fill("[data-dialog=ask] textarea", "x".repeat(501));
      assert.equal(await page.locator("[data-note-count]").innerText(), "501 of 500");
      assert.equal(await yes.isDisabled(), true);
      await page.fill("[data-dialog=ask] textarea", "Is rounding each line right? 🙂");
      assert.equal(await page.locator("[data-note-count]").innerText(), "30 of 500");
      await buttonsInView("a few people");
      assert.equal((await page.locator("[data-dialog=ask]").innerText()).toLowerCase().includes("email"), false, "nothing promises an email");
      await yes.click();
      await page.waitForSelector("[data-dialog]", { state: "detached" });
      await page.waitForSelector(`a.nq[data-for=other][data-need="${handedOn}"]`);
      assert.equal(await countShown(page, address) <= before - 1, true, "it no longer counts as yours");
      assert.match(await page.locator(`.nqd[data-need="${handedOn}"] [data-asked]`).innerText(), /^Sam Reed was asked, \d\d:\d\d\. You can still answer it\.$/);
      const written = askedOf(handedOn);
      assert.equal(written.length, 1);
      assert.equal(written[0].data.note, "Is rounding each line right? 🙂");
      // The item's own page says it too.
      await page.goto(`${address}/items/${handedOn}`);
      await page.waitForSelector("[data-now] [data-asked]");
      assert.equal(await page.locator("[data-now] [data-headline]").innerText(), "It is waiting for Sam Reed.");
      assert.match(await page.locator("[data-now] [data-asked]").innerText(), /^Sam Reed was asked, /);
      assert.equal(await page.locator("[data-now] [data-answer]").count(), 3);
      await fits(page, "An item that was handed on");
    });

    await step("Ask someone again: the list shows who is asked now, and the question can be taken back", async () => {
      await page.click("[data-now] [data-do=ask]");
      await page.waitForSelector("[data-dialog=ask] .people label");
      assert.equal(await page.locator("[data-dialog=ask] [data-ask-now]").innerText(), "It waits for Sam Reed now.");
      const sam = page.locator("[data-dialog=ask] .people label", { hasText: "Sam Reed" });
      assert.match(await sam.innerText(), /asked now/);
      assert.equal(await sam.locator("input").isDisabled(), true);
      const me = page.locator("[data-dialog=ask] .people label", { hasText: "Ana Lima" });
      assert.match(await me.innerText(), /you$/);
      await me.click();
      await page.click("[data-dialog=ask] [data-do=ask-yes]");
      await page.waitForSelector("[data-dialog]", { state: "detached" });
      await page.waitForFunction(() => document.querySelector("[data-now] [data-asked]")?.textContent?.startsWith("You were asked"));
      assert.equal(await page.locator("[data-now] [data-headline]").innerText(), "It is waiting for you.");
      assert.equal(askedOf(handedOn).length, 2);
      const mine = (await needsNow()).items.find((need) => need.id === handedOn);
      assert.equal(mine.waits_for.you, true);
    });

    await step("Ask someone on an account with many people: a search box, and the list says when it is not whole", async () => {
      for (const last of ["Arden", "Bakshi", "Castell", "Dvorak"]) for (const first of ["Abel", "Bea", "Chidi", "Dana", "Elio", "Farah"]) stage.demo.fake.person({ name: `${first} ${last}` });
      await page.click("[data-now] [data-do=ask]");
      const search = page.locator("[data-dialog=ask] input[type=search]");
      await search.waitFor();
      assert.equal(await page.locator("[data-dialog=ask] .people label").count(), 29, "five of the demo who can answer, and the 24 added");
      await search.fill("dana ba");
      assert.deepEqual(await page.locator("[data-dialog=ask] .people .nm").allInnerTexts(), ["Dana Bakshi"]);
      await search.fill("nobody of this name");
      assert.match(await page.locator("[data-dialog=ask] .people").innerText(), /Nobody of that name can be asked\./);
      await buttonsInView("many people");
      await page.keyboard.press("Escape");
      await page.waitForSelector("[data-dialog]", { state: "detached" });
      for (let number = 0; number < 190; number++) stage.demo.fake.person({ name: `Person ${String(number).padStart(3, "0")}` });
      await page.click("[data-now] [data-do=ask]");
      await page.waitForSelector("[data-dialog=ask] [data-truncated]");
      assert.equal(await page.locator("[data-dialog=ask] [data-truncated]").innerText(), "This list is not whole. Sensei lists the first 200 people of the account.");
      assert.equal(await page.locator("[data-dialog=ask] .people label").count(), 199, "200 listed, and one of them cannot answer");
      await buttonsInView("200 people");
      await fits(page, "The dialog with 200 people");
      await page.keyboard.press("Escape");
      await page.waitForSelector("[data-dialog]", { state: "detached" });
    });

    await step("a Sensei that cannot hand a question on: one sentence says so, then the action is on no page and everything counts as before", async () => {
      stage.demo.fake.world.parts.people = false;
      await page.click("[data-now] [data-do=ask]");
      await page.locator(".toast", { hasText: "This Sensei cannot hand a question that waits to someone else yet." }).waitFor();
      await page.waitForSelector("[data-dialog]", { state: "detached" });
      await page.waitForSelector("[data-now] [data-do=ask]", { state: "detached" });
      assert.equal(await page.locator("[data-now] [data-answer]").count(), 3, "the answers stay");
      assert.equal((await api(address, "/api/abilities")).abilities.find((one) => one.id === "ask_someone").have, false);
      await page.goto(address + "/needs-you");
      await page.waitForSelector("a.nq[data-need]");
      assert.equal(await page.locator("[data-do=ask]").count(), 0);
      assert.equal(await page.locator("[data-others]").count(), 0, "nothing is set apart");
      const needs = await needsNow();
      assert.equal(needs.for_others, 0);
      assert.equal(await countShown(page, address), needs.total);
      await page.goto(address + "/");
      await page.waitForSelector(".lane[data-line]");
      assert.equal(await page.locator("[data-waits-for]").count(), 0);
      // The routes come back. The demo does not ask its made-up Sensei again what it can do, so the walk says it.
      stage.demo.fake.world.parts.people = true;
      stage.demo.engine.ctx.have.ask_someone = true;
      stage.demo.engine.ctx.hub.changed("abilities", "floor", "needs_you", "session");
      await page.goto(address + "/needs-you");
      await page.waitForSelector("a.nq[data-for=other]");
      assert.equal((await needsNow()).for_others, 1);
    });

    await step("the usage events of asking say nothing about who or what", async () => {
      const events = (await api(address, "/api/telemetry?limit=200")).items.filter((event) => event.kind === "item.asked");
      assert.equal(events.length, 2);
      assert.deepEqual(Object.keys(events[0].data).sort(), ["handed", "people", "waited_s", "with_note"]);
      const text = JSON.stringify(events);
      for (const never of ["Sam", "Reed", "Ana", "Lima", "rounding", "🙂"]) assert.equal(text.includes(never), false, `an event holds ${never}`);
      for (const person of stage.demo.fake.world.people) assert.equal(text.includes(person.id), false, "an event holds the id of a person");
    });

    await step("Needs you: in a small window, what Genba says back to an answer is in view under the buttons", async () => {
      await page.getByRole("link", { name: /^Needs you/ }).click();
      await page.locator("a.nq[data-kind=item]").first().click();
      await page.waitForSelector(".nqd [data-answer=approve]");
      // Sensei is asked too often, so the answer is not taken and Genba says why. Seen 2026-12-05 against a real
      // Sensei: the sentence was under the buttons and under the window's edge, and read only after a scroll.
      await page.route("**/api/items/*/answer", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "sensei_unreachable", sentence: WAIT } }) }));
      // The smallest window, and one too short for the card whatever it holds: there the page moves by itself.
      for (const size of [SMALL, { ...SMALL, height: 520 }]) {
        await page.setViewportSize(size);
        await page.evaluate(() => { document.documentElement.scrollTop = 0; });
        await Promise.all([page.waitForResponse("**/api/items/*/answer"), page.click(".nqd [data-answer=approve]")]);
        await page.waitForSelector(".nqa .problem");
        assert.equal(await page.locator(".nqa .problem span").innerText(), WAIT);
        const at = await page.evaluate(() => {
          const box = document.querySelector(".nqa .problem").getBoundingClientRect();
          return { top: box.top, bottom: box.bottom, window: document.documentElement.clientHeight };
        });
        // Under a pixel over is the rounding of where the page stopped.
        assert.equal(at.top >= 0 && at.bottom < at.window + 1, true, `the sentence is from ${at.top}px to ${at.bottom}px in a window ${at.window}px high`);
      }
      await page.unroute("**/api/items/*/answer");
      await page.setViewportSize(SIZE);
      await fits(page, "Needs you with a refusal");
    });

    await step("Needs you: J and K move, A answers, and the count goes down", async () => {
      await page.getByRole("link", { name: /^Needs you/ }).click();
      await page.waitForSelector("a.nq[data-need]");
      const before = await countShown(page, address);
      // The count is of what waits for you. What waits for someone else is in the list too, after it.
      await page.waitForFunction(([many, mine]) => document.querySelectorAll(mine).length === many, [before, MINE]);
      const first = await page.locator(".nqd[data-need]").getAttribute("data-need");
      await page.keyboard.press("j");
      await page.waitForFunction((was) => document.querySelector(".nqd[data-need]")?.getAttribute("data-need") !== was, first);
      await page.keyboard.press("k");
      await page.waitForFunction((was) => document.querySelector(".nqd[data-need]")?.getAttribute("data-need") === was, first);
      // What holds work up comes first. An offer and a merge to allow hold nothing up, so they come after.
      const kinds = await page.locator(MINE).evaluateAll((all) => all.map((one) => one.getAttribute("data-kind")));
      const after = kinds.slice(kinds.findIndex((kind) => kind === "offer" || kind === "merge"));
      assert.equal(kinds.includes("offer") && kinds.includes("merge"), true, "an offer and a merge wait for you");
      assert.deepEqual(after.filter((kind) => kind !== "offer" && kind !== "merge"), [], "offers and merges are the last of what waits for you");
      await page.locator("a.nq[data-kind=item]").first().click();
      await page.waitForSelector(".nqd [data-answer]");
      assert.equal(await page.locator(".nqd [data-answer]").count(), 3, "approve, say what to change, reject");
      const answered = await page.locator(".nqd[data-need]").getAttribute("data-need");
      // The list is read after the issue is, and here it is held back as a slow network would hold it.
      // Until it comes the panel does not ask about the same issue again: it says what became of it.
      let hold = true;
      await page.route("**/api/needs-you*", async (route) => {
        if (hold) await new Promise((done) => setTimeout(done, 1500));
        // One that was let go when the holding ended has gone on already.
        await route.continue().catch(() => {});
      });
      await page.keyboard.press("a");
      const panel = page.locator(`.nqd[data-need="${answered}"][data-answered]`);
      await panel.waitFor({ timeout: 1400 });
      assert.equal(await panel.locator("[data-answer]").count(), 0, "an issue that was answered has no answer to press");
      assert.equal(await panel.locator(".qq").innerText(), "Sensei is working on it, at Build.");
      assert.equal(await panel.locator(".why").innerText(), "It does not wait for an answer any more. It leaves this list in a moment.");
      hold = false;
      await page.unroute("**/api/needs-you*", { behavior: "ignoreErrors" });
      await page.waitForFunction(([was, mine]) => document.querySelectorAll(mine).length === was - 1, [before, MINE], { timeout: 30_000 });
      assert.equal(await countShown(page, address), before - 1);
      await fits(page, "Needs you");
    });

    const OFFERED = "bugs-reproduced-first";
    const STOPPED = "fix-failing-checks";
    const lineOf = (id) => api(address, `/api/lines/${id}`);

    await step("Needs you: an offer shows the steps and the line's own numbers, and changes nothing by being read", async () => {
      await page.locator("a.nq[data-kind=offer]").click();
      await page.waitForSelector(".nqd .ladder");
      assert.equal(await page.locator(".nqd .rung[data-at=now]").getAttribute("data-level"), "asks", "the step the line is on");
      assert.equal(await page.locator(".nqd .rung.offered").getAttribute("data-level"), "draft", "the step that is offered");
      assert.match(await page.locator(".nqd [data-numbers]").innerText(), /finished/);
      assert.match(await page.locator(".nqd").innerText(), /Nothing changes until you accept\./);
      assert.equal(await page.locator(".nqd [data-do=allow-merge]").count(), 0, "an offer of a step allows no merge");
      assert.equal((await lineOf(OFFERED)).level.now, "asks");
      await fits(page, "An offer in Needs you");
    });

    await step("the offer accepted: the same plan as a line change, then the line is one step up and the offer is gone", async () => {
      const before = await countShown(page, address);
      await page.click(".nqd [data-do=accept]");
      await page.waitForSelector("[data-dialog=level] .plan-steps li");
      assert.equal((await lineOf(OFFERED)).level.now, "asks", "reading the plan changes nothing");
      await page.click("[data-dialog=level] [data-do=plan-yes]");
      await page.waitForSelector("[data-dialog]", { state: "detached" });
      await page.waitForFunction(([was, mine]) => document.querySelectorAll(mine).length === was - 1, [before, MINE], { timeout: 30_000 });
      const line = await lineOf(OFFERED);
      assert.equal(line.level.now, "draft");
      assert.equal(line.offer, null);
      assert.equal(line.sync.state, "in_sync", "the line's file and Sensei say the same");
    });

    await step("what a line may do: the steps with the one it is on, what it was allowed, and a person lowers it", async () => {
      await page.goto(`${address}/lines/${OFFERED}?tab=may`);
      await page.waitForSelector(".may .ladder");
      assert.equal(await page.locator(".may .rung[data-at=now]").getAttribute("data-level"), "draft");
      assert.equal(await page.locator(".may .rung").count(), 5, "five steps, and the top one offers the merge");
      assert.equal(await page.locator(".may [data-by=offer]").count(), 1, "the accepted offer is written down");
      assert.equal(await page.locator(".may [data-do=accept]").count(), 0, "nothing is offered now");
      await page.click(".may [data-lower=asks]");
      await page.waitForSelector("[data-dialog=level] .plan-steps li");
      await page.click("[data-dialog=level] [data-do=plan-yes]");
      await page.waitForSelector("[data-dialog]", { state: "detached" });
      await page.waitForSelector(".may .rung[data-at=now][data-level=asks]");
      assert.equal((await lineOf(OFFERED)).level.now, "asks");
      assert.equal(await page.locator(".may [data-by=person]").count(), 1, "the lowering is written down");
      await fits(page, "What a line may do");
    });

    await step("a line that stopped itself: Home says why at the step, and one action starts it again", async () => {
      await page.goto(address + "/");
      const tell = page.locator(`.lane[data-line="${STOPPED}"] .tell[data-stopped]`);
      await tell.waitFor();
      assert.match(await tell.innerText(), /This line stopped itself: Fix failed the same way three times\./);
      assert.equal(await tell.getAttribute("data-stopped"), "fix", "it points at the station that stopped");
      const before = await lineOf(STOPPED);
      assert.equal(before.state, "stopped");
      assert.equal(before.stopped.items.length, 3);
      // Needs you says to look at the last issue, then resume. The first is its one main button, as on the line's own page.
      const stoppedNeed = (await api(address, "/api/needs-you?limit=100")).items.find((one) => one.kind === "line" && one.line === STOPPED);
      await page.goto(`${address}/needs-you?at=${encodeURIComponent(stoppedNeed.id)}`);
      await page.waitForSelector(".nqd [data-do=resume]");
      assert.match(await page.locator(".nqd .btn.primary").innerText(), /^Look at #\d+$/);
      assert.equal(await page.locator(".nqd [data-do=resume].primary").count(), 0);
      await oneMainButton(page, "Needs you, a line that stopped itself");
      await page.goto(`${address}/lines/${STOPPED}`);
      await page.waitForSelector("[data-line-now=stopped]");
      assert.match(await page.locator("[data-line-now] [data-do=next]").innerText(), /^Look at #\d+$/);
      await oneMainButton(page, "The page of a line that stopped itself");
      await page.goto(address + "/");
      await tell.waitFor();
      await tell.locator("[data-do=resume]").click();
      await page.waitForFunction((id) => !document.querySelector(`.lane[data-line="${id}"] .tell[data-stopped]`), STOPPED);
      const after = await lineOf(STOPPED);
      assert.equal(after.paused, null, "Sensei runs the line again");
      assert.equal(after.stopped, null);
      await page.goto(`${address}/lines/${STOPPED}?tab=may`);
      await page.waitForSelector(".mayside");
      assert.match(await page.locator(".mayside").innerText(), /Fix failed the same way three times\./, "when it stopped is kept");
    });

    await step("an issue's pull request: merged, closed without merging, and checks failing, each in one line", async () => {
      const withPull = stage.demo.engine.ctx.store.recent("issues-to-prs").filter((item) => item.pull);
      const some = [
        ["merged", "Merged", withPull.find((item) => item.pull.state === "merged")],
        ["closed", "Closed without merging", withPull.find((item) => item.pull.state === "closed")],
        ["checks_failing", "Checks failing", withPull.find((item) => item.pull.state === "open" && item.pull.checks === "failing")],
      ];
      for (const [fate, word, item] of some) {
        assert.notEqual(item, undefined, `the demo has an item whose pull request is ${fate}`);
        await page.goto(`${address}/items/${item.id}`);
        await page.waitForSelector(`.fate[data-fate=${fate}]`);
        assert.equal(await page.locator(".fate b").innerText(), word);
        assert.equal(await page.locator(".fate a").getAttribute("href"), item.pull.url);
      }
      await fits(page, "An item with its pull request");
    });

    await step("a merge: the card reads the commit from Sensei, a person allows it in Needs you, GitHub merges it, and reverting the change asks first", async () => {
      const { fake } = stage.demo;
      const waits = (await api(address, "/api/needs-you?limit=100")).items.filter((one) => one.kind === "merge" && one.id.startsWith("merge:") && one.merge.state === "none" && one.merge.pull.checks === "passed");
      assert.equal(waits.length >= 2, true, "merges wait to be allowed");
      const [need, moved] = waits;
      const item = () => api(address, `/api/items/${need.item.id}`);
      await page.goto(`${address}/needs-you?at=${encodeURIComponent(need.id)}`);
      // The button can be pressed once Sensei read the pull request: the card then says the commit and where it goes.
      await page.waitForSelector(`.nqd[data-need="${need.id}"] [data-do=allow-merge]:not([disabled])`);
      const head = fake.world.pulls.get(need.merge.pull.url).head;
      assert.equal(await page.locator(".nqd [data-commit]").innerText(), head.slice(0, 7), "the commit an allowance would be for");
      assert.equal(await page.locator(".nqd [data-base]").innerText(), "main", "the branch it goes into");
      const before = await countShown(page, address);
      assert.equal(await page.locator(".nqd [data-will] li").count(), 3, "what will happen, in three lines");
      assert.equal((await item()).merge.state, "none", "reading the card allows nothing");
      await page.click(".nqd [data-do=allow-merge]");
      // Allowed: nothing about it waits for a person, so it leaves Needs you.
      await page.waitForFunction(([was, mine]) => document.querySelectorAll(mine).length === was - 1, [before, MINE], { timeout: 30_000 });
      // Its checks pass, so GitHub merged it at once, and for the commit the card showed.
      assert.equal((await item()).merge.state, "merged");
      assert.equal(fake.world.pulls.get(need.merge.pull.url).allowance.sha, head, "Genba sent the commit it showed");
      await page.goto(`${address}/items/${need.item.id}`);
      await page.waitForSelector("[data-merge=merged]", { timeout: 90_000 });
      assert.match(await page.locator("[data-merge=merged]").innerText(), /Allowed by you/);
      await fits(page, "An item's merge");
      // Reverting asks first, and nothing is asked of Sensei until yes.
      assert.equal(await page.locator("[data-do=revert]").innerText(), "Revert this change");
      await page.click("[data-do=revert]");
      await page.waitForSelector("[data-dialog=revert]");
      assert.match(await page.locator("[data-dialog=revert]").innerText(), /Revert #\d+\?/);
      assert.equal(await page.locator("[data-dialog=revert] [data-do=revert-yes]").innerText(), "Revert this change");
      assert.equal((await item()).revert.state, "none", "asking reverts nothing");
      await page.click("[data-dialog=revert] [data-do=revert-yes]");
      await page.waitForSelector("[data-revert=proposed] [data-do=allow-merge]");
      const now = (await api(address, "/api/needs-you?limit=100")).items;
      assert.equal(now.some((one) => one.id === `revert:${need.item.id}`), true, "the pull request that reverts it waits in Needs you");
      assert.equal((await api(address, "/api/lines/dependency-updates")).level.now, "merge", "nothing is lowered until the change is gone");

      // A pull request that got a new commit after the card was read: nothing is allowed, the card says why and reads again.
      await page.goto(`${address}/needs-you?at=${encodeURIComponent(moved.id)}`);
      await page.waitForSelector(`.nqd[data-need="${moved.id}"] [data-do=allow-merge]:not([disabled])`);
      const shown = await page.locator(".nqd [data-commit]").innerText();
      fake.merging.push(moved.merge.pull.url);
      await page.click(".nqd [data-do=allow-merge]");
      await page.waitForSelector(".nqd .problem");
      assert.match(await page.locator(".nqd .problem").innerText(), /got a new commit since you looked at it, so nothing was allowed/);
      await page.waitForFunction((old) => document.querySelector(".nqd [data-commit]")?.textContent !== old && document.querySelector(".nqd [data-do=allow-merge]:not([disabled])") !== null, shown);
      assert.equal(await page.locator(".nqd [data-commit]").innerText(), fake.world.pulls.get(moved.merge.pull.url).head.slice(0, 7), "the card says the new commit");
      assert.equal(fake.world.pulls.get(moved.merge.pull.url).allowance, null, "nothing was allowed");
      await fits(page, "A merge whose pull request moved");
    });

    await step("Numbers: pull requests merged, closed without merging and still open, and the same for each line", async () => {
      await page.goto(address + "/numbers");
      await page.waitForSelector("[data-chart=fates] .fbar");
      const said = (await api(address, "/api/numbers?days=30")).pull_requests;
      const shown = async (fate) => Number(await page.locator(`[data-chart=fates] .fw [data-fate=${fate}] em`).innerText());
      assert.equal(await shown("merged"), said.merged);
      assert.equal(await shown("closed"), said.closed);
      assert.equal(await shown("open"), said.open);
      assert.equal(await page.locator("[data-chart=fates] .fl[data-line]").count(), 4, "one bar for each line");
      assert.equal(said.reverted, 0);
      assert.equal(await page.locator("[data-chart=fates] [data-reverted]").count(), 0, "no change was reverted yet, so the page does not count any");
      await fits(page, "Numbers");
    });

    await step("Settings: the two rules are shown with their numbers, and the offer's can be changed", async () => {
      // Each part of Settings says first what it is and whether anything needs doing.
      await page.goto(address + "/settings");
      await page.waitForSelector("[data-says=genba]");
      assert.equal(await page.locator("[data-says=genba]").innerText(), "This is a demo on this machine, with made-up data. It reaches no real Sensei and spends nothing. Nothing here needs doing.");
      await page.goto(address + "/settings/lines");
      await page.waitForSelector("[data-says=lines]");
      assert.match(await page.locator("[data-says=lines] [data-headline]").innerText(), /^(Every line is on Sensei as its file says\.|\d+ lines? (has a problem in its file|have a problem in their files|is not on Sensei as its file says|are not on Sensei as their files say)\.)$/);
      await page.goto(address + "/settings/limits");
      await page.waitForSelector("[data-rules]");
      assert.equal(await page.locator("[data-says=limits]").innerText(), "The two rules Genba goes by, and the limits of 4 lines. A limit says how many issues a line works on at once and how much it may spend. Nothing here needs doing. To change a limit, open the line.");
      assert.match(await page.locator("[data-rule=stop]").innerText(), /after 3 issues in a row fail the same way/);
      assert.equal((await api(address, "/api/settings")).rules.offer.after, 20);
      await page.getByRole("button", { name: "Five more issues in a row" }).click();
      await page.waitForSelector('[data-rule=offer] b[aria-label="25 issues in a row"]');
      assert.equal((await api(address, "/api/settings")).rules.offer.after, 25);
      await page.getByRole("button", { name: "Five fewer issues in a row" }).click();
      await page.waitForSelector('[data-rule=offer] b[aria-label="20 issues in a row"]');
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
      assert.equal(after, 4, "every line is paused");
      assert.equal(after > before, true);
      assert.equal(await page.locator("[data-dialog=stop-all-done] .results li").count() >= after - before, true, "each one it paused is named");
      // What goes on is said once, and so is the way back.
      const done = await page.locator("[data-dialog=stop-all-done]").innerText();
      assert.equal((done.match(/being worked on/g) ?? []).length <= 1, true, `it says once what finishes: ${done}`);
      assert.match(done, /Resume each line on its page when you are ready\./);
      await page.click("[data-dialog=stop-all-done] [data-first]");
      await page.waitForSelector("[data-dialog]", { state: "detached" });
      // The way back, for someone who pressed it by mistake: the line's page says it is paused, and its one main button resumes it.
      await page.goto(address + "/lines/bugs-reproduced-first");
      await page.waitForSelector("[data-page=line] [data-line-now]");
      assert.equal(await page.locator("[data-page=line] [data-headline]").first().innerText(), "Bugs, reproduced first is paused.");
      assert.deepEqual(await page.locator("[data-page=line] .btn.primary:visible").allInnerTexts().then((all) => all.map((one) => one.trim())), ["Resume the line"]);
      assert.equal(await page.locator("[data-page=line] [data-card=on] .pill").innerText(), "Paused");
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

    await step("Numbers: each chart has a sentence that says what it shows", async () => {
      const charts = await page.locator("[data-chart]").count();
      assert.equal(charts >= 4, true, "the charts are drawn");
      for (const said of await page.locator("[data-chart] [data-says]").allInnerTexts()) assert.match(said, /^[A-Z0-9].+\.$/, `a chart's sentence: ${said}`);
      assert.equal(await page.locator("[data-chart] [data-says]").count() >= charts - 1, true, "each chart says what it shows");
      await fits(page, "Numbers with charts");
    });

    await step("Work: everything that ran, newest first, filtered by how it ended and by line, found by number, and it says why nothing fits", async () => {
      await page.locator("header nav.tabs").getByRole("link", { name: "Work", exact: true }).click();
      await page.waitForSelector("[data-work-rows] li");
      const all = await api(address, "/api/work?limit=50");
      assert.equal(await page.locator("[data-work-rows] li").count(), all.items.length);
      assert.equal(all.items.length <= 50, true, "a page of Work holds at most fifty rows");
      const times = all.items.map((row) => Date.parse(row.at));
      assert.deepEqual(times, [...times].sort((a, b) => b - a), "newest first");
      // By how it ended: the address holds the filter, so it can be kept and sent.
      await page.getByLabel("Show work by how it ended").getByRole("button", { name: /^Stopped/ }).click();
      await page.waitForURL((url) => url.searchParams.get("ended") === "stopped");
      const stopped = await api(address, "/api/work?limit=50&ended=stopped");
      assert.equal(stopped.items.length > 0, true, "the demo has issues a line stopped");
      await page.waitForFunction((n) => document.querySelectorAll("[data-work-rows] li").length === n, stopped.items.length);
      assert.deepEqual(await page.locator("[data-work-rows] li").evaluateAll((rows) => [...new Set(rows.map((row) => row.getAttribute("data-work")))]), ["stopped"]);
      // By line.
      await page.goto(address + "/work");
      await page.waitForSelector("[data-work-rows] li");
      await page.getByLabel("Show the work of one line").selectOption("issues-to-prs");
      await page.waitForURL((url) => url.searchParams.get("line") === "issues-to-prs");
      const ofLine = await api(address, "/api/work?limit=50&line=issues-to-prs");
      await page.waitForFunction((n) => document.querySelectorAll("[data-work-rows] li").length === n, ofLine.items.length);
      assert.deepEqual(await page.locator("[data-work-rows] .wline").allInnerTexts().then((names) => [...new Set(names)]), ["Issues to pull requests"]);
      // By the number of an issue.
      const one = all.items[0].item;
      await page.goto(address + "/work");
      await page.waitForSelector("[data-work-rows] li");
      await page.getByLabel("Find work by the number of an issue or a word of its title").fill(one.ref);
      await page.waitForFunction((ref) => [...document.querySelectorAll("[data-work-rows] li .hmain b")].every((b) => b.textContent === ref) && document.querySelectorAll("[data-work-rows] li").length > 0, one.ref);
      // Nothing fits: one sentence says so, and one plain button shows everything again.
      await page.getByLabel("Find work by the number of an issue or a word of its title").fill("no such thing anywhere");
      await page.waitForSelector("[data-empty=filtered]");
      assert.match(await page.locator("[data-empty=filtered] .qq").innerText(), /^Nothing .+\.$/);
      await oneMainButton(page, "Work with nothing that fits");
      await fits(page, "Work with nothing that fits");
      await page.click("[data-do=show-all]");
      await page.waitForSelector("[data-work-rows] li");
      await fits(page, "Work");
    });

    await step("everywhere: the palette finds an issue by its number and a line by its name", async () => {
      const one = (await api(address, "/api/work?limit=1")).items[0].item;
      await page.keyboard.press("Control+k");
      await page.waitForSelector("[data-dialog=palette]");
      await page.keyboard.type(one.ref);
      await page.waitForSelector(`[data-dialog=palette] li[id="palette-issue-${one.id}"]`);
      assert.equal(await page.locator("[data-dialog=palette] li").first().getAttribute("id"), `palette-issue-${one.id}`, "the issue with that number is first");
      await page.keyboard.press("Enter");
      await page.waitForSelector("[data-now]");
      assert.equal(new URL(page.url()).pathname, `/items/${encodeURIComponent(one.id)}`);
      // The page of an issue says where it sits: Home, then its line.
      assert.equal(await page.locator(".crumbs > a").first().innerText(), "Home");
      assert.equal(await page.locator(".crumbs > a").count() >= 2, true, "Home, then the line");
      await page.keyboard.press("Control+k");
      await page.waitForSelector("[data-dialog=palette]");
      await page.keyboard.type("issues to pull");
      await page.waitForSelector('[data-dialog=palette] li[id="palette-line-issues-to-prs"]');
      await page.locator('[data-dialog=palette] li[id="palette-line-issues-to-prs"]').click();
      await page.waitForSelector("[data-page=line][data-line=issues-to-prs]");
    });

    await step("an address of something that is not there: the page says so, does not offer to try again, and leads to where such things are", async () => {
      const wrong = [
        ["/lines/nope", "Genba does not have a line of that name.", "See the lines", "/lines"],
        ["/items/nope", "Genba does not have an issue of that id.", "See the work", "/work"],
        ["/tries/nope", "Genba does not have a try of that id.", "See the tries", "/work"],
        ["/start?line=nope", "Genba does not have a line of that name.", "See the lines", "/lines"],
        ["/numbers?line=nope", "Genba does not have a line of that name.", "The numbers of all lines", "/numbers"],
        ["/lines/issues-to-prs/steps/nope", "Genba does not have a step of that name on this line.", "Open the line", "/lines/issues-to-prs"],
        ["/lines/issues-to-prs/steps/nope?tab=history", "Genba does not have a step of that name on this line.", "Open the line", "/lines/issues-to-prs"],
      ];
      for (const [path, says, back, lands] of wrong) {
        await page.goto(address + path);
        await page.waitForSelector("[data-problem=not_found]");
        assert.equal(await page.locator("[data-problem=not_found]").count(), 1, `${path} says it once`);
        assert.equal(await page.locator("[data-problem] .qq").innerText(), says);
        assert.equal(await page.locator("[data-problem] [data-do=retry]").count(), 0, `${path} does not offer to try again`);
        assert.deepEqual(await page.locator("[data-problem] .btn").allInnerTexts(), [back, "Go home"]);
        await page.locator("[data-problem] [data-do=back]").click();
        await page.waitForURL((url) => url.pathname === lands);
        await page.waitForSelector("main h1, main [data-headline]");
        assert.equal(await page.locator("[data-problem]").count(), 0, `${back} leads to a page that is there`);
      }
      // An address no page ever had says so, with the one way home.
      await page.goto(address + "/nope");
      await page.getByText("Genba has no page at this address.").waitFor();
      await oneMainButton(page, "A page that is not there");
    });

    await step("a line turned off by mistake: its page says it is off, not that it was never on, and its one main button turns it on again", async () => {
      await page.goto(address + "/lines/issues-to-prs");
      await page.waitForSelector("[data-page=line] [data-do=turn-off]");
      await page.click("[data-page=line] [data-do=turn-off]");
      await page.waitForSelector("[data-page=line] [data-line-now=off]");
      assert.equal(await page.locator("[data-page=line] [data-headline]").first().innerText(), "Issues to pull requests is off.");
      assert.equal(await page.locator("[data-page=line] [data-card=on] .pill").innerText(), "Off");
      assert.match(await page.locator("[data-page=line] [data-card=on]").innerText(), /It was turned off\./);
      assert.equal(await page.locator("[data-page=line] [data-starts]").innerText(), "It is off, so nothing starts it. Once it is on: it starts when an issue gets the label genba on GitHub.");
      assert.equal(await page.locator("[data-page=line] [data-card=recent] li").count() > 0, true, "what it did before is still listed");
      assert.deepEqual(await page.locator("[data-page=line] .btn.primary:visible").allInnerTexts().then((all) => all.map((one) => one.trim())), ["Turn the line on"]);
      await fits(page, "A line that is off");
      // The list of lines says the same word.
      await page.goto(address + "/lines");
      await page.waitForSelector("[data-lines-rows] li[data-line=issues-to-prs]");
      assert.equal(await page.locator("[data-lines-rows] li[data-line=issues-to-prs] .pill").innerText(), "Off");
      // And back on, through the plan.
      await page.goto(address + "/lines/issues-to-prs");
      await page.locator("[data-page=line] .btn.primary:visible").click();
      await page.waitForSelector("[data-dialog=plan] .plan-steps li");
      await page.click("[data-dialog=plan] [data-do=plan-yes]");
      await page.waitForSelector("[data-dialog=plan]", { state: "detached" });
      await page.waitForFunction(() => document.querySelector("[data-page=line] [data-card=on] .pill")?.textContent === "On");
      assert.equal(new URL(page.url()).pathname, "/lines/issues-to-prs", "a line that was on before is not sent to its setup when it is turned on again");
    });

    await step("the setup of a line with no room: it says so once, and shows no button that cannot be pressed", async () => {
      await page.goto(address + "/start?line=issues-to-prs");
      await page.waitForSelector("[data-issue], [data-full]");
      if ((await page.locator("[data-full]").count()) === 0) {
        // It has room: it is given as many issues as it takes, from this page.
        const room = Number(/\d+/.exec(await page.locator(".sucount").innerText())[0]);
        // An issue that is already being worked on cannot be ticked.
        const free = await page.locator("[data-issue]:not(:disabled)").evaluateAll((all) => all.map((one) => one.getAttribute("data-issue")));
        for (const number of free.slice(0, room)) await page.check(`[data-issue="${number}"]`);
        await page.click("[data-do=give]");
        await page.waitForURL((url) => url.pathname !== "/start");
        await page.goto(address + "/start?line=issues-to-prs");
      }
      await page.waitForSelector("[data-full]");
      assert.match(await page.locator("[data-full]").innerText(), /^Issues to pull requests already works on \d+ issues, which is as many as it takes at once\. Give it another when one ends\. See what it works on$/);
      assert.equal(await page.locator("[data-do=give]").count(), 0, "no button to start on an issue");
      assert.equal(await page.locator("main button:disabled").count(), 0, "nothing that cannot be pressed");
      assert.equal(await page.locator(".sucount").count(), 0, "no count of what to tick, with nothing to tick");
      await page.locator("[data-full] a").click();
      await page.waitForSelector("[data-page=line][data-line=issues-to-prs]");
    });
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** What a signed-in page is told by the API, asked from the page itself so that its cookie goes along. */
const asked = (page, path, init) =>
  page.evaluate(
    async ([to, how]) => {
      const answer = await fetch(to, how ?? undefined);
      return { status: answer.status, json: await answer.json().catch(() => null) };
    },
    [path, init ?? null],
  );

/** Genba on a server, for a team: signing in with Sensei, the three levels, the team's page, and signing out. */
async function onAServer(browser) {
  const stage = await startDemo("team", 4823);
  const { address } = stage;
  const { fake } = stage.demo;
  const idOf = (name) => fake.world.people.find((one) => one.name === name).id;
  const liveKeys = (name) => [...fake.world.keys.values()].filter((key) => key.person === idOf(name) && !key.off).length;
  try {
    const page = await open(browser);

    await step("a server: with nobody signed in, one page says how to, and nothing else is answered", async () => {
      await page.goto(address + "/needs-you");
      await page.waitForSelector("[data-page=team-sign-in]");
      assert.equal(await page.locator("input").count(), 0, "there is no password and no key to type");
      assert.equal(await page.locator("header.bar nav, header.bar button.stop, .lane").count(), 0, "no page of the floor is offered");
      const session = await asked(page, "/api/session");
      assert.equal(session.json.project, null, "the project is not named to someone who is not signed in");
      assert.equal(session.json.version, "");
      for (const path of ["/api/floor", "/api/team", "/api/needs-you", "/api/settings"]) {
        const answer = await asked(page, path);
        assert.equal(answer.status, 401, path);
        assert.equal(answer.json.error.code, "signed_out");
      }
      const health = await asked(page, "/healthz");
      assert.deepEqual(health, { status: 200, json: { ok: true } });
      await fits(page, "The sign-in page of a server");
    });

    await step("a server: someone of another account is turned away with the reason, and holds no session", async () => {
      await page.click("[data-do=sign-in]");
      await page.waitForSelector("[data-fake-sensei]");
      await page.locator("[data-fake-sensei] a[data-person]", { hasText: "Lee Park" }).click();
      await page.waitForSelector("[data-sign-in-problem]");
      assert.match(await page.locator("[data-sign-in-problem]").innerText(), /another account on Sensei/);
      assert.deepEqual((await page.context().cookies()).filter((cookie) => cookie.name === "genba"), [], "no session was given");
      assert.equal(liveKeys("Lee Park"), 0, "the key Sensei made was switched off again");
      // Words in the address are never shown.
      await page.goto(address + "/?sign_in=" + encodeURIComponent("Call 555 0100 to unlock your account"));
      await page.waitForSelector("[data-page=team-sign-in]");
      assert.equal(await page.locator("[data-sign-in-problem]").count(), 0);
      assert.equal((await page.content()).includes("555 0100"), false);
    });

    await step("a server: someone whose role cannot connect stays on Sensei's page, and their next visit is an ordinary one", async () => {
      await page.goto(address + "/");
      await page.click("[data-do=sign-in]");
      await page.waitForSelector("[data-fake-sensei]");
      assert.equal(new URL(page.url()).pathname, "/demo-sensei/oauth/consent", "Sensei asks on its own consent page");
      await page.locator("[data-fake-sensei] a[data-person]", { hasText: "Noor Haddad" }).click();
      await page.waitForSelector("[data-cannot-connect]");
      assert.equal(await page.locator("[data-cannot-connect]").innerText(), "Your role can read runs but not start them. Ask an admin to connect this.");
      assert.equal(new URL(page.url()).pathname.startsWith("/demo-sensei/"), true, "she is still on Sensei's page: Genba got no answer");
      assert.equal(liveKeys("Noor Haddad"), 0);
      assert.deepEqual((await page.context().cookies()).filter((cookie) => cookie.name === "genba"), []);
      await page.goto(address + "/");
      await page.waitForSelector("[data-page=team-sign-in]");
      assert.equal(await page.locator("[data-sign-in-problem], [data-sign-in-off]").count(), 0, "nothing is said: she did nothing wrong here");
      assert.equal(await page.locator("[data-do=sign-in]").count(), 1);
    });

    await step("a server: someone who cancels on Sensei's page is back with one sentence", async () => {
      await page.click("[data-do=sign-in]");
      await page.waitForSelector("[data-fake-sensei]");
      await page.click("[data-fake-sensei] a[data-do=cancel]");
      await page.waitForSelector("[data-sign-in-problem]");
      assert.equal(await page.locator("[data-sign-in-problem]").innerText(), "You cancelled on Sensei's page, so you are not signed in.");
      assert.equal(new URL(page.url()).search, "", "the code is taken out of the address");
    });

    await step("a server: a key for another project is refused, and the sentence names both projects and both ways out", async () => {
      const own = fake.world.defaultProject;
      fake.world.defaultProject = { id: "5f0e9a3c-2b1d-4c7e-9f6a-8d2b4e1c7a55", name: "Billing", slug: "billing" };
      try {
        await page.click("[data-do=sign-in]");
        await page.waitForSelector("[data-fake-sensei]");
        await page.locator("[data-fake-sensei] a[data-person]", { hasText: "Kofi Mensah" }).click();
        await page.waitForSelector("[data-sign-in-problem]");
        assert.equal(
          await page.locator("[data-sign-in-problem]").innerText(),
          `This Genba works for the project ${own.name}, and the key Sensei gives at sign-in is for Billing, the account's default project. Whoever runs this Genba gives it a key of the default project, or an admin makes ${own.name} the default project on Sensei. Then you sign in again.`,
        );
        assert.equal(liveKeys("Kofi Mensah"), 0, "the key of the other project was switched off again");
        assert.equal(new URL(page.url()).search, "", "the note is taken out of the address");
        await fits(page, "The sign-in page with the sentence of another project");
      } finally {
        fake.world.defaultProject = own;
      }
    });

    await step("a server: with sign-in off on Sensei the page says so in one sentence, offers nothing to press but to look again, and asks Sensei once", async () => {
      const documents = () => fake.seen.filter((call) => call === "GET /.well-known/oauth-authorization-server").length;
      await page.goto(address + "/");
      await page.click("[data-do=sign-in]");
      await page.waitForSelector("[data-fake-sensei]");
      // Sensei's sign-in is turned off while the person is on their way back.
      await page.route("**/oauth/consent/decide*", async (route) => {
        const sent = await route.fetch({ maxRedirects: 0 });
        fake.oauth.on = false;
        await route.fulfill({ status: sent.status(), headers: { location: sent.headers().location } });
      });
      await page.locator("[data-fake-sensei] a[data-person]", { hasText: "Kofi Mensah" }).click();
      await page.waitForSelector("[data-sign-in-off]");
      await page.unroute("**/oauth/consent/decide*");
      const off = "Sign-in is not turned on on this Sensei yet, so nobody can sign in to this Genba until whoever runs Sensei turns it on.";
      assert.equal(await page.locator("[data-sign-in-off]").innerText(), off);
      assert.equal(await page.locator("[data-sign-in-off]").getAttribute("role"), "status", "it is not said as an error");
      assert.equal(await page.locator("[data-sign-in-problem]").count(), 0, "nobody did anything wrong");
      assert.equal(await page.locator("[data-do=sign-in]").count(), 0, "there is no button that would lead nowhere");
      assert.deepEqual((await page.context().cookies()).filter((cookie) => cookie.name === "genba"), []);
      await fits(page, "The sign-in page with sign-in off");
      // Looking again at once asks Sensei nothing: it is asked once in twenty seconds.
      await page.goto(address + "/numbers");
      await page.waitForSelector("[data-sign-in-off]");
      const read = documents();
      for (let again = 0; again < 3; again++) {
        await page.click("[data-do=look-again]");
        await page.waitForSelector("[data-sign-in-off]");
      }
      assert.equal(documents(), read, "Sensei was asked again within twenty seconds");
      assert.equal(new URL(page.url()).pathname, "/numbers", "the page the person was going to is kept");
      // It is turned on, and twenty seconds pass.
      fake.oauth.on = true;
      const ctx = stage.demo.engine.ctx;
      const real = ctx.now;
      ctx.now = () => new Date(real().getTime() + 21_000);
      try {
        await page.click("[data-do=look-again]");
        await page.waitForSelector("[data-do=sign-in]");
        assert.equal(await page.locator("[data-sign-in-off]").count(), 0);
      } finally {
        ctx.now = real;
      }
    });

    await step("a server: signing in with Sensei leads on to where the person was going, and the top bar says who they are", async () => {
      await signInAs(page, address, "Ana Lima", "/needs-you");
      assert.equal(new URL(page.url()).pathname, "/needs-you");
      assert.match(await page.locator(".chip.you").innerText(), /Ana Lima/);
      assert.equal(await page.locator(".chip.you").getAttribute("data-you"), "change");
      const [cookie] = (await page.context().cookies()).filter((one) => one.name === "genba");
      assert.equal(cookie.httpOnly, true, "no script reads the session");
      assert.equal(cookie.sameSite, "Lax");
      assert.equal(await page.evaluate(() => document.cookie), "", "the page itself sees no cookie");
      // Nothing she holds is on the page or in what the page is told.
      const told = JSON.stringify([await asked(page, "/api/session"), await asked(page, "/api/team"), await asked(page, "/api/settings")]) + (await page.content());
      for (const key of fake.world.keys.values()) assert.equal(told.includes(key.key), false, "a key is on the page");
      // A sign-in Sensei took back, or one whose code never came, holds no token.
      const tokens = [...fake.oauth.grants.values()].flatMap((grant) => [grant.refresh, grant.before?.refresh, ...grant.access.keys()]).filter(Boolean);
      assert.equal(tokens.length >= 3, true);
      for (const token of tokens) assert.equal(told.includes(token), false, "a token is on the page");
      assert.equal(/amfs_[A-Za-z0-9_-]{20,}/.test(told), false);
    });

    await step("the Team and server page: each person once with a level, who the lines ask, and the server's own state", async () => {
      await page.goto(address + "/settings");
      await page.waitForSelector("[data-team] .person");
      assert.equal(await page.getByRole("link", { name: "Team and server", exact: true }).count(), 1, "the first tab is the team's");
      assert.equal(await page.locator("[data-says=team]").innerText(), "This Genba is a server. Everyone signs in with Sensei. You can change lines and limits, and set a developer to see only. What a person may do follows their role on Sensei. Nothing here needs doing.");
      const people = await page.locator("[data-team] .person").evaluateAll((all) => all.map((one) => [one.getAttribute("data-person"), one.getAttribute("data-level"), one.getAttribute("data-signed")]));
      assert.equal(new Set(people.map((one) => one[0])).size, people.length, "nobody is listed twice");
      const levels = Object.fromEntries(people.map((one) => [one[0], one[1]]));
      assert.deepEqual([levels["Ana Lima"], levels["Dara Okafor"], levels["Sam Reed"], levels["Noor Haddad"]], ["change", "answer", "see", "see"]);
      // Noor Haddad's role on Sensei answers nothing, so Sensei would not let her sign in: the page says that, and not that she is signed in.
      const signed = Object.fromEntries(people.map((one) => [one[0], one[2]]));
      assert.deepEqual([signed["Ana Lima"], signed["Dara Okafor"], signed["Sam Reed"], signed["Noor Haddad"], signed["Kofi Mensah"]], ["in", "in", "in", "cannot", "never"]);
      assert.match(await page.locator(".person[data-person='Noor Haddad']").innerText(), /cannot sign in here/);
      assert.doesNotMatch(await page.locator(".person[data-person='Noor Haddad']").innerText(), /signed in/);
      assert.equal(await page.locator("[data-team] .person .pips").count(), people.length, "each level is a small picture");
      assert.equal(await page.locator("[data-asker]").count() >= 1, true, "the picture of who is asked names someone");
      assert.equal(await page.locator("[data-server] [data-node]").count() >= 3, true, "the server's own state is drawn");
      assert.match(await page.locator("[data-server]").innerText(), /127\.0\.0\.1/);
      assert.equal(await page.locator("[data-do=sign-out]").count(), 1);
      await fits(page, "The Team and server page");
    });

    await step("an admin sets a developer to see only and puts them back, and an admin cannot be lowered", async () => {
      const kofi = page.locator(".person[data-person='Kofi Mensah']");
      await kofi.locator("[data-do=lower]").click();
      await page.waitForSelector("[data-dialog=lower]");
      await page.click("[data-do=lower-yes]");
      await page.waitForSelector(".person[data-person='Kofi Mensah'][data-level=see][data-lowered]");
      let team = (await asked(page, "/api/team")).json;
      assert.equal(team.people.find((one) => one.label === "Kofi Mensah").level, "see");
      await kofi.locator("[data-do=put-back]").click();
      await page.waitForSelector(".person[data-person='Kofi Mensah'][data-level=answer]");
      team = (await asked(page, "/api/team")).json;
      assert.equal(team.people.find((one) => one.label === "Kofi Mensah").lowered, false);
      assert.equal(await page.locator(".person[data-person='Ana Lima'] [data-do=lower]").count(), 0, "an admin has no such button");
    });

    const sam = await open(browser);
    await step("a person who can only see: every page opens, nothing is offered, and it says who can", async () => {
      await signInAs(sam, address, "Sam Reed");
      assert.equal(await sam.locator(".chip.you").getAttribute("data-you"), "see");
      await sam.waitForSelector(".lane[data-line]");
      for (const [name, wait] of [["Needs you", "a.nq[data-need]"], ["Work", "[data-work-rows] li"], ["Lines", "[data-lines-rows] li"], ["Numbers", "[data-chart=out]"], ["Settings", "[data-team] .person"]]) {
        await sam.locator("header nav.tabs").getByRole("link", { name: new RegExp(`^${name}`) }).click();
        await sam.waitForSelector(wait);
        assert.equal(await sam.locator("main .btn.primary:visible").count(), 0, `${name}: nothing to press for someone who only sees`);
        await fits(sam, `${name} for someone who only sees`);
      }
      // A line's page: how it stands, and one sentence that says who can change it. No switch, no field, no button.
      await sam.goto(address + "/lines/issues-to-prs");
      await sam.waitForSelector("[data-page=line] [data-card=limits]");
      assert.equal(await sam.locator("[data-page=line] button:visible:not(.help-mark), [data-page=line] input:visible, [data-page=line] [role=switch]").count(), 0, "a line's page offers nothing to someone who only sees");
      assert.deepEqual(await sam.locator("[data-page=line] [data-cannot=change]").allInnerTexts(), ["You can read this line, not change it. Only an admin of the project on Sensei can do this. Ana Lima is one."], "and says once who can change it");
      // What starts the line is said, and not that an issue can be given from here: this person cannot give one.
      assert.equal((await asked(page, "/api/lines/issues-to-prs")).json.starts, "It starts when an issue gets the label genba on GitHub. You can also give it one from here.", "an admin is told");
      assert.equal(await sam.locator("[data-page=line] [data-starts]").innerText(), "It starts when an issue gets the label genba on GitHub.");
      await fits(sam, "A line's page for someone who only sees");
      // The repositories, at the address they had before.
      await sam.goto(address + "/sources");
      await sam.waitForSelector(".cant");
      await fits(sam, "The repositories for someone who only sees");
      await sam.goto(address + "/settings");
      await sam.waitForSelector("[data-team] .person");
      assert.equal(await sam.locator("[data-do=lower], [data-do=put-back]").count(), 0, "the admin's control is not shown");
      const waiting = (await asked(sam, "/api/needs-you")).json.items.find((need) => need.kind === "item");
      await sam.goto(`${address}/items/${waiting.item.id}`);
      await sam.waitForSelector("[data-cannot=answer]");
      assert.equal(await sam.locator("[data-answer]").count(), 0, "no answer can be pressed");
      assert.match(await sam.locator("[data-cannot=answer]").innerText(), /An admin set you to see only here\. Ask an admin to change it back\. Ana Lima is one\./);
      assert.equal((await asked(sam, "/api/session")).json.needs_you, 0, "nothing waits for someone who cannot answer");
    });

    await step("a refused action: the page says who can do it, and the server refuses it whatever the page sends", async () => {
      await sam.goto(address + "/start");
      await sam.waitForSelector("[data-refused]");
      assert.match(await sam.locator("[data-refused]").innerText(), /Only an admin of the project on Sensei can do this\. Ana Lima is one\./);
      const token = (await asked(sam, "/api/session")).json.token;
      const write = (path, body) => asked(sam, path, { method: "POST", headers: { "content-type": "application/json", "x-genba-token": token }, body: JSON.stringify(body) });
      const waiting = (await asked(sam, "/api/needs-you")).json.items.find((need) => need.kind === "item");
      const before = fake.calls.length;
      for (const [path, body] of [["/api/stop-all", {}], [`/api/items/${waiting.item.id}/answer`, { decision: "approve" }], [`/api/team/people/${idOf("Sam Reed")}/level`, { level: "answer" }]]) {
        const answer = await write(path, body);
        assert.equal(answer.status, 403, path);
        assert.equal(answer.json.error.code, "level_too_low", path);
      }
      assert.deepEqual(fake.calls.slice(before).filter((call) => !call.call.startsWith("GET ")), [], "nothing reached Sensei");
    });
    await sam.context().close();

    const dara = await open(browser);
    await step("Ask someone on a server: a person set to see only here is left out, the dialog says so, and asking them is refused", async () => {
      await signInAs(dara, address, "Dara Okafor", "/needs-you");
      await dara.waitForSelector("a.nq[data-for=you]");
      await dara.locator("a.nq[data-kind=item][data-for=you]").first().click();
      await dara.waitForSelector(".nqd [data-do=ask]");
      const id = await dara.locator(".nqd[data-need]").getAttribute("data-need");
      await dara.click(".nqd [data-do=ask]");
      await dara.waitForSelector("[data-dialog=ask] .people label");
      const names = await dara.locator("[data-dialog=ask] .people .nm").allInnerTexts();
      assert.deepEqual(names, ["Ana Lima", "Dara Okafor", "Kofi Mensah"], "Sam Reed, set to see only here, and Noor Haddad, who cannot answer on Sensei, are not offered");
      assert.equal(await dara.locator("[data-dialog=ask] [data-see-only]").innerText(), "1 person set to see only here is left out.");
      // "You" is the one who opened the dialog, not the one who made the server's key.
      assert.match(await dara.locator("[data-dialog=ask] .people label", { hasText: "Dara Okafor" }).innerText(), /it waits for you/);
      assert.doesNotMatch(await dara.locator("[data-dialog=ask] .people label", { hasText: "Ana Lima" }).innerText(), /you/);
      await fits(dara, "Ask someone on a server");
      const token = (await asked(dara, "/api/session")).json.token;
      const before = fake.calls.length;
      const refused = await asked(dara, `/api/items/${id}/ask`, { method: "POST", headers: { "content-type": "application/json", "x-genba-token": token }, body: JSON.stringify({ person: idOf("Sam Reed") }) });
      assert.equal(refused.status, 409);
      assert.deepEqual(refused.json.error, { code: "sees_only", sentence: "Sam Reed is set to see only here, so Genba does not ask them. An admin can put them back on the Team page." });
      assert.deepEqual(fake.calls.slice(before).filter((call) => !call.call.startsWith("GET ")), [], "Sensei was not asked to hand it on");
      await dara.keyboard.press("Escape");
      await dara.waitForSelector("[data-dialog=ask]", { state: "detached" });
    });

    await step("a developer answers what waits for her, and Sensei hears it from her and not from the server", async () => {
      await dara.goto(address + "/needs-you");
      await dara.waitForSelector("a.nq[data-for=you]");
      assert.equal(await countShown(dara, address, (path) => asked(dara, path).then((answer) => answer.json)) >= 1, true);
      await dara.locator("a.nq[data-kind=item][data-for=you]").first().click();
      await dara.waitForSelector(".nqd [data-answer=approve]");
      const id = await dara.locator(".nqd[data-need]").getAttribute("data-need");
      await dara.click(".nqd [data-answer=approve]");
      await dara.waitForFunction((was) => document.querySelector(".nqd[data-need]")?.getAttribute("data-need") !== was, id);
      const sent = fake.calls.filter((call) => call.call === `POST /v1/runs/${id}/answer`);
      assert.deepEqual(sent.map((call) => call.person), [idOf("Dara Okafor")], "the answer went out once, with her key");
      assert.equal(await dara.locator("header.bar button.stop").count(), 0, "what only an admin does is not shown to her");
      assert.equal(await page.locator("header.bar button.stop").count(), 1, "an admin has it");
    });

    await step("the usage events of a server say what was done and never who", async () => {
      const events = (await asked(page, "/api/telemetry?limit=200")).json.items;
      const of = (kind) => events.filter((event) => event.kind === kind);
      assert.equal(of("team.signed_in").length >= 3, true);
      assert.deepEqual(of("team.sign_in_refused").map((event) => event.data.code).sort(), ["other_account", "other_project", "sign_in_denied", "sign_in_off"]);
      for (const event of of("team.sign_in_refused")) assert.deepEqual(Object.keys(event.data), ["code"], "a refused sign-in is counted by its code and nothing else");
      // Sam Reed was set to see only when the demo began, Kofi Mensah in this walk, and Kofi was put back.
      assert.deepEqual(of("team.level_lowered").map((event) => event.data.to).sort(), ["answer", "see", "see"]);
      assert.equal(of("team.refused").length >= 3, true);
      for (const event of of("team.refused")) assert.deepEqual(Object.keys(event.data).sort(), ["has", "needs"]);
      assert.equal(of("page.viewed").some((event) => event.data.page === "team"), true, "the team's page was counted as viewed");
      const text = JSON.stringify(events.filter((event) => event.kind.startsWith("team.") || event.kind === "line.asked" || event.kind === "lines.read"));
      for (const person of fake.world.people) {
        assert.equal(text.includes(person.id), false, "an event holds the id of a person");
        if (person.name) assert.equal(text.includes(person.name), false, `an event holds ${person.name}`);
      }
      for (const never of ["127.0.0.1", "genba=", "amfs_"]) assert.equal(text.includes(never), false, `an event holds ${never}`);
    });

    await step("a sign-in ended on Sensei's Keys page: the next thing the person does leads to the sign-in page, which says so in one sentence", async () => {
      const kofi = await open(browser);
      await signInAs(kofi, address, "Kofi Mensah", "/needs-you");
      await kofi.waitForSelector("a.nq[data-kind=item]");
      assert.equal(liveKeys("Kofi Mensah"), 1);
      // He switches his key off on Sensei's Keys page, which ends the whole sign-in there.
      fake.switchOff(idOf("Kofi Mensah"));
      await kofi.locator("a.nq[data-kind=item]").first().click();
      await kofi.waitForSelector(".nqd [data-answer=approve]");
      const id = await kofi.locator(".nqd[data-need]").getAttribute("data-need");
      await kofi.click(".nqd [data-answer=approve]");
      await kofi.waitForSelector("[data-page=team-sign-in]");
      await kofi.waitForSelector("[data-sign-in-problem]");
      assert.equal(await kofi.locator("[data-sign-in-problem]").innerText(), "Your sign-in to Sensei is over. Sign in again.");
      assert.deepEqual(fake.calls.filter((call) => call.call === `POST /v1/runs/${id}/answer` && call.person === idOf("Kofi Mensah")), [], "Sensei took no answer of his");
      assert.equal(await kofi.locator("[data-do=sign-in]").count(), 1, "he can sign in again");
      // He keeps his level, and is listed as asked to sign in again.
      const row = (await asked(page, "/api/team")).json.people.find((one) => one.label === "Kofi Mensah");
      assert.deepEqual([row.level, row.signed], ["answer", "again"]);
      await kofi.context().close();
    });

    await step("sign out: the session ends here and on Sensei, and the page is the sign-in again", async () => {
      assert.equal(liveKeys("Dara Okafor"), 1);
      await dara.goto(address + "/settings");
      await dara.waitForSelector("[data-do=sign-out]");
      await dara.click("[data-do=sign-out]");
      await dara.waitForSelector("[data-page=team-sign-in]");
      assert.deepEqual((await dara.context().cookies()).filter((cookie) => cookie.name === "genba"), [], "the cookie is gone");
      assert.equal((await asked(dara, "/api/floor")).status, 401);
      // The demo began with her signed in from another browser too: that one goes on, so her key stays.
      assert.equal(liveKeys("Dara Okafor"), 1, "her other browser still works");
      // Someone signed in from one browser only: signing out there switches the key off on Sensei.
      await signInAs(dara, address, "Kofi Mensah", "/settings");
      assert.equal(liveKeys("Kofi Mensah"), 1);
      await dara.waitForSelector("[data-do=sign-out]");
      await dara.click("[data-do=sign-out]");
      await dara.waitForSelector("[data-page=team-sign-in]");
      assert.equal(liveKeys("Kofi Mensah"), 0, "his key is switched off on Sensei");
      assert.equal((await asked(dara, "/api/floor")).status, 401);
      // The admin's page is not touched by it.
      assert.equal((await asked(page, "/api/floor")).status, 200);
    });
    await dara.context().close();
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
  await onAServer(browser);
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
