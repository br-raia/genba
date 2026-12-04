// What the end-to-end walk and the screenshots share: a demo of Genba that
// reads nothing of this machine, and a browser to look at it with.
//
// The demo runs in this process from `dist/` (so build first). Its Sensei is
// the built-in fake one: nothing here reaches a real Sensei, and no real key
// is read. The home folder is an empty temporary one and the engine is given
// an empty environment.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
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

/**
 * Starts a demo and serves it. `scene` is "floor", "many" or "first".
 * Answers with its address, the demo itself (its fake Sensei is `demo.fake`)
 * and `stop()`. With `readAll` it first looks at its Sensei until nothing is
 * left to read, so a picture shows the charts as they are after a few minutes.
 */
export async function startDemo(scene, port = 4811, { readAll = false } = {}) {
  if (!existsSync(join(ROOT, "dist", "web", "index.html"))) throw new Error("There is no build. Run npm run build first.");
  emptyHome();
  const { startDemo: start } = await part("demo/demo.js");
  const { GenbaServer } = await part("server/server.js");
  const demo = await start({ scene, version: VERSION, env: {} });
  const server = new GenbaServer(demo.engine, { webDir: join(ROOT, "dist", "web"), docsDir: join(ROOT, "docs") });
  let from = port;
  while (NOT_THESE.has(from)) from++;
  let address;
  try {
    address = await server.listen(from);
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

/** A page of the given size, with a made-up clock left alone and motion as the person set it. */
export async function openPage(browser, size, options = {}) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, reducedMotion: options.reducedMotion ?? "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(options.timeout ?? 15_000);
  return page;
}
