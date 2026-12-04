/**
 * No test may see this machine's Sensei sign-in or reach the network.
 * HOME points at an empty folder, the variables that could carry a key or
 * an address are gone, and a `fetch` to anything but this machine fails.
 *
 * Every folder a test makes is under one folder of its own, removed when
 * the tests of a file are done.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";

for (const name of ["SENSEI_API_KEY", "SENSELAB_API_KEY", "SENSEI_RUNS_URL", "GENBA_TELEMETRY", "DO_NOT_TRACK"]) {
  delete process.env[name];
}
const root = mkdtempSync(join(tmpdir(), "genba-test-"));
for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = root;
afterAll(() => rmSync(root, { recursive: true, force: true }));

const home = mkdtempSync(join(root, "home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;

const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const host = new URL(address).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    return Promise.reject(new Error(`A test tried to reach ${host}. Tests use the fake Sensei only.`));
  }
  return real(input, init);
};
