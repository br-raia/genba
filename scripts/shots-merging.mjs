/* global document */
// Saves a picture of every state of merging and reverts, at the two window
// sizes Genba must look right in. Each is the whole window, not a part.
//
//   node scripts/shots-merging.mjs            (build first: npm run build)
//   <out>/<name>-1280x800.png
//   <out>/<name>-1024x640.png
//
// <out> is GENBA_SHOTS, or /tmp/genba/shots-merging. Names given after the
// command limit it to the groups of that name: floor, now, ended, many,
// team, cannot.
//
// The demo's Sensei is the fake one in this process. A merge is allowed and
// a change is reverted by pressing the buttons a person presses. What a
// person does elsewhere (a commit pushed on GitHub, an admin switching
// merging off in Sensei) is done on the fake. It says so when a page scrolls sideways, and ends with an
// error then.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openBrowser, openPage, removeHome, signInAs, startDemo } from "./stage.mjs";

const OUT = process.env.GENBA_SHOTS ?? "/tmp/genba/shots-merging";
const ONLY = process.argv.slice(2).filter((one) => !one.startsWith("--"));
const SIZES = [
  { width: 1280, height: 800 },
  { width: 1024, height: 640 },
];
// Ports nobody else on this machine is given.
const PORTS = { floor: 4931, cannot: 4933, many: 4935, team: 4939, now: 4941, ended: 4943 };

const saved = [];
const sideways = [];

/** Waits until the page has read what it shows. */
async function settled(page, toast = false) {
  await page.waitForSelector("main");
  await page.waitForFunction((kept) => !document.querySelector(".loading") && (kept || !document.querySelector(".toast")) && document.fonts.status === "loaded", toast);
  await page.waitForTimeout(350);
}

/** One picture of the whole window. With `toast`, the line that says what was just done is still on it. */
async function shot(page, size, name, toast = false) {
  await settled(page, toast);
  mkdirSync(OUT, { recursive: true });
  const path = join(OUT, `${name}-${size.width}x${size.height}.png`);
  await page.screenshot({ path });
  saved.push(path);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) sideways.push(`${size.width}x${size.height} ${name}: ${wide}px too wide`);
}

/** Scrolls the window so what the picture is about is in it. */
async function inView(page, selector) {
  await page.waitForSelector(selector);
  await page.evaluate((found) => document.querySelector(found)?.scrollIntoView({ block: "end" }), selector);
}

const api = async (address, path) => (await fetch(address + path)).json();

/** Lets Genba look at its Sensei a few times, as it does every few seconds. */
async function rounds(stage, times = 3) {
  for (let round = 0; round < times; round++) await stage.demo.engine.watcher.round();
}

const mergeNeeds = async (address) => (await api(address, "/api/needs-you?limit=100")).items.filter((need) => need.kind === "merge");

/** The button can be pressed once Sensei read the pull request: the card then says the commit and where it goes. */
const READ = "[data-do=allow-merge]:not([disabled])";

/** Opens the card of a need. With `read`, waits until Sensei was asked what allowing would allow. */
async function openCard(page, address, need, read = true) {
  await page.goto(`${address}/needs-you?at=${encodeURIComponent(need.id)}`);
  await page.waitForSelector(`.nqd[data-need="${need.id}"] .mpath`);
  if (read) await page.waitForSelector(`.nqd[data-need="${need.id}"] ${READ}`);
}

/** The merges of the demo's line that a person can still allow, by what they are. */
async function theMerges(address) {
  const needs = await mergeNeeds(address);
  const by = (test) => needs.filter((need) => need.id.startsWith("merge:") && test(need.merge));
  const found = {
    open: by((merge) => merge.state === "none" && merge.pull.checks === "passed"),
    failing: by((merge) => merge.state === "none" && merge.pull.checks === "failing"),
    refused: by((merge) => merge.state === "refused"),
    lapsed: by((merge) => merge.state === "lapsed"),
    revert: needs.filter((need) => need.id.startsWith("revert:")),
  };
  for (const [name, some] of Object.entries(found)) if (some.length === 0) throw new Error(`The demo has no merge for the picture of ${name}.`);
  return found;
}

