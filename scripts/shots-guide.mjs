/* global document */
// The pictures of docs/using-genba.md: the first use, from signing in to the
// first pull request. Each is the real page in a real browser, served by the
// demo: a made-up Sensei inside this process, an empty temporary home folder,
// no real key and no real endpoint.
//
//   npm run build && node scripts/shots-guide.mjs
//
// The pictures go to docs/pictures/, or to the folder in GENBA_SHOTS.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openBrowser, openPage, removeHome, startDemo } from "./stage.mjs";

const OUT = process.env.GENBA_SHOTS ?? fileURLToPath(new URL("../docs/pictures", import.meta.url));
const SIZE = { width: 1280, height: 800 };
const PORT = 4871;
const KEY = "amfs_made_up_key_for_the_demo_0001";
const LONG = { timeout: 120_000 };

async function shot(page, name) {
  await page.waitForFunction(() => !document.querySelector(".loading") && !document.querySelector(".toast") && document.fonts.status === "loaded");
  // The pointer is where the last press left it. Moved off the page, nothing is drawn as hovered.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(350);
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `guide-${name}.png`) });
  console.log(`guide-${name}.png`);
}

async function pick(page, numbers) {
  await page.waitForSelector(".issues li");
  for (const number of numbers) await page.check(`[data-issue="${number}"]`);
}

const browser = await openBrowser();
const stage = await startDemo("first", PORT, { feed: false });
try {
  const { address } = stage;
  const page = await openPage(browser, SIZE);

  await page.goto(address + "/");
  await page.waitForSelector("[data-page=sign-in]");
  await shot(page, "sign-in");
  await page.fill("input[type=password]", KEY);
  await page.click("[data-do=save-key]");
  await page.waitForSelector("[data-path=no_line]");
  await shot(page, "home-no-line");

  await page.click(".pathc [data-do=next]");
  await page.waitForSelector("[data-setup=new] button.src[data-source]");
  await shot(page, "choose-repository");
  await page.click("[data-do=next]");
  await page.waitForSelector("[data-shape]");
  await page.waitForSelector("[data-label]");
  await shot(page, "what-it-does");

  await page.click("[data-do=save-line]");
  await page.waitForSelector("[data-setup=made]");
  await pick(page, [471, 472, 473]);
  await page.waitForFunction(() => document.querySelector("[data-cost]")?.textContent?.includes("$"));
  await shot(page, "try-pick-issues");
  await page.click("[data-do=try]");
  await page.waitForSelector("[data-try=done]", LONG);
  await shot(page, "try-finished");

  await page.goto(address + "/start");
  await page.waitForSelector("[data-setup=tried]");
  await page.click("[data-do=turn-on]");
  await page.waitForSelector("[data-dialog=plan] .plan-steps li");
  await shot(page, "turn-on");
  await page.click("[data-do=plan-yes]");
  await page.waitForSelector("[data-setup=on] .issues li");
  await pick(page, [474]);
  await shot(page, "first-issue");

  await page.click("[data-do=give]");
  await page.waitForSelector("[data-now=working]");
  await page.goto(address + "/");
  await page.waitForSelector("[data-path=waiting]", LONG);
  await page.waitForFunction(() => document.title.startsWith("(1)"));
  await shot(page, "home-waiting");
  await page.click("[data-next=waiting] [data-do=next], .pathc [data-do=next]");
  await page.waitForSelector("[data-now=needs_person] [data-answer=approve]");
  await page.waitForSelector(".card.route svg");
  await shot(page, "decide");
  await page.click("[data-now] [data-answer=approve]");
  await page.waitForSelector("[data-now=out] [data-do=open-pr]", LONG);
  await page.waitForSelector(".card.route svg");
  await shot(page, "pull-request");
} finally {
  await stage.stop();
  await browser.close();
  removeHome();
}
