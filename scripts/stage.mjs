// What the end-to-end walk and the screenshots share: a demo of Genba that
// reads nothing of this machine, and a browser to look at it with.
//
// The demo runs in this process from `dist/` (so build first). Its Sensei is
// the built-in fake one: nothing here reaches a real Sensei, and no real key
// is read. The home folder is an empty temporary one and the engine is given
// an empty environment.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VERSION = createRequire(import.meta.url)(join(ROOT, "package.json")).version;

/** Ports other things on a developer's machine often hold. A demo is never started on one of them. */
const NOT_THESE = new Set([5173, 5187, 5433, 47417, 55439, 55440, 55441, 55442, 55443, 55444, 55445, 55446, 55470]);

let home = null;

/** Points this process at an empty home, and forgets every Sensei setting of the machine. */
export function emptyHome() {
  if (home) return home;
  home = mkdtempSync(join(tmpdir(), "genba-home-"));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  for (const name of Object.keys(process.env)) if (/^(SENSEI|AMFS)_/.test(name)) delete process.env[name];
  return home;
}

export function removeHome() {
  if (home) rmSync(home, { recursive: true, force: true });
  home = null;
}

const part = (path) => import(pathToFileURL(join(ROOT, "dist", path)).href);

/** The first port from `from` on that nothing on this machine listens on. */
async function freePort(from) {
  for (let port = from; port < from + 20; port++) {
    if (NOT_THESE.has(port)) continue;
    const free = await new Promise((done) => {
      const probe = createServer();
      probe.once("error", () => done(false));
      probe.listen(port, "127.0.0.1", () => probe.close(() => done(true)));
    });
    if (free) return port;
  }
  throw new Error(`No port from ${from} on is free.`);
}

/**
 * Starts a demo and serves it. `scene` is "floor", "many", "first" or "team".
 * Answers with its address, the demo itself (its fake Sensei is `demo.fake`)
 * and `stop()`. With `readAll` it first looks at its Sensei until nothing is
 * left to read, so a picture shows the charts as they are after a few minutes.
 * With `feed: false` no made-up issue arrives by itself: only what the walk
 * starts runs.
 * The demo of a server ("team") signs people in through its own address, so
 * its port is found first; with `kept: "git"` its lines are in a repository.
 */
export async function startDemo(scene, port = 4811, { readAll = false, kept = "folder", feed = true } = {}) {
  if (!existsSync(join(ROOT, "dist", "web", "index.html"))) throw new Error("There is no build. Run npm run build first.");
  emptyHome();
  const { startDemo: start } = await part("demo/demo.js");
  const { GenbaServer } = await part("server/server.js");
  const team = scene === "team" ? await freePort(port) : null;
  const demo = await start({ scene, version: VERSION, env: {}, feed, ...(team === null ? {} : { address: `http://127.0.0.1:${team}`, kept }) });
  const server = new GenbaServer(demo.engine, { webDir: join(ROOT, "dist", "web"), docsDir: join(ROOT, "docs"), demoSensei: demo.senseiPage });
  let from = team ?? port;
  while (NOT_THESE.has(from)) from++;
  let address;
  try {
    address = await server.listen(from, team !== null);
  } catch (thrown) {
    demo.stop();
    throw thrown;
  }
  if (readAll) {
    let calm = 0;
    for (let round = 0; calm < 3 && round < 400; round++) {
      const before = demo.fake.seen.length;
      await demo.engine.watcher.round();
      calm = demo.fake.seen.length - before <= 2 ? calm + 1 : 0;
    }
  }
  demo.engine.start();
  return {
    address,
    demo,
    async stop() {
      await server.close();
      demo.stop();
    },
  };
}

/** The Chromium that Playwright already has on this machine. Nothing is downloaded. */
export async function openBrowser() {
  const path = chromium.executablePath();
  if (!existsSync(path)) {
    throw new Error(`Playwright's Chromium is not on this machine (${path}). Install it once with: npx playwright install chromium`);
  }
  return chromium.launch({ headless: true });
}

/**
 * Signs a made-up person in to the demo of a server, the way a person does:
 * the sign-in page, then the made-up Sensei's own page, where they pick who
 * they are. Leaves the page where Genba sends them.
 */
export async function signInAs(page, address, name, next = "/") {
  await page.goto(address + next);
  await page.waitForSelector("[data-page=team-sign-in]");
  await page.click("[data-do=sign-in]");
  await page.waitForSelector("[data-fake-sensei]");
  await page.locator("[data-fake-sensei] a[data-person]", { hasText: name }).click();
  await page.waitForSelector("header.bar");
}

/** A page of the given size, with a made-up clock left alone and motion as the person set it. */
export async function openPage(browser, size, options = {}) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, reducedMotion: options.reducedMotion ?? "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(options.timeout ?? 15_000);
  return page;
}
