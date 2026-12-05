import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli/args.js";
import { FAKE_KEY } from "../src/fake/sensei.js";
import { LinesFolder } from "../src/lines/folder.js";
import { GenbaServer } from "../src/server/server.js";
import { bindProblem } from "../src/server/safety.js";
import { configFile } from "../src/signin/config.js";
import { engineFor, fakeWith, filesUnder, shapeLine, startGenba, tempDir, writeLine, type Genba } from "./help.js";

let open: Genba[] = [];
afterEach(async () => {
  for (const genba of open) await genba.close();
  open = [];
});

async function genba(...given: Parameters<typeof startGenba>): Promise<Genba> {
  const started = await startGenba(...given);
  open.push(started);
  return started;
}

describe("where Genba listens", () => {
  it("refuses any address but 127.0.0.1", async () => {
    for (const host of ["0.0.0.0", "::", "::1", "localhost", "192.168.1.10", ""]) {
      expect(bindProblem(host)).toBe("Genba listens on 127.0.0.1 only in this version. It holds a Sensei key, so it is not put on a network.");
      const server = new GenbaServer(engineFor(fakeWith()), { webDir: tempDir() });
      await expect(server.listen(0, false, host)).rejects.toMatchObject({ code: "wrong_bind" });
      expect(server.address).toBe("");
    }
    expect(bindProblem("127.0.0.1")).toBeNull();
  });

  it("refuses --host on the command line", () => {
    expect(parseArgs(["--host", "0.0.0.0"])).toEqual({ problem: "Genba listens on 127.0.0.1 only in this version. It holds a Sensei key, so it is not put on a network." });
    expect(parseArgs(["--host=0.0.0.0"])).toHaveProperty("problem");
    expect(parseArgs(["--host", "127.0.0.1"])).not.toHaveProperty("problem");
  });

  it("listens on 127.0.0.1, and takes the next port when the first is taken", async () => {
    const first = await genba(fakeWith());
    expect(first.address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const port = Number(new URL(first.address).port);
    const second = new GenbaServer(engineFor(fakeWith()), { webDir: tempDir() });
    await expect(second.listen(port, true)).rejects.toMatchObject({ code: "port_taken", message: `Port ${port} is taken. Give another with --port, or leave it out and Genba finds one.` });
    const address = await second.listen(port);
    expect(Number(new URL(address).port)).toBeGreaterThan(port);
    await second.close();
  });
});

describe("who Genba answers", () => {
  it("refuses a Host that is not this machine", async () => {
    const { raw, address } = await genba(fakeWith());
    const port = new URL(address).port;
    for (const host of ["evil.example", `evil.example:${port}`, `127.0.0.1.evil.example:${port}`, `localhost.evil.example`, "[::1]", "0.0.0.0"]) {
      for (const path of ["/api/session", "/api/floor", "/", "/index.html"]) {
        const answer = await raw("GET", path, { host });
        expect(answer.status, `${host} ${path}`).toBe(403);
        expect(answer.json).toEqual({ error: { code: "wrong_host", sentence: "Genba answers only as localhost or 127.0.0.1." } });
      }
    }
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, "localhost", "LOCALHOST"]) {
      expect((await raw("GET", "/api/session", { host })).status, host).toBe(200);
    }
  });

  it("refuses a request that names no Host at all", async () => {
    const { address } = await genba(fakeWith());
    const answer = await new Promise<string>((done, fail) => {
      const socket = connect(Number(new URL(address).port), "127.0.0.1", () => socket.write("GET /api/session HTTP/1.0\r\n\r\n"));
      let text = "";
      socket.on("data", (chunk) => (text += chunk.toString()));
      socket.on("end", () => done(text));
      socket.on("error", fail);
    });
    expect(answer).toMatch(/^HTTP\/1\.1 403 /);
    expect(answer).toContain('"code":"wrong_host"');
    expect(answer).not.toContain("token");
  });

  it("refuses a read that another site's page sends", async () => {
    const { raw, address } = await genba(fakeWith());
    const host = new URL(address).host;
    const refused: Record<string, string>[] = [
      { origin: "https://evil.example" },
      { origin: `http://localhost.evil.example:${new URL(address).port}` },
      { origin: "null" },
      { origin: `https://${host}` , "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      // Another port of this machine is another site: any program could be listening there.
      { origin: "http://127.0.0.1:1" },
    ];
    for (const headers of refused) {
      for (const path of ["/api/session", "/api/floor", "/api/events", "/api/telemetry", "/api/settings"]) {
        const answer = await raw("GET", path, headers);
        expect(answer.status, JSON.stringify(headers) + path).toBe(403);
        expect(answer.json.error.code).toBe("other_site");
        expect(answer.text).not.toContain("token");
      }
    }
    expect((await raw("GET", "/api/session", { origin: address, "sec-fetch-site": "same-origin" })).status).toBe(200);
    // Typed into the address bar: the browser says "none".
    expect((await raw("GET", "/api/session", { "sec-fetch-site": "none" })).status).toBe(200);
  });

  it("never tells a browser that another site may read it", async () => {
    const { raw, api } = await genba(fakeWith());
    const answers = [
      await raw("OPTIONS", "/api/lines", { origin: "https://evil.example", "access-control-request-method": "POST", "access-control-request-headers": "x-genba-token,content-type" }),
      await raw("GET", "/api/session", { origin: "https://evil.example" }),
      await api("GET", "/api/session"),
      await api("POST", "/api/stop-all"),
      await raw("GET", "/"),
    ];
    expect(answers[0].status).toBe(405);
    for (const answer of answers) {
      expect(Object.keys(answer.headers).filter((name) => name.startsWith("access-control-"))).toEqual([]);
      expect(answer.headers["x-content-type-options"]).toBe("nosniff");
      expect(answer.headers["x-frame-options"]).toBe("DENY");
      expect(answer.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(answer.headers["content-security-policy"]).toContain("script-src 'self'");
    }
  });
});

describe("writes", () => {
  const JSON_TYPE = { "content-type": "application/json" };

  it("needs this start's token", async () => {
    const { raw, api, server, engine } = await genba(fakeWith());
    writeLine(engine.ctx.dir, "a-line", shapeLine().text);
    engine.ctx.folder.refresh();
    const body = JSON.stringify({});
    const writes: [string, string][] = [
      ["POST", "/api/stop-all"],
      ["POST", "/api/lines"],
      ["PUT", "/api/lines/a-line/file"],
      ["DELETE", "/api/lines/a-line"],
      ["POST", "/api/lines/a-line/on"],
      ["POST", "/api/lines/a-line/pause"],
      ["POST", "/api/lines/a-line/send"],
      ["POST", "/api/lines/a-line/try"],
      ["PATCH", "/api/lines/a-line/limits"],
      ["POST", "/api/items/00000000-0000-4000-8000-000000000000/answer"],
      ["POST", "/api/session/key"],
      ["PUT", "/api/telemetry"],
      ["POST", "/api/telemetry/seen"],
    ];
    for (const [method, path] of writes) {
      const none = await raw(method, path, JSON_TYPE, body);
      expect(none.status, `${method} ${path}`).toBe(403);
      expect(none.json).toEqual({ error: { code: "no_token", sentence: "This page is from an earlier start of Genba. Load it again." } });
      const wrong = await raw(method, path, { ...JSON_TYPE, "x-genba-token": server.token.slice(0, -1) + (server.token.endsWith("A") ? "B" : "A") }, body);
      expect(wrong.status).toBe(403);
      // A token in the address or in the body is not a token.
      const elsewhere = await raw(method, `${path}?token=${server.token}`, JSON_TYPE, JSON.stringify({ token: server.token }));
      expect(elsewhere.status).toBe(403);
    }
    expect(existsSync(join(engine.ctx.dir, "lines", "a-line.yaml"))).toBe(true);
    expect((await api("POST", "/api/stop-all")).status).toBe(200);
  });

  it("gives each start a token of its own that cannot be guessed", async () => {
    const one = await genba(fakeWith());
    const two = await genba(fakeWith());
    expect(one.server.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(two.server.token).not.toBe(one.server.token);
    expect((await one.api("POST", "/api/stop-all", {}, { "x-genba-token": two.server.token })).status).toBe(403);
    // The page reads it here, and another site's page cannot read this answer.
    expect((await one.api("GET", "/api/session")).json.token).toBe(one.server.token);
    expect((await one.raw("GET", "/api/session", { origin: "https://evil.example" })).status).toBe(403);
  });

  it("needs to come from Genba's own page, even with the token", async () => {
    const { api } = await genba(fakeWith());
    const elsewhere: Record<string, string>[] = [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }];
    for (const headers of elsewhere) {
      const answer = await api("POST", "/api/stop-all", {}, headers);
      expect(answer.status).toBe(403);
      expect(answer.json.error.code).toBe("other_site");
    }
  });

  it("needs to be JSON, which a form on another site cannot send", async () => {
    const { raw, server } = await genba(fakeWith());
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", ""]) {
      const answer = await raw("POST", "/api/stop-all", { ...(type ? { "content-type": type } : {}), "x-genba-token": server.token }, "{}");
      expect(answer.status, type).toBe(415);
      expect(answer.json).toEqual({ error: { code: "not_json", sentence: "Send JSON." } });
    }
    const bad = await raw("POST", "/api/stop-all", { ...JSON_TYPE, "x-genba-token": server.token }, "[1, 2");
    expect(bad.status).toBe(400);
    const big = await raw("POST", "/api/stop-all", { ...JSON_TYPE, "x-genba-token": server.token }, JSON.stringify({ text: "x".repeat(1_100_000) }));
    expect(big.status).toBe(413);
  });
});