/** Someone allows a merge through Sensei: `person` is their id there, null the one in front of the demo. Its checks run, so it waits. */
function allowAs(fake, need, person = null) {
  fake.pull(need.merge.pull.url, null, "pending");
  fake.world.acting = person;
  try {
    fake.merging.allow(need.item.id, {});
  } finally {
    fake.world.acting = null;
  }
}

/** The floor with four lines: a merge from offered to merged, then reverted, and the line lowered. */
async function floorPages(browser, size) {
  const stage = await startDemo("floor", PORTS.floor, { readAll: true });
  const { address } = stage;
  const LINE = "dependency-updates";
  try {
    const page = await openPage(browser, size, { timeout: 30_000 });
    await page.goto(address + "/");
    await inView(page, `.lane[data-line=${LINE}]`);
    await shot(page, size, "floor-with-merges");

    // The top step, where the line is.
    await page.goto(`${address}/lines/${LINE}?tab=may`);
    await page.waitForSelector(".ladder .rung.now[data-level=merge]");
    await shot(page, size, "level-merge");

    const found = await theMerges(address);
    const [open] = found.open;
    const [failing] = found.failing;
    const [refused] = found.refused;
    const [lapsed] = found.lapsed;
    const [revert] = found.revert;
    const card = (need) => openCard(page, address, need);

    // Needs you, with the merge offered: the commit and the branch it goes into are read from Sensei for this card.
    await card(open);
    await shot(page, size, "needs-merge-offered");

    await card(failing);
    await shot(page, size, "needs-merge-checks-failing");

    // Refused: GitHub's words are cut, and all of them open in a dialog.
    await card(refused);
    await shot(page, size, "needs-merge-refused");
    await page.click("[data-do=read-all]");
    await page.waitForSelector("[data-dialog=words]");
    await shot(page, size, "needs-merge-refused-words");
    await page.keyboard.press("Escape");

    // Lapsed, since the pull request got a new commit: asked again, with what to do.
    await card(lapsed);
    await shot(page, size, "needs-merge-lapsed");

    // A change someone asked to revert before the demo opens: its pull request waits to be allowed.
    await card(revert);
    await shot(page, size, "needs-revert-offered");

    // One that someone else allowed, and that waits for its checks.
    const waiting = stage.demo.engine.ctx.store.recent(LINE).find((item) => item.merge?.state === "waiting");
    if (!waiting) throw new Error("The demo has no merge that waits for its checks.");
    await page.goto(`${address}/items/${waiting.id}`);
    await page.waitForSelector("[data-merge=waiting] [data-do=take-back-merge]");
    await inView(page, ".mergec");
    await shot(page, size, "item-merge-waiting");

    // Allow one whose checks fail, as a person does: it waits, and leaves Needs you.
    await card(failing);
    await page.click(READ);
    await page.waitForSelector(".toast");
    await shot(page, size, "needs-merge-allowed", true);
    await page.goto(`${address}/items/${failing.item.id}`);
    await page.waitForSelector("[data-merge=waiting] [data-do=take-back-merge]");
    await inView(page, ".mergec");
    await shot(page, size, "item-merge-allowed-by-you");

    // Allow one whose checks pass: the branch's rules are met, so GitHub merges it at once.
    await card(open);
    await page.click(READ);
    await page.waitForSelector(".toast");
    await shot(page, size, "needs-merge-merged-at-once", true);
    await page.goto(`${address}/items/${open.item.id}`);
    await page.waitForSelector("[data-merge=merged]", { timeout: 90_000 });
    await page.waitForSelector("[data-revert=none] [data-do=revert]");
    await inView(page, ".mergec");
    await shot(page, size, "item-merged");

    // Revert this change: a confirm first, then the pull request that does it waits to be allowed.
    await page.click("[data-do=revert]");
    await page.waitForSelector("[data-dialog=revert]");
    await shot(page, size, "revert-confirm");
    await page.click("[data-do=revert-yes]");
    await page.waitForSelector(`[data-revert=proposed] ${READ}`);
    await inView(page, "[data-revert=proposed]");
    await shot(page, size, "item-revert-waiting-to-be-allowed");
    await page.goto(`${address}/needs-you?at=${encodeURIComponent(`revert:${open.item.id}`)}`);
    await page.waitForSelector(`.nqd[data-need="revert:${open.item.id}"] ${READ}`);
    await shot(page, size, "needs-revert-of-this-change");

    // Allow that merge. Its checks run for a minute, then the change is gone, and the line is lowered.
    await page.click(READ);
    await page.waitForSelector(".toast");
    await page.goto(`${address}/items/${open.item.id}`);
    await page.waitForSelector("[data-revert=proposed] [data-merge-of], [data-revert=proposed] .mpath");
    await inView(page, "[data-revert=proposed]");
    await shot(page, size, "item-revert-allowed");
    await page.waitForSelector("[data-revert=done]", { timeout: 180_000 });
    await inView(page, ".mergec");
    await shot(page, size, "item-reverted");

    await page.goto(`${address}/lines/${LINE}?tab=may`);
    await page.waitForSelector("[data-lowered]");
    await shot(page, size, "line-lowered");
    await page.click("[data-raise=merge]");
    await page.waitForSelector("[data-dialog=level]");
    await page.waitForFunction(() => !document.querySelector("[data-dialog=level] .loading"));
    await shot(page, size, "line-raise-again");
    await page.keyboard.press("Escape");

    await page.goto(address + "/");
    await inView(page, `.lane[data-line=${LINE}]`);
    await shot(page, size, "floor-line-lowered");

    await page.goto(address + "/numbers");
    await inView(page, "[data-chart=fates] [data-reverted]");
    await shot(page, size, "numbers-reverted");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** What the card says once Sensei read the pull request: that it cannot be allowed now, that it was not read, a draft, a rebase, a commit that moved, and what GitHub refuses when asked. */
async function nowPages(browser, size) {
  const stage = await startDemo("floor", PORTS.now, { readAll: true });
  const { address } = stage;
  const { engine, fake } = stage.demo;
  const REPO = "acme/app";
  try {
    const page = await openPage(browser, size, { timeout: 30_000 });
    const found = await theMerges(address);
    const [first, second] = found.open;
    const [failing] = found.failing;
    const [refused] = found.refused;
    const [lapsed] = found.lapsed;
    if (!second) throw new Error("The demo has one merge to allow where the pictures need two.");

    // It has conflicts with its base branch: Sensei says so when the card is read, and there is no button.
    fake.merging.conflicts(first.merge.pull.url);
    await openCard(page, address, first, false);
    await page.waitForSelector(".nqd [data-now=no]");
    await shot(page, size, "needs-merge-cannot-now");
    fake.merging.conflicts(first.merge.pull.url, false);

    // GitHub does not answer Sensei: the card says it was not read, and allows nothing from there.
    fake.merging.githubDown = true;
    await openCard(page, address, second, false);
    await page.waitForSelector(".nqd [data-now=not_read]");
    await shot(page, size, "needs-merge-not-read");
    fake.merging.githubDown = false;
    await page.click(".nqd [data-do=read-again]");
    await page.waitForSelector(`.nqd ${READ}`);

    // Someone pushes a commit after the card was read: the press allows nothing, the card says why and reads again.
    const shown = await page.locator(".nqd [data-commit]").innerText();
    fake.merging.push(second.merge.pull.url);
    await page.click(READ);
    await page.waitForSelector(".nqd .problem");
    await page.waitForFunction((old) => document.querySelector(".nqd [data-commit]")?.textContent !== old, shown);
    await page.waitForSelector(`.nqd ${READ}`);
    await shot(page, size, "needs-merge-head-moved");

    // A draft: the card says so, and that Sensei marks it ready.
    fake.world.pulls.get(failing.merge.pull.url).draft = true;
    await openCard(page, address, failing);
    await page.waitForSelector(".nqd [data-draft]");
    await shot(page, size, "needs-merge-draft");

    // A repository that merges by rebase only: no merge commit, so the card does not say a name is written in one.
    fake.merging.github(REPO, { methods: ["rebase"] });
    await openCard(page, address, lapsed);
    await shot(page, size, "needs-merge-rebase");
    fake.merging.github(REPO, { methods: ["squash", "merge", "rebase"] });

    // GitHub refuses when Sensei asks: the answer says refused, and the page shows it refused, not allowed.
    fake.merging.github(REPO, { refuses: "Review required: at least 1 approving review is needed by reviewers with write access." });
    await openCard(page, address, refused);
    await page.click(READ);
    await page.waitForSelector(".toast");
    await page.waitForSelector(`.nqd[data-need="${refused.id}"] .mpath[data-path=refused]`);
    await shot(page, size, "needs-merge-refused-at-once", true);
    fake.merging.github(REPO, { refuses: null });

    // GitHub will not open the pull request that reverts a change: the dialog says so, with what Sensei said.
    const merged = engine.ctx.store.recent("dependency-updates").find((item) => item.pull?.state === "merged" && !item.reverted);
    if (!merged) throw new Error("The demo has no merged change to revert.");
    fake.merging.github(REPO, { no_revert: "The merge commit 4f2a91c could not be reverted cleanly: it conflicts with later changes to package-lock.json on main." });
    await page.goto(`${address}/items/${merged.id}`);
    await page.click("[data-revert=none] [data-do=revert]");
    await page.waitForSelector("[data-dialog=revert]");
    await page.click("[data-do=revert-yes]");
    await page.waitForSelector("[data-dialog=revert] [data-sensei-said]");
    await shot(page, size, "revert-refused");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** Why an allowance ended, one card for each of Sensei's codes, and one for a Sensei that sends none. */
async function endedPages(browser, size) {
  const stage = await startDemo("floor", PORTS.ended, { readAll: true });
  const { address } = stage;
  const { engine, fake } = stage.demo;
  const REPO = "acme/app";
  const LINE = "dependency-updates";
  try {
    const page = await openPage(browser, size, { timeout: 30_000 });
    const found = await theMerges(address);
    const [first, second] = found.open;
    const [failing] = found.failing;
    const [refused] = found.refused;
    const [lapsed] = found.lapsed;
    const dara = fake.world.people.find((one) => one.name === "Dara Okafor");
    const waiting = engine.ctx.store.recent(LINE).find((item) => item.merge?.state === "waiting");
    if (!second || !dara || !waiting) throw new Error("The demo lacks a merge or a person for the pictures of why an allowance ended.");
    const need = (id) => ({ id: `merge:${id}` });

    // 24 hours went by.
    fake.merging.expire(waiting.pr_url);
    await rounds(stage);
    await openCard(page, address, need(waiting.id));
    await shot(page, size, "needs-merge-ended-expired");

    // Sensei itself pushed a commit to the branch.
    allowAs(fake, first);
    fake.merging.push(first.merge.pull.url, "sensei");
    await rounds(stage);
    await openCard(page, address, first);
    await shot(page, size, "needs-merge-ended-sensei-pushed");

    // The branch it goes into was changed on GitHub.
    allowAs(fake, second, dara.id);
    fake.merging.rebase(second.merge.pull.url, "release-2.4");
    await rounds(stage);
    await openCard(page, address, second);
    await shot(page, size, "needs-merge-ended-base-changed");

    // The person who allowed it can no longer allow merges on Sensei.
    allowAs(fake, failing, dara.id);
    const role = dara.role;
    dara.role = "viewer";
    await rounds(stage);
    await openCard(page, address, failing);
    await shot(page, size, "needs-merge-ended-person");
    dara.role = role;

    // The pull request was closed on GitHub: nothing waits for a person, so it shows on the item only.
    allowAs(fake, lapsed);
    fake.pull(lapsed.merge.pull.url, null, "closed");
    await rounds(stage);
    await page.goto(`${address}/items/${lapsed.item.id}`);
    await page.waitForSelector("[data-merge=lapsed]");
    await inView(page, ".mergec");
    await shot(page, size, "item-merge-ended-closed");

    // A Sensei that sends no code: one plain sentence, with Sensei's words as the reason.
    fake.world.parts.merge_because = false;
    allowAs(fake, refused);
    fake.merging.expire(refused.merge.pull.url);
    await rounds(stage);
    await openCard(page, address, refused);
    await shot(page, size, "needs-merge-ended-no-reason");
    fake.world.parts.merge_because = true;

    // An admin switched merging off for the repository in Sensei: the allowance ended, and none can be allowed until it is on again.
    allowAs(fake, first);
    fake.merging.switch(REPO, false);
    await rounds(stage, 12);
    await openCard(page, address, first, false);
    await page.waitForSelector(`.nqd[data-need="${first.id}"] .lacks`);
    await shot(page, size, "needs-merge-ended-repository");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** Where a merge cannot be allowed: the repository is not switched on in Sensei, and a Sensei that cannot merge yet. */
async function cannotPages(browser, size) {
  const stage = await startDemo("floor", PORTS.cannot, { readAll: true });
  const { address } = stage;
  const { engine, fake } = stage.demo;
  const LINE = "dependency-updates";
  try {
    const page = await openPage(browser, size, { timeout: 30_000 });
    // An admin switches merging off for the repository, in Sensei. Genba reads that within ten looks.
    fake.merging.switch("acme/app", false);
    await rounds(stage, 12);
    const needs = await mergeNeeds(address);
    const closed = needs.filter((need) => need.merge.not_possible !== null);
    const shut = closed.find((need) => need.merge.state === "none") ?? closed[0];
    if (!shut) throw new Error("No merge says why it cannot be allowed.");
    await page.goto(`${address}/needs-you?at=${encodeURIComponent(shut.id)}`);
    await page.waitForSelector(`.nqd[data-need="${shut.id}"] .lacks`);
    await shot(page, size, "needs-merge-not-possible");
    await page.goto(`${address}/lines/${LINE}?tab=may`);
    await page.waitForSelector("[data-merge-note]");
    await shot(page, size, "level-merge-not-possible");

    // A Sensei without merging: the demo's Sensei has it, so for this picture Genba is told it has not.
    fake.merging.switch("acme/app", true);
    await rounds(stage, 12);
    engine.ctx.have = { ...engine.ctx.have, merge: false };
    engine.ctx.hub.changed("abilities", "floor", "needs_you", `line:${LINE}`);
    await page.goto(`${address}/lines/${LINE}?tab=may`);
    await page.waitForSelector("[data-merge-note]");
    await shot(page, size, "level-sensei-cannot-merge");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** Seventeen lines: the floor, the top step offered with the line's own numbers, and a line a revert lowered. */
async function manyPages(browser, size) {
  const stage = await startDemo("many", PORTS.many, { readAll: true });
  const { address } = stage;
  const { engine } = stage.demo;
  try {
    const page = await openPage(browser, size, { timeout: 30_000 });
    await page.goto(address + "/");
    await page.waitForSelector("[data-section]");
    await page.waitForSelector(".tile [data-merges]");
    await shot(page, size, "floor-many");

    // The number of pull requests in a row that brings an offer is a person's to set, in Settings. Here it is ten.
    const { changeRules } = await import(new URL("../dist/actions/levels.js", import.meta.url).href);
    changeRules(engine, { offer_after: 10 });
    await rounds(stage, 3);
    const OFFERED = "billing-missing-tests";
    await page.goto(`${address}/lines/${OFFERED}?tab=may`);
    await page.waitForSelector(".ladder .rung.offered[data-level=merge]");
    await shot(page, size, "level-offered");

    const offer = (await api(address, "/api/needs-you?limit=100")).items.find((need) => need.kind === "offer" && need.line === OFFERED);
    if (!offer) throw new Error("The offer of the top step is not in Needs you.");
    await page.goto(`${address}/needs-you?at=${encodeURIComponent(offer.id)}`);
    await page.waitForSelector(`.nqd[data-need="${offer.id}"] .ladder`);
    await shot(page, size, "needs-level-offered");

    await page.click(`.nqd[data-need="${offer.id}"] [data-do=accept]`);
    await page.waitForSelector("[data-dialog=level]");
    await page.waitForFunction(() => !document.querySelector("[data-dialog=level] .loading"));
    await shot(page, size, "level-accept-dialog");
    await page.click("[data-do=plan-yes]");
    await page.waitForSelector(".toast");
    await page.goto(`${address}/lines/${OFFERED}?tab=may`);
    await page.waitForSelector(".ladder .rung.now[data-level=merge]");
    await shot(page, size, "level-accepted");

    // One of its changes was reverted before the demo opens.
    await page.goto(`${address}/lines/web-translations?tab=may`);
    await page.waitForSelector("[data-lowered]");
    await shot(page, size, "line-lowered-among-many");
    await page.context().close();
  } finally {
    await stage.stop();
  }
}

/** On a server: someone who can only see, and a developer. */
async function teamPages(browser, size) {
  const stage = await startDemo("team", PORTS.team, { readAll: true });
  const { address } = stage;
  const { engine } = stage.demo;
  const LINE = "dependency-updates";
  try {
    const items = engine.ctx.store.recent(LINE);
    const open = items.find((item) => item.pull?.state === "open" && !item.merge && item.pull.checks === "passed");
    const waiting = items.find((item) => item.merge?.state === "waiting");
    const merged = items.find((item) => item.pull?.state === "merged" && !item.reverted);
    if (!open || !waiting || !merged) throw new Error("The demo of a server lacks an issue for a picture.");

    // Sam Reed was lowered to seeing only: the state and who can, and no button.
    const viewer = await openPage(browser, size, { timeout: 30_000 });
    await signInAs(viewer, address, "Sam Reed", `/needs-you?at=${encodeURIComponent(`merge:${open.id}`)}`);
    await viewer.waitForSelector(`.nqd[data-need="merge:${open.id}"] [data-cannot=merge]`);
    await shot(viewer, size, "viewer-needs-merge");
    await viewer.goto(`${address}/items/${waiting.id}`);
    await viewer.waitForSelector("[data-merge=waiting] [data-cannot=merge]");
    await inView(viewer, ".mergec");
    await shot(viewer, size, "viewer-item-waiting");
    await viewer.goto(`${address}/items/${merged.id}`);
    await viewer.waitForSelector("[data-revert=none] [data-cannot=revert]");
    await inView(viewer, ".mergec");
    await shot(viewer, size, "viewer-item-merged");
    await viewer.goto(`${address}/lines/${LINE}?tab=may`);
    await viewer.waitForSelector(".ladder .rung.now[data-level=merge]");
    await shot(viewer, size, "viewer-level");
    await viewer.context().close();

    // Dara Okafor, a developer, may allow it. Her name is the one Sensei records.
    const developer = await openPage(browser, size, { timeout: 30_000 });
    await signInAs(developer, address, "Dara Okafor", `/needs-you?at=${encodeURIComponent(`merge:${open.id}`)}`);
    await developer.waitForSelector(`.nqd[data-need="merge:${open.id}"] ${READ}`);
    await shot(developer, size, "developer-needs-merge");
    await developer.context().close();
  } finally {
    await stage.stop();
  }
}

const GROUPS = { floor: floorPages, now: nowPages, ended: endedPages, cannot: cannotPages, many: manyPages, team: teamPages };

const browser = await openBrowser();
let failed = false;
try {
  for (const size of SIZES) {
    for (const [name, pages] of Object.entries(GROUPS)) {
      if (ONLY.length > 0 && !ONLY.includes(name)) continue;
      await pages(browser, size);
    }
  }
} catch (thrown) {
  failed = true;
  console.error(thrown);
} finally {
  await browser.close();
  removeHome();
}
console.log(`${saved.length} pictures in ${OUT}`);
for (const line of sideways) console.log(`sideways: ${line}`);
// The demos keep timers of their own. Everything this started is stopped here.
process.exit(failed || sideways.length > 0 ? 1 : 0);