describe("the key", () => {
  it("is saved where the sensei command keeps it, for the person only, and is never given back", async () => {
    const fake = fakeWith();
    const home = tempDir("genba-test-home-");
    const { api, engine } = await genba(fake, { home });
    expect((await api("GET", "/api/session")).json.sign_in).toMatchObject({ state: "no_key", sentence: "Genba has no Sensei key yet. Save a key in Settings." });

    const bad = await api("POST", "/api/session/key", { key: "not a key" });
    expect(bad.status).toBe(400);
    expect(bad.json.error.sentence).toBe("That does not look like a Sensei key. A Sensei key starts with amfs_.");
    const wrong = "amfs_a_key_that_this_sensei_does_not_know_000000";
    const refused = await api("POST", "/api/session/key", { key: wrong });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toEqual({ code: "key_refused", sentence: "Sensei did not accept the key. Save a new key in Settings." });
    expect(refused.text).not.toContain(wrong);
    expect(existsSync(configFile(home))).toBe(false);
    const elsewhere = await api("POST", "/api/session/key", { key: FAKE_KEY, url: "http://evil.example" });
    expect(elsewhere.json.error.code).toBe("bad_url");

    const saved = await api("POST", "/api/session/key", { key: FAKE_KEY });
    expect(saved.status).toBe(200);
    expect(saved.json.sign_in).toMatchObject({ state: "ok", key_from: "sensei_command", sentence: "Signed in to Sensei as Ana Lima." });
    expect(saved.text).not.toContain(FAKE_KEY);

    const file = configFile(home);
    expect(file).toBe(join(home, ".config", "sensei", "config.json"));
    expect(JSON.parse(readFileSync(file, "utf8")).api_key).toBe(FAKE_KEY);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, ".config", "sensei")).mode & 0o077).toBe(0);
    expect(filesUnder(engine.ctx.dir).filter((one) => one.text.includes(FAKE_KEY))).toEqual([]);
    for (const path of ["/api/session", "/api/settings", "/api/abilities", "/api/telemetry"]) {
      expect((await api("GET", path)).text).not.toContain(FAKE_KEY);
    }
  });

  it("keeps what else the sensei command wrote in its file", async () => {
    const home = tempDir("genba-test-home-");
    mkdirSync(join(home, ".config", "sensei"), { recursive: true });
    writeFileSync(configFile(home), JSON.stringify({ url: "http://127.0.0.1:1", project: "kept" }));
    const { api } = await genba(fakeWith(), { home });
    expect((await api("POST", "/api/session/key", { key: FAKE_KEY })).status).toBe(200);
    expect(JSON.parse(readFileSync(configFile(home), "utf8"))).toEqual({ url: "http://127.0.0.1:1", project: "kept", api_key: FAKE_KEY });
  });
});

describe("text from an issue", () => {
  const NASTY = 'x"; rm -rf ~ #$(touch /tmp/genba-pwned)`id` <script>alert(1)</script> {{7*7}} ${process.env.HOME}';

  it("is only ever data: sent on as JSON and given back as JSON", async () => {
    const fake = fakeWith();
    fake.issue("acme/app", { number: 9, title: NASTY, body: NASTY, labels: ["bug", NASTY] });
    const { api, engine } = await genba(fake);
    writeLine(engine.ctx.dir, "a-line", shapeLine({ starts_when: { by_hand: true } }).text);
    engine.ctx.folder.refresh();
    const plan = await api("GET", "/api/lines/a-line/plan");
    expect((await api("POST", "/api/lines/a-line/on", { digest: plan.json.digest })).status).toBe(200);
    const sent = await api("POST", "/api/lines/a-line/send", { issue: 9 });
    expect(sent.status).toBe(200);
    expect(sent.json.item.title).toBe(NASTY);

    for (const path of ["/api/floor", "/api/items", `/api/items/${sent.json.item.id}`, "/api/needs-you", "/api/sources/" + encodeURIComponent((await api("GET", "/api/sources")).json.sources[0].id) + "/items"]) {
      const answer = await api("GET", path);
      expect(answer.status, path).toBe(200);
      // JSON, said to be JSON, and not to be guessed at: a browser never reads it as a page.
      expect(answer.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(answer.headers["x-content-type-options"]).toBe("nosniff");
      expect(JSON.stringify(answer.json)).toBe(answer.text);
    }
    expect((await api("GET", `/api/items/${sent.json.item.id}`)).json.title).toBe(NASTY);
    // What Sensei got is the text as it was, as a value of the input.
    const { run } = [...fake.world.runs.values()][0];
    expect((run.input as { issue: { title: string } }).issue.title).toBe(NASTY);
    expect(existsSync("/tmp/genba-pwned")).toBe(false);
  });

  it("is refused where a number is expected", async () => {
    const { api, engine } = await genba(fakeWith());
    writeLine(engine.ctx.dir, "a-line", shapeLine({ starts_when: { by_hand: true } }).text);
    engine.ctx.folder.refresh();
    for (const issue of ["9; rm -rf /", "$(id)", 1.5, -1, null, { number: 1 }, [1]]) {
      const answer = await api("POST", "/api/lines/a-line/send", { issue });
      expect(answer.status, JSON.stringify(issue)).toBeGreaterThanOrEqual(400);
      expect(answer.status).toBeLessThan(500);
    }
    expect((await api("POST", "/api/lines/a-line/try", { items: ["1; id"] })).json.error.code).toBe("bad_items");
  });

  it("can reach no command: only the command line starts a program to open the browser, and only a server's lines repository starts git", () => {
    const src = join(__dirname, "..", "src");
    const files = filesUnder(src).filter((file) => /\.(ts|tsx)$/.test(file.path));
    expect(files.length).toBeGreaterThan(40);
    const starts = files.filter((file) => /child_process|\bexecSync\b|\bexecFile\b/.test(file.text)).map((file) => relative(src, file.path));
    expect(starts).toEqual(["cli/main.ts", "lines/git.ts"]);
    const main = readFileSync(join(src, "cli", "main.ts"), "utf8");
    expect(main.match(/\bspawn\(/g)).toHaveLength(1);
    expect(main).not.toMatch(/shell:\s*true|\bexec\(/);
    // Git is started with a list of arguments and a time limit, never through a shell, and it is always the program git.
    const git = readFileSync(join(src, "lines", "git.ts"), "utf8");
    expect(git).not.toMatch(/shell:|\bexec\(|\bexecSync\(|\bspawn\(|\bspawnSync\(|\bfork\(/);
    expect(git.match(/\bexecFile(?:Sync)?\(/g)).toHaveLength(2);
    expect(git.match(/\bexecFile(?:Sync)?\("git", /g)).toHaveLength(2);
    // Each of the two is given its own small environment and a time limit.
    expect(git.match(/\{ (?:cwd: dir, )?env, timeout[,:]/g)).toHaveLength(2);
    for (const file of files) {
      expect(file.text, file.path).not.toMatch(/\beval\(|new Function\(|dangerouslySetInnerHTML|\.innerHTML\s*=|\bvm\./);
    }
  });
});

describe("paths", () => {
  it("serves nothing outside the built pages", async () => {
    const root = tempDir("genba-test-web-");
    const web = join(root, "web");
    mkdirSync(join(web, "assets"), { recursive: true });
    writeFileSync(join(web, "index.html"), "<!doctype html><title>Genba</title>");
    writeFileSync(join(web, "assets", "app.js"), "console.log(1)");
    writeFileSync(join(root, "secret.txt"), "outside the pages");
    writeFileSync(join(root, "web-secret.txt"), "beside the pages");
    const { raw } = await genba(fakeWith(), {}, web);

    expect((await raw("GET", "/")).text).toContain("<title>Genba</title>");
    expect((await raw("GET", "/assets/app.js")).headers["content-type"]).toBe("text/javascript; charset=utf-8");
    // The address of a page: the first page, which finds its own way.
    expect((await raw("GET", "/lines/issues-to-prs")).text).toContain("<title>Genba</title>");
    for (const path of [
      "/../secret.txt",
      "/..%2fsecret.txt",
      "/%2e%2e/secret.txt",
      "/%2e%2e%2fsecret.txt",
      "/assets/../../secret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/..%5csecret.txt",
      "/../web-secret.txt",
      "/%2e%2e/web-secret.txt",
      "//etc/passwd",
      "/%00/secret.txt",
      "/assets/%ZZ.js",
      "/assets/missing.js",
    ]) {
      const answer = await raw("GET", path);
      expect(answer.text, path).not.toContain("the pages");
      expect(answer.text).not.toContain("root:");
      expect([200, 404], path).toContain(answer.status);
      if (answer.status === 200) expect(answer.text).toContain("<title>Genba</title>");
    }
    expect((await raw("POST", "/")).status).toBe(405);
  });

  it("says so when the pages are not built", async () => {
    const { raw } = await genba(fakeWith());
    const answer = await raw("GET", "/");
    expect(answer.status).toBe(503);
    expect(answer.text).toBe("Genba is running, but its pages are not built. Run: npm run build\n");
  });

  it("keeps a line's file inside lines/", async () => {
    const { api, engine } = await genba(fakeWith());
    const dir = engine.ctx.dir;
    const text = shapeLine().text;
    for (const id of ["..%2Fevil", "..%2F..%2Fevil", "%2Ftmp%2Fevil", "a%2Fb", "..", ".", "evil.yaml", "Evil", "a%00b", "a%5Cb", "-a", "a".repeat(80)]) {
      // Refused as a bad name, as an address Genba does not have, or as a thing that address does not do.
      const put = await api("PUT", `/api/lines/${id}/file`, { text });
      expect([400, 404, 405], id).toContain(put.status);
      const get = await api("GET", `/api/lines/${id}/file`);
      expect([400, 404], id).toContain(get.status);
      expect([400, 404, 405], id).toContain((await api("DELETE", `/api/lines/${id}`)).status);
    }
    // A new line is made from a shape, and its file is named by Genba from the name given.
    const made = await api("POST", "/api/lines", { shape: "fix-it", name: "../../A good name/..", repo: "acme/app", starts_when: { by_hand: true } });
    expect(made.json.id).toBe("a-good-name");
    expect((await api("PUT", "/api/lines/a-good-name/file", { text })).status).toBe(200);
    const written = filesUnder(dir).map((file) => relative(dir, file.path)).filter((path) => !path.startsWith(".genba"));
    expect(written).toEqual([join("lines", "a-good-name.yaml")]);
    expect(existsSync(join(dir, "..", "evil.yaml"))).toBe(false);

    const folder = new LinesFolder(tempDir());
    for (const id of ["../evil", "/tmp/evil", "a/b", "..", "", "a\0b"]) {
      expect(() => folder.write(id, text), id).toThrowError(expect.objectContaining({ code: "bad_line_name" }));
      expect(() => folder.remove(id), id).toThrowError(expect.objectContaining({ code: "bad_line_name" }));
    }
  });

  it("does not follow a link in lines/", async () => {
    const dir = tempDir();
    const outside = join(tempDir(), "outside.yaml");
    writeFileSync(outside, shapeLine().text);
    mkdirSync(join(dir, "lines"));
    symlinkSync(outside, join(dir, "lines", "linked.yaml"));
    const { api } = await genba(fakeWith(), { dir });
    expect((await api("GET", "/api/floor")).json.items).toEqual([]);
    expect((await api("GET", "/api/lines/linked/file")).status).toBe(404);
    const files = (await api("GET", "/api/settings")).json.line_files;
    expect(files).toMatchObject([{ file: "lines/linked.yaml", name: null, problems: [{ line: null, sentence: "Genba reads plain files only, not links or folders." }] }]);
    // Saving under that name writes a plain file in lines/ and leaves what the link pointed at alone.
    const before = readFileSync(outside, "utf8");
    await api("PUT", "/api/lines/linked/file", { text: shapeLine({ name: "Changed" }).text });
    expect(readFileSync(outside, "utf8")).toBe(before);
  });
});

describe("what Genba says when it has a problem of its own", () => {
  it("is one sentence, with no stack trace", async () => {
    const started = await genba(fakeWith());
    started.engine.ctx.folder.all = () => {
      throw new Error("secret detail at /Users/someone/file.ts:12");
    };
    const answer = await started.api("GET", "/api/floor");
    expect(answer.status).toBe(500);
    expect(answer.json).toEqual({ error: { code: "genba_problem", sentence: "Genba had a problem of its own. Try again." } });
    expect(answer.text).not.toMatch(/secret detail|\.ts:|at /);
    expect(started.said.filter((line) => line.startsWith("problem"))).toEqual(["problem at GET /api/floor (Error)"]);
  });
});
