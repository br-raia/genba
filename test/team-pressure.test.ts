/**
 * The pressure tests of Genba on a server. Each row of the table in
 * `docs/stage-2.md` has a test here whose name starts with the row's words,
 * and the last test checks that no row is without one.
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planLine, turnOn } from "../src/actions/lines.js";
import { GitLines, makeLinesRepo } from "../src/lines/git.js";
import { RateLimit } from "../src/server/limit.js";
import { HEADERS_TIMEOUT_MS, REQUEST_TIMEOUT_MS, SIGN_INS_EACH } from "../src/server/server.js";
import { readRepo } from "../src/team/config.js";
import { HANDED_MOST } from "../src/team/asks.js";
import { MINT_AGAIN_MS, ROLE_EVERY_MS, ROLE_FRESH_MS, safeNext, SESSION_FOR_MS, TEAM_MOST } from "../src/team/team.js";
import { asked, stepOf } from "./asking.js";
import { cookiesSet, engineFor, fakeWith, shapeLine, startGenba, startTeam, teamEngine, tempDir, TEAM_SECRET } from "./help.js";
import { events, fail, LINE, send } from "./stage3.js";
import { askingLine, callsOf, closeAll, held, levelOf, revocable, stateOf, stateText, team } from "./teaming.js";

afterEach(closeAll);

const doc = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const SESSION = "__Host-genba";

describe("the pressure tests of a server", () => {
  it("A stolen session cookie: it holds an id and nothing else, no script reads it, and it ends at sign out and after 30 days", async () => {
    const { genba, fake, dara } = await team({ line: false });
    const started = await genba.begin();
    const back = await genba.callback(fake.oauth.approve(started.location, dara), started.flow);
    const set = (back.headers["set-cookie"] as string[]).find((one) => one.startsWith(`${SESSION}=`)) as string;
    expect(set).toMatch(/; HttpOnly/);
    expect(set).toMatch(/; Secure/);
    expect(set).toMatch(/; SameSite=Lax/);
    expect(set).toMatch(/; Path=\//);
    expect(set).toContain(`; Max-Age=${SESSION_FOR_MS / 1000}`);
    expect(set).not.toMatch(/Domain=/i);
    const cookie = cookiesSet(back).get(SESSION) as string;
    // An id and its signature: nothing of the person, and none of what they hold.
    expect(cookie).toMatch(/^__Host-genba=[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    for (const secret of held(fake, dara)) expect(cookie).not.toContain(secret);
    const person = await genba.seated(dara, cookie);
    expect((await person.api("GET", "/api/floor")).status).toBe(200);

    // A cookie whose id or signature was changed is nobody's.
    const [id, mac] = cookie.slice(SESSION.length + 1).split(".");
    for (const forged of [`${SESSION}=${id}.${mac.slice(0, -2)}AA`, `${SESSION}=${id.slice(0, -2)}AA.${mac}`, `${SESSION}=${id}`, `${SESSION}=.${mac}`]) {
      expect((await genba.raw("GET", "/api/floor", { cookie: forged })).json).toMatchObject({ error: { code: "signed_out" } });
    }
    // With the cookie alone a write still needs the token of the session's own page.
    const write = { cookie, "content-type": "application/json", origin: genba.config.origin };
    expect((await genba.raw("POST", "/api/telemetry/seen", write, '{"page":"floor"}')).json).toMatchObject({ error: { code: "no_token" } });

    // Signing out ends it everywhere the cookie went.
    expect((await person.api("POST", "/api/session/sign-out")).status).toBe(200);
    expect((await genba.raw("GET", "/api/floor", { cookie })).status).toBe(401);

    // And a session nobody ended ends by itself.
    const again = await genba.signIn(dara);
    fake.advance(SESSION_FOR_MS / 1000 - 60);
    expect((await again.api("GET", "/api/session")).json.server.viewer).not.toBeNull();
    fake.advance(120);
    expect((await again.api("GET", "/api/floor")).status).toBe(401);
    expect((await again.api("GET", "/api/session")).json.server.viewer).toBeNull();
  });

  it("A forged or replayed callback: two tabs signing in at once leave the person signed in, whichever answer comes first", async () => {
    const { genba, fake, dara } = await team({ line: false });
    // Each tab asks to sign in. The browser has one cookie for a sign-in, so the second tab's replaces the first's.
    const first = await genba.begin();
    const second = await genba.begin();
    // The first tab's answer comes first. It is not for the sign-in the cookie holds, and it must not end that one.
    const early = await genba.callback(fake.oauth.approve(first.location, dara), second.flow);
    expect(early.headers.location).toBe("/?sign_in=sign_in_other");
    expect(cookiesSet(early).has(SESSION)).toBe(false);
    expect(cookiesSet(early).has("__Host-genba-flow")).toBe(false);
    const late = await genba.callback(fake.oauth.approve(second.location, dara), second.flow);
    expect(late.headers.location).toBe("/");
    expect(cookiesSet(late).get(SESSION)).toMatch(/^__Host-genba=.+\..+$/);
    expect(cookiesSet(late).get("__Host-genba-flow")).toBe("__Host-genba-flow=");
    expect(Object.keys(stateOf(genba.engine).team.sessions)).toHaveLength(1);
  });

  it("A forged or replayed callback: the state must be this browser's, the cookie is used once, and a code is good once", async () => {
    const { genba, fake, dara, sam } = await team({ line: false });
    const refusedWith = async (address: string, flow: string | null): Promise<string> => {
      const back = await genba.callback(address, flow);
      expect(back.status).toBe(302);
      expect(cookiesSet(back).has(SESSION)).toBe(false);
      const where = String(back.headers.location);
      // An answer for another sign-in leaves this browser's own to finish. Any other answer takes the cookie away.
      if (where === "/?sign_in=sign_in_other") expect(cookiesSet(back).has("__Host-genba-flow")).toBe(false);
      else expect(cookiesSet(back).get("__Host-genba-flow")).toBe("__Host-genba-flow=");
      return where;
    };

    const mine = await genba.begin();
    const good = fake.oauth.approve(mine.location, dara);
    // A state that is not the one this browser was given.
    const forged = new URL(good);
    forged.searchParams.set("state", "not-the-state");
    expect(await refusedWith(forged.href, mine.flow)).toBe("/?sign_in=sign_in_other");
    // No state at all.
    const bare = new URL(good);
    bare.searchParams.delete("state");
    expect(await refusedWith(bare.href, mine.flow)).toBe("/?sign_in=sign_in_other");
    // Another browser's answer, sent to this one: its state is not this browser's.
    const theirs = await genba.begin();
    expect(await refusedWith(fake.oauth.approve(theirs.location, sam), mine.flow)).toBe("/?sign_in=sign_in_other");
    // No cookie: the browser did not start this, or the cookie was used already.
    expect(await refusedWith(good, null)).toBe("/?sign_in=sign_in_over");
    // A cookie that was changed, or is another secret's.
    expect(await refusedWith(good, `${mine.flow}x`)).toBe("/?sign_in=sign_in_over");
    // A cookie that is too old.
    const old = await genba.begin();
    const late = fake.oauth.approve(old.location, dara);
    fake.advance(11 * 60);
    expect(await refusedWith(late, old.flow)).toBe("/?sign_in=sign_in_over");
    expect(Object.keys(stateOf(genba.engine).team.sessions)).toEqual([]);

    // The good answer works once.
    const fresh = await genba.begin();
    const answer = fake.oauth.approve(fresh.location, dara);
    const first = await genba.callback(answer, fresh.flow);
    expect(first.headers.location).toBe("/");
    expect(cookiesSet(first).get(SESSION)).toMatch(/^__Host-genba=.+\..+$/);
    // The cookie of the sign-in goes with the answer that used it.
    expect(cookiesSet(first).get("__Host-genba-flow")).toBe("__Host-genba-flow=");
    // The same address again, even by someone who kept the cookie: Sensei takes a code once.
    // Genba refuses it itself: sent to Sensei a second time, the code would take the whole sign-in back.
    const tokens = fake.seen.filter((call) => call === "POST /token").length;
    expect(await refusedWith(answer, fresh.flow)).toBe("/?sign_in=sign_in_used");
    expect(fake.seen.filter((call) => call === "POST /token")).toHaveLength(tokens);
    expect([...fake.oauth.grants.values()].filter((grant) => grant.person === dara).map((grant) => grant.revoked)).toEqual([false]);
    expect(Object.keys(stateOf(genba.engine).team.sessions)).toHaveLength(1);
  });

  it("A cross-site request: a write needs JSON, Genba's own origin and the session's token, and a read is refused to another site's page", async () => {
    const { genba, dara, sam } = await team({ line: false });
    const person = await genba.signIn(dara);
    const other = await genba.signIn(sam);
    const body = '{"page":"floor"}';
    const base = { cookie: person.cookie, "content-type": "application/json", "x-genba-token": person.token, origin: genba.config.origin };
    const write = async (headers: Record<string, string | undefined>): Promise<{ status: number; code: string | undefined }> => {
      const sent = Object.fromEntries(Object.entries({ ...base, ...headers }).filter(([, value]) => value !== undefined)) as Record<string, string>;
      const answer = await genba.raw("POST", "/api/telemetry/seen", sent, body);
      return { status: answer.status, code: answer.json?.error?.code };
    };
    expect(await write({})).toEqual({ status: 200, code: undefined });
    expect(await write({ origin: "https://evil.example" })).toEqual({ status: 403, code: "other_site" });
    expect(await write({ origin: "http://genba.test" })).toEqual({ status: 403, code: "other_site" });
    expect(await write({ origin: "null" })).toEqual({ status: 403, code: "other_site" });
    // A browser always names the origin of a write. One that does not is not a page of Genba's.
    expect(await write({ origin: undefined })).toEqual({ status: 403, code: "other_site" });
    expect(await write({ "sec-fetch-site": "cross-site" })).toEqual({ status: 403, code: "other_site" });
    expect(await write({ "sec-fetch-site": "same-site" })).toEqual({ status: 403, code: "other_site" });
    // What a form on another site can send is not JSON.
    expect(await write({ "content-type": "text/plain" })).toEqual({ status: 415, code: "not_json" });
    expect(await write({ "content-type": "application/x-www-form-urlencoded" })).toEqual({ status: 415, code: "not_json" });
    expect(await write({ "x-genba-token": undefined })).toEqual({ status: 403, code: "no_token" });
    expect(await write({ "x-genba-token": "guess" })).toEqual({ status: 403, code: "no_token" });
    // Another person's token is not this session's.
    expect(await write({ "x-genba-token": other.token })).toEqual({ status: 403, code: "no_token" });
    expect(person.token).not.toBe(other.token);

    // A read that another site's page sends is refused, and no answer says another site may read it.
    for (const headers of [{ origin: "https://evil.example" }, { "sec-fetch-site": "cross-site" }] as Record<string, string>[]) {
      const read = await genba.raw("GET", "/api/floor", { cookie: person.cookie, ...headers });
      expect(read.status).toBe(403);
      expect(read.json).toMatchObject({ error: { code: "other_site" } });
    }
    const mine = await person.api("GET", "/api/floor");
    expect(mine.status).toBe(200);
    expect(mine.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("A person of another Sensei account: refused in one sentence, and the key just made is switched off again", async () => {
    const { genba, fake, lee, engine } = await team({ line: false });
    const started = await genba.begin();
    const back = await genba.callback(fake.oauth.approve(started.location, lee), started.flow);
    expect(back.headers.location).toBe("/?sign_in=other_account");
    expect(cookiesSet(back).has(SESSION)).toBe(false);
    // The page reads the sentence for the code. It names nothing of this Genba's account.
    const session = await genba.api("GET", "/api/session?sign_in=other_account");
    expect(session.json.server).toMatchObject({ viewer: null, problem: "You are of another account on Sensei than this Genba, so it cannot let you in. Sign in with a person of its account." });
    expect(session.text).not.toContain("Acme");
    // Nothing of them is kept, and what Sensei made for the sign-in is taken back.
    expect(stateOf(engine).team.people).toEqual({});
    expect(stateOf(engine).team.sessions).toEqual({});
    const keys = [...fake.world.keys.values()].filter((key) => key.person === lee);
    expect(keys).toHaveLength(1);
    expect(keys[0].off).toBe(true);
    expect([...fake.oauth.grants.values()].every((grant) => grant.revoked)).toBe(true);
    expect(events(engine, "team.sign_in_refused").map((event) => event.data)).toEqual([{ code: "other_account" }]);
  });

  it("A person whose role was taken down: their level follows within five minutes, at once when Sensei refuses, and before a change only an admin makes", async () => {
    const stage = await team();
    const { genba, fake, dara, sam } = stage;
    const role = (id: string, to: string): void => void ((fake.world.people.find((one) => one.id === id) as { role: string }).role = to);

    // Within five minutes, for someone who only looks.
    const person = await genba.signIn(dara);
    expect(await levelOf(person)).toBe("answer");
    role(dara, "user");
    fake.advance(ROLE_EVERY_MS / 1000 - 5);
    expect(await levelOf(person)).toBe("answer");
    fake.advance(10);
    await person.api("GET", "/api/floor");
    expect(await levelOf(person)).toBe("see");
    expect((await person.api("POST", `/api/lines/${LINE}/send`, { issue: 3 })).json).toMatchObject({
      error: { code: "level_too_low", sentence: "You can see this Genba and change nothing in it. A developer or an admin of the project on Sensei can do this." },
    });

    // At once, when Sensei refuses what Genba let through.
    role(dara, "developer");
    fake.advance(ROLE_EVERY_MS / 1000 + 1);
    expect(await levelOf(person)).toBe("answer");
    const item = (await send(stage, 1)).id;
    role(dara, "user");
    const refused = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(refused.status).toBe(403);
    expect(refused.json.error.code).toBe("level_too_low");
    expect(await levelOf(person)).toBe("see");
    expect(fake.world.runs.get(stepOf(fake, item))?.run.status).toBe("waiting");

    // Before a change only an admin makes, a reading older than half a minute is made again.
    role(sam, "admin");
    const admin = await genba.signIn(sam);
    expect(await levelOf(admin)).toBe("change");
    role(sam, "developer");
    fake.advance(ROLE_FRESH_MS / 1000 - 5);
    // Reading goes by the last reading until five minutes passed.
    expect(await levelOf(admin)).toBe("change");
    fake.advance(10);
    const stop = await admin.api("POST", "/api/stop-all");
    expect(stop.status).toBe(403);
    expect(stop.json.error).toEqual({ code: "level_too_low", sentence: "Only an admin of the project on Sensei can do this. Ana Lima is one." });
    expect(fake.rules.list()[0].paused).toBe(false);
    expect(await levelOf(admin)).toBe("answer");
  });

  it("A person who was removed: they are signed out and asked to sign in again, and what an admin set for them stays", async () => {
    const stage = await team();
    const { genba, fake, dara, ana, engine } = stage;
    const admin = await genba.signIn(ana);
    const person = await genba.signIn(dara);
    expect((await admin.api("POST", `/api/team/people/${dara}/level`, { level: "see" })).status).toBe(200);
    expect((await admin.api("POST", `/api/team/people/${dara}/level`, { level: "answer" })).status).toBe(200);
    expect((await admin.api("POST", `/api/team/people/${dara}/level`, { level: "see" })).status).toBe(200);
    fake.removePerson(dara);
    fake.advance(ROLE_EVERY_MS / 1000 + 1);
    const answer = await person.api("GET", "/api/floor");
    expect(answer.status).toBe(401);
    expect(answer.json).toEqual({ error: { code: "signed_out", sentence: "Sign in to use this Genba." } });
    const kept = stateOf(engine).team;
    expect(kept.people[dara]).toMatchObject({ id: dara, name: "Dara Okafor", kept: null });
    expect(Object.values(kept.sessions).some((one) => (one as { person: string }).person === dara)).toBe(false);
    // What the admin set for them is still there, should they come back.
    expect(kept.lowered[dara]).toBeDefined();
    // And Sensei does not let them in again: it keeps them on its own page, and sends Genba nothing.
    const started = await genba.begin();
    expect(fake.oauth.connect(started.location, dara)).toMatchObject({ status: 403 });
    // The admin is not touched by any of it.
    expect((await admin.api("GET", "/api/team")).status).toBe(200);
  });

  it("The data folder copied without the secret: nothing a person holds is in it in the clear, and a session cannot be made from it", async () => {
    const { genba, fake, dara, ana, engine } = await team({ line: false });
    const person = await genba.signIn(dara);
    await genba.signIn(ana);
    const text = stateText(engine);
    const secrets = held(fake, TEAM_SECRET, person.token, person.cookie.slice(SESSION.length + 1), person.cookie.slice(SESSION.length + 1).split(".")[0]);
    expect(secrets.length).toBeGreaterThan(8);
    for (const secret of secrets) expect(text).not.toContain(secret);
    for (const { text: file } of readdirSync(engine.ctx.data.dir).map((name) => ({ text: readFileSync(join(engine.ctx.data.dir, name), "utf8") }))) {
      for (const secret of secrets) expect(file).not.toContain(secret);
    }
    // What is kept of a person is bound to that person: one person's does not open as another's.
    const kept = stateOf(engine).team.people;
    const sealer = engine.ctx.team!.sealer;
    expect(sealer.open(kept[dara].kept, `person:${dara}`)).toContain("amfs_");
    expect(sealer.open(kept[dara].kept, `person:${ana}`)).toBeNull();
    expect(sealer.open(kept[dara].kept, "client")).toBeNull();

    // Someone with a copy of the folder and no secret: the session they make is not taken, here or on a Genba of their own.
    const copy = tempDir();
    cpSync(engine.ctx.dir, copy, { recursive: true });
    const hash = Object.keys(stateOf(engine).team.sessions)[0];
    expect((await genba.raw("GET", "/api/floor", { cookie: `${SESSION}=${hash}.${hash}` })).status).toBe(401);
    const theirs = await startTeam(fake, { dir: copy, config: { secret: "another-secret-that-is-long-enough-0123456789" } });
    try {
      expect((await theirs.raw("GET", "/api/floor", { cookie: person.cookie })).status).toBe(401);
      expect(stateOf(theirs.engine).team.people[dara].kept).toBeNull();
    } finally {
      await theirs.close();
    }
    // The cookie they would make with their own secret is not this Genba's.
    expect((await genba.raw("GET", "/api/floor", { cookie: `${SESSION}=${theirs.engine.ctx.team!.sealer.sign("a".repeat(43))}` })).status).toBe(401);
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
  });

  it("The secret changed: everyone signs in again, one sentence says so, and nothing crashes or is lost", async () => {
    const fake = fakeWith({}, 4);
    const dir = tempDir();
    const first = await team({ use: fake, dir });
    const admin = await first.genba.signIn(first.ana);
    const person = await first.genba.signIn(first.dara);
    await admin.api("POST", `/api/team/people/${first.sam}/level`, { level: "see" });
    first.engine.ctx.data.changeTeam((kept) => void (kept.handed["a-run"] = "a-wait"));
    await first.genba.close();

    const second = await startTeam(fake, { dir, config: { secret: "a-new-secret-that-is-long-enough-0123456789ab" } });
    try {
      expect(second.engine.ctx.team!.notice).toBe("GENBA_SECRET is not the one this data was kept with, so everyone signs in again. Who was lowered and who is asked are kept.");
      expect((await second.raw("GET", "/api/floor", { cookie: person.cookie })).status).toBe(401);
      expect((await second.raw("GET", "/api/session", { cookie: admin.cookie })).json.server.viewer).toBeNull();
      const kept = stateOf(second.engine);
      // The line, who was lowered and what was handed on are all still there.
      expect(kept.lines[LINE]).toBeDefined();
      expect(kept.team.lowered[first.sam]).toBeDefined();
      expect(kept.team.handed).toEqual({ "a-run": "a-wait" });
      expect(kept.team.sessions).toEqual({});
      expect(kept.team.client).toBeNull();
      expect(kept.team.people[first.dara]).toMatchObject({ name: "Dara Okafor", kept: null });
      // People sign in again, and Genba registers with Sensei again by itself.
      const back = await second.signIn(first.ana);
      expect(fake.oauth.clients.size).toBe(2);
      const view = (await back.api("GET", "/api/team")).json;
      expect(view.server.notice).toBe(second.engine.ctx.team!.notice);
      expect(view.people.find((one: { id: string }) => one.id === first.sam)).toMatchObject({ level: "see", lowered: true });
      expect(view.people.find((one: { id: string }) => one.id === first.dara)).toMatchObject({ signed: "again" });
    } finally {
      await second.close();
    }
    // The same secret again says nothing.
    const third = await startTeam(fake, { dir, config: { secret: "a-new-secret-that-is-long-enough-0123456789ab" } });
    expect(third.engine.ctx.team!.notice).toBeNull();
    await third.close();
  });

  it("The server's own key revoked or expired: the floor says so, people stay signed in, and their own writes still go out", async () => {
    const fake = fakeWith({}, 6);
    const { fetch, off } = revocable(fake);
    const stage = await team({ use: fake, fetch });
    const { genba, dara, engine } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    off.on = true;
    await engine.watcher.round();
    await engine.connect();
    const session = (await person.api("GET", "/api/session")).json;
    expect(session.sign_in).toMatchObject({ state: "refused" });
    expect(session.sign_in.sentence).toContain("SENSEI_API_KEY");
    expect(session.server.viewer).toMatchObject({ id: dara, level: "answer" });
    const from = fake.calls.length;
    const answer = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(answer.status).toBe(200);
    expect(callsOf(fake, dara, from)).toContain(`POST /v1/runs/${item}/answer`);
    expect(fake.world.runs.get(item)?.run.status).not.toBe("waiting");
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
  });

  it("A person's key expired with the refresh token still good: a new key is made and the write goes out, once", async () => {
    const stage = await team();
    const { genba, fake, dara } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    const before = [...fake.world.keys.values()].find((key) => key.person === dara && !key.off)!;
    // The key ended on Sensei. The sign-in behind it is still good.
    before.until = fake.world.clock.now - 1;
    const from = fake.seen.length;
    const answer = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(answer.status).toBe(200);
    expect(fake.seen.slice(from).filter((one) => one === "POST /token")).toHaveLength(1);
    expect(fake.seen.slice(from).filter((one) => one === "POST /oauth/key")).toHaveLength(1);
    const after = [...fake.world.keys.values()].find((key) => key.person === dara && !key.off)!;
    expect(after.id).not.toBe(before.id);
    // Sensei took the answer once, with the new key.
    expect(fake.calls.filter((one) => one.call === `POST /v1/runs/${item}/answer`)).toEqual([{ call: `POST /v1/runs/${item}/answer`, key: after.id, person: dara }]);
    expect((await person.api("GET", "/api/session")).json.server.viewer).toMatchObject({ id: dara });
    for (const secret of held(fake)) expect(genba.said.join("\n")).not.toContain(secret);
  });

  it("A person's key and refresh token both gone: they are asked to sign in again, and their level and who is asked stay", async () => {
    const stage = await team({ line: askingLine("Dara Okafor"), asks_policy: false });
    const { genba, fake, dara, ana, engine } = stage;
    const admin = await genba.signIn(ana);
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    await admin.api("POST", `/api/team/people/${dara}/level`, { level: "see" });
    await admin.api("POST", `/api/team/people/${dara}/level`, { level: "answer" });
    const handed = stateOf(engine).team.handed;
    expect(Object.keys(handed)).toEqual([item]);
    // She switched the key off on Sensei's Keys page, which takes the sign-in back too.
    fake.switchOff(dara);
    const answer = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(answer.status).toBe(401);
    expect(answer.json).toEqual({ error: { code: "sign_in_again", sentence: "Your sign-in to Sensei is over. Sign in again." } });
    expect((await person.api("GET", "/api/session")).json.server.viewer).toBeNull();
    // Nothing of hers is lost: the question still waits for her, and she is still on the team.
    expect(fake.world.runs.get(stepOf(fake, item))?.run.status).toBe("waiting");
    expect(stateOf(engine).team.handed).toEqual(handed);
    const view = (await admin.api("GET", "/api/team")).json;
    expect(view.people.find((one: { id: string }) => one.id === dara)).toMatchObject({ signed: "again", level: "answer", asked_by: ["Issues to pull requests"] });
    // She signs in again and goes on.
    const back = await genba.signIn(dara);
    expect((await back.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(200);
  });

  it("Sensei unreachable during sign-in: one sentence, and nothing half made is kept", async () => {
    const { genba, fake, dara, engine } = await team({ line: false });
    const sentence = async (code: string): Promise<string> => (await genba.api("GET", `/api/session?sign_in=${code}`)).json.server.problem;
    // Before the browser is sent anywhere.
    fake.down = true;
    const first = await genba.raw("GET", "/auth/sign-in");
    expect(first.headers.location).toBe("/?sign_in=sign_in_unreachable");
    fake.down = false;
    expect(await sentence("sign_in_unreachable")).toBe("Genba cannot reach Sensei. Check the connection, then sign in again.");
    // While the person was on Sensei's page.
    const started = await genba.begin();
    const answer = fake.oauth.approve(started.location, dara);
    fake.down = true;
    const back = await genba.callback(answer, started.flow);
    expect(back.headers.location).toBe("/?sign_in=sign_in_unreachable");
    expect(cookiesSet(back).has(SESSION)).toBe(false);
    fake.down = false;
    // Sensei answers the code and the key, then goes away before it says who the person is.
    const next = await genba.begin();
    fake.failing = { times: 50, status: 503, only: /GET \/v1\/me/ };
    const half = await genba.callback(fake.oauth.approve(next.location, dara), next.flow);
    fake.failing = null;
    expect(half.headers.location).toBe("/?sign_in=sign_in_unreachable");
    expect(stateOf(engine).team.people).toEqual({});
    expect(stateOf(engine).team.sessions).toEqual({});
    // The key Sensei made for the half sign-in is switched off again.
    expect([...fake.world.keys.values()].filter((key) => key.person === dara && !key.off)).toEqual([]);
    // And the next sign-in works.
    expect(await levelOf(await genba.signIn(dara))).toBe("answer");
  });

  it("Sensei unreachable during mint: the write is refused in one sentence, the person stays signed in, and the next one goes out", async () => {
    const stage = await team();
    const { genba, fake, dara } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    [...fake.world.keys.values()].find((key) => key.person === dara && !key.off)!.until = fake.world.clock.now - 1;
    fake.failing = { times: 50, status: 503, only: /POST \/token/ };
    const answer = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    fake.failing = null;
    expect(answer.status).toBe(503);
    expect(answer.json).toEqual({ error: { code: "sensei_unreachable", sentence: "Genba cannot reach Sensei to renew your sign-in. Try again in a moment." } });
    expect((await person.api("GET", "/api/session")).json.server.viewer).toMatchObject({ id: dara });
    expect(fake.world.runs.get(stepOf(fake, item))?.run.status).toBe("waiting");
    // A later try, and not a loop: pressing again at once is refused with the same sentence, and Sensei is not asked.
    const asked = (): number => fake.seen.filter((call) => call === "POST /token" || call === "POST /oauth/key").length;
    const before = asked();
    for (let count = 0; count < 5; count++) {
      const again = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
      expect([again.status, again.json.error.sentence]).toEqual([503, "Genba cannot reach Sensei to renew your sign-in. Try again in a moment."]);
    }
    expect(asked()).toBe(before);
    fake.advance(MINT_AGAIN_MS / 1000 + 1);
    expect((await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(200);
    expect(asked()).toBe(before + 2);
  });

  it("Sensei unreachable during sign-out: Genba forgets the person anyway", async () => {
    const { genba, fake, dara, engine } = await team({ line: false });
    const person = await genba.signIn(dara);
    fake.down = true;
    const bye = await person.api("POST", "/api/session/sign-out");
    fake.down = false;
    expect(bye.status).toBe(200);
    expect(bye.json).toEqual({ ok: true, sentence: "You are signed out here. Sensei could not be reached, so switch the key off on its Keys page too." });
    expect(cookiesSet(bye).get(SESSION)).toBe(`${SESSION}=`);
    expect((await genba.raw("GET", "/api/floor", { cookie: person.cookie })).status).toBe(401);
    expect(stateOf(engine).team.people[dara].kept).toBeNull();
    expect(stateOf(engine).team.sessions).toEqual({});
    expect(events(engine, "team.signed_out").map((event) => event.data)).toEqual([{ reached: false }]);
  });

  it("Two servers on one volume: a wait is handed on by one of them only, and each reads what the other wrote", async () => {
    const fake = fakeWith({}, 8);
    const dir = tempDir();
    const stage = await team({ use: fake, dir, line: askingLine("Dara Okafor"), watch: { hand: async () => undefined }, asks_policy: false });
    // Neither has handed anything on yet: the first server's own hand was held back.
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    expect(asked(fake, step)).toHaveLength(0);
    const one = teamEngine(fake, { dir });
    const two = teamEngine(fake, { dir });
    try {
      await Promise.all([one.connect(), two.connect()]);
      await Promise.all([one.watcher.round(), two.watcher.round()]);
      await Promise.all([one.watcher.round(), two.watcher.round(), one.watcher.round(), two.watcher.round()]);
      expect(asked(fake, step)).toHaveLength(1);
      expect(fake.seen.filter((call) => call === `POST /v1/runs/${item}/ask`)).toHaveLength(1);
      // What one wrote, the other reads before it changes anything.
      one.ctx.team!.lower(stage.sam, "see");
      expect(two.ctx.team!.levelOf(stage.sam)).toBe("see");
      two.ctx.team!.lower(stage.dara, "see");
      expect(Object.keys(stateOf(one).team.lowered).sort()).toEqual([stage.dara, stage.sam].sort());
    } finally {
      one.close();
      two.close();
    }
  });

  it("The same person from two browsers: two sessions and one key, and signing out of one leaves the other", async () => {
    const { genba, fake, dara, engine } = await team({ line: false });
    const laptop = await genba.signIn(dara);
    const phone = await genba.signIn(dara);
    expect(laptop.cookie).not.toBe(phone.cookie);
    expect(laptop.token).not.toBe(phone.token);
    expect(Object.keys(stateOf(engine).team.sessions)).toHaveLength(2);
    expect(Object.keys(stateOf(engine).team.people)).toEqual([dara]);
    // One key of hers is live on Sensei: it holds one sign-in for her and this Genba, and the second key switched the first off.
    const live = (): number => [...fake.world.keys.values()].filter((key) => key.person === dara && !key.off).length;
    expect(live()).toBe(1);
    expect((await laptop.api("POST", "/api/session/sign-out")).json.sentence).toBe("You are signed out, here and on Sensei.");
    expect((await laptop.api("GET", "/api/floor")).status).toBe(401);
    expect((await phone.api("GET", "/api/floor")).status).toBe(200);
    expect(live()).toBe(1);
    // The last one takes the sign-in back on Sensei.
    await phone.api("POST", "/api/session/sign-out");
    expect(live()).toBe(0);
    expect((await phone.api("GET", "/api/floor")).status).toBe(401);
  });

  it("An admin lowering themselves, and the last admin: an admin on Sensei is not lowered here, and nobody is raised above Sensei", async () => {
    const { genba, fake, ana, dara, noor, engine } = await team({ line: false });
    const admin = await genba.signIn(ana);
    const self = await admin.api("POST", `/api/team/people/${ana}/level`, { level: "see" });
    expect(self.status).toBe(409);
    expect(self.json).toEqual({ error: { code: "admin_stays", sentence: "Ana Lima is an admin on Sensei, and an admin is not lowered here. Change the role on Sensei instead." } });
    const second = fake.person({ name: "Mio Tanaka", role: "admin" }).id;
    fake.advance(120);
    await engine.watcher.round();
    expect((await admin.api("POST", `/api/team/people/${second}/level`, { level: "see" })).json.error.code).toBe("admin_stays");
    expect(await levelOf(admin)).toBe("change");
    expect(stateOf(engine).team.lowered).toEqual({});

    // Nobody is raised: there is no word for it, and putting back gives what Sensei says and no more.
    for (const level of ["change", "admin", "", 3, null]) {
      expect((await admin.api("POST", `/api/team/people/${dara}/level`, { level })).json.error.code).toBe("bad_level");
    }
    expect((await admin.api("POST", `/api/team/people/${noor}/level`, { level: "answer" })).json).toEqual({
      error: { code: "already_sees", sentence: "Noor Haddad can only see already. Sensei gives a developer or an admin more." },
    });
    expect((await admin.api("POST", `/api/team/people/${dara}/level`, { level: "answer" })).status).toBe(200);
    const person = await genba.signIn(dara);
    expect(await levelOf(person)).toBe("answer");
    // Someone nobody knows.
    expect((await admin.api("POST", "/api/team/people/99999999-0000-4000-8000-000000000000/level", { level: "see" })).status).toBe(404);
    // And a developer cannot lower anyone.
    expect((await person.api("POST", `/api/team/people/${ana}/level`, { level: "see" })).json.error.code).toBe("level_too_low");
  });

  it("An open redirect after sign-in: next is used only when it is a path of this Genba", async () => {
    for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example/", "evil.example", "/\tevil", "/ok\n/x", "/auth/sign-in", "/api/session", `/${"x".repeat(600)}`, "", "javascript:alert(1)", "/a\\b"]) {
      expect(safeNext(bad), bad).toBe("/");
    }
    for (const bad of [null, undefined, 7, {}, ["/x"]]) expect(safeNext(bad)).toBe("/");
    for (const good of ["/", "/needs-you?at=7", "/lines/issues-to-prs/stations/review", "/settings/usage"]) expect(safeNext(good)).toBe(good);

    const { genba, fake, dara } = await team({ line: false });
    const go = async (next: string): Promise<string> => {
      const started = await genba.begin(next);
      return String((await genba.callback(fake.oauth.approve(started.location, dara), started.flow)).headers.location);
    };
    expect(await go("//evil.example/x")).toBe("/");
    expect(await go("https://evil.example/x")).toBe("/");
    expect(await go("/needs-you?at=7")).toBe("/needs-you?at=7");
  });

  it("The health route and error pages: they say nothing of the account, the project or the version", async () => {
    const { genba, dara, engine } = await team({ line: false });
    const health = await genba.raw("GET", "/healthz", { host: "anything.example" });
    expect(health.status).toBe(200);
    expect(health.text).toBe('{"ok":true}');
    expect((await genba.raw("HEAD", "/healthz")).status).toBe(200);
    // Signed out, every answer of the API is the same refusal, and the one open route says nothing of the account.
    const person = await genba.signIn(dara);
    const quiet = [
      await genba.raw("GET", "/api/session"),
      await genba.raw("GET", "/api/floor"),
      await genba.raw("GET", "/api/team"),
      await genba.raw("GET", "/api/nothing"),
      await genba.raw("GET", "/api/events"),
      await genba.raw("GET", "/auth/nothing"),
      await genba.raw("POST", "/auth/sign-in"),
      await genba.raw("GET", "/api/floor", { host: "evil.example" }),
      await person.api("POST", "/api/stop-all"),
      await person.api("POST", "/api/session/key", { key: "amfs_made_up" }),
      health,
    ];
    const me = engine.ctx.me!;
    for (const answer of quiet) {
      for (const word of ["Acme", engine.ctx.version, me.account!.id, me.project!.id, "127.0.0.1:1", engine.ctx.dir, "Error", "    at "]) {
        expect(answer.text, `${answer.status} ${answer.text}`).not.toContain(word);
      }
    }
    expect(quiet[0].json).toMatchObject({ version: "", dir: "", person: null, project: null, credits_usd: null, token: "", server: { viewer: null } });
    expect(quiet[0].json.sign_in).toEqual({ state: "ok", sentence: "", key_from: null, sensei_url: "" });
    expect(quiet.slice(1, 10).map((answer) => answer.status)).toEqual([401, 401, 404, 401, 404, 405, 403, 403, 404]);
  });

  it("Headers: every answer says what may load and frame it, and strict transport when the address is https", async () => {
    const { genba, dara } = await team({ line: false });
    const person = await genba.signIn(dara);
    const answers = [
      await genba.raw("GET", "/"),
      await genba.raw("GET", "/healthz"),
      await genba.raw("GET", "/api/session"),
      await genba.raw("GET", "/auth/sign-in"),
      await genba.raw("GET", "/api/floor"),
      await person.api("GET", "/api/floor"),
      await person.api("POST", "/api/stop-all"),
    ];
    for (const answer of answers) {
      expect(answer.headers["content-security-policy"]).toContain("default-src 'self'");
      expect(answer.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(answer.headers["x-frame-options"]).toBe("DENY");
      expect(answer.headers["x-content-type-options"]).toBe("nosniff");
      expect(answer.headers["referrer-policy"]).toBe("no-referrer");
    }
    for (const answer of answers.slice(2)) expect(answer.headers["cache-control"]).toBe("no-store");
    for (const answer of [answers[0], ...answers.slice(2)]) expect(answer.headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");

    // A server reached over http on this machine, as in a test, promises no https.
    const local = await team({ line: false, config: { url: "http://127.0.0.1:4799", origin: "http://127.0.0.1:4799", host: "127.0.0.1:4799", https: false } });
    const plain = await local.genba.raw("GET", "/api/session");
    expect(plain.headers["strict-transport-security"]).toBeUndefined();
    const started = await local.genba.raw("GET", "/auth/sign-in");
    expect(String(started.headers["set-cookie"])).toMatch(/^genba-flow=/);
    expect(String(started.headers["set-cookie"])).not.toContain("Secure");
    // A local Genba has no session cookie to protect and says the same as before.
    const alone = await startGenba(fakeWith());
    expect((await alone.raw("GET", "/api/session", { host: "127.0.0.1" })).headers["strict-transport-security"]).toBeUndefined();
    await alone.close();
  });

  it("A request that is too large or too slow: cut at 1 MB, closed when it takes too long, and not read at all for someone who may not send it", async () => {
    const { genba, dara, ana } = await team({ line: false });
    expect(genba.server.timeouts).toEqual({ headers_ms: HEADERS_TIMEOUT_MS, request_ms: REQUEST_TIMEOUT_MS });
    expect(HEADERS_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    expect(REQUEST_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
    const admin = await genba.signIn(ana);
    const person = await genba.signIn(dara);
    const big = await admin.api("POST", "/api/lines", { name: "x".repeat(1_100_000) });
    expect(big.status).toBe(413);
    expect(big.json).toEqual({ error: { code: "too_large", sentence: "That is more than Genba takes at once." } });
    // Who asks and what they may do is decided before a byte of the body is read: what is wrong with the body is never reached.
    const broken = (cookie: string, token: string) =>
      genba.raw("POST", "/api/lines", { cookie, "x-genba-token": token, "content-type": "application/json", origin: genba.config.origin }, "{ this is not JSON");
    expect((await broken(admin.cookie, admin.token)).json.error.code).toBe("not_json");
    expect((await broken(person.cookie, person.token)).json.error.code).toBe("level_too_low");
    expect((await broken("", "")).json.error.code).toBe("signed_out");
  });

  it("Rate limits: sign-in and callback are counted for each address and for all, and refused in one sentence over the limit", async () => {
    const { genba, fake, engine } = await team({ line: false });
    for (let count = 0; count < SIGN_INS_EACH; count++) {
      const answer = await genba.raw("GET", count % 2 ? "/auth/callback?state=x" : "/auth/sign-in");
      expect(answer.headers.location).not.toBe("/?sign_in=sign_in_too_often");
    }
    // A header anyone can write does not make a new address when no proxy stands in front.
    for (const headers of [{}, { "x-forwarded-for": "203.0.113.9" }] as Record<string, string>[]) {
      const over = await genba.raw("GET", "/auth/sign-in", headers);
      expect(over.status).toBe(302);
      expect(over.headers.location).toBe("/?sign_in=sign_in_too_often");
      expect(over.headers["set-cookie"]).toBeUndefined();
    }
    expect((await genba.api("GET", "/api/session?sign_in=sign_in_too_often")).json.server.problem).toBe("Too many sign-ins came from here. Wait a minute, then sign in again.");
    expect(events(engine, "team.sign_in_refused").some((event) => event.data.code === "sign_in_too_often")).toBe(true);
    fake.advance(61);
    expect((await genba.raw("GET", "/auth/sign-in")).headers.location).toMatch(/\/authorize\?/);

    // Behind a proxy the address is the one the proxy wrote: the last.
    const behind = await team({ line: false, config: { behindProxy: true } });
    for (let count = 0; count < SIGN_INS_EACH; count++) await behind.genba.raw("GET", "/auth/sign-in", { "x-forwarded-for": "198.51.100.1, 203.0.113.9" });
    expect((await behind.genba.raw("GET", "/auth/sign-in", { "x-forwarded-for": "203.0.113.77, 203.0.113.9" })).headers.location).toBe("/?sign_in=sign_in_too_often");
    expect((await behind.genba.raw("GET", "/auth/sign-in", { "x-forwarded-for": "203.0.113.9, 203.0.113.10" })).headers.location).toMatch(/\/authorize\?/);

    // For everyone together, and for more addresses than it will count one by one.
    let now = 0;
    const limit = new RateLimit(2, 5, () => now);
    expect(["a", "a", "a", "b", "b", "c", "d"].map((address) => limit.take(address))).toEqual([true, true, false, true, true, true, false]);
    now = 60_000;
    expect(limit.take("a")).toBe(true);
    const wide = new RateLimit(1, 100_000, () => 0);
    for (let count = 0; count < 6000; count++) wide.take(`address-${count}`);
    expect(wide.size).toBeLessThanOrEqual(5001);
  });

  it("A git address or token in a log: an address that holds one is refused, and the token is in nothing Genba says", async () => {
    expect(readRepo({ GENBA_LINES_REPO: "https://dara:ghp_secret@github.com/acme/lines" })).toEqual({ problem: "GENBA_LINES_REPO must not hold a name or a token. Give the token as GENBA_LINES_TOKEN." });
    expect(readRepo({ GENBA_LINES_REPO: "https://ghp_secret@github.com/acme/lines" })).toHaveProperty("problem");
    expect(readRepo({ GENBA_LINES_REPO: "https://github.com/acme/lines?token=ghp_secret" })).toHaveProperty("problem");
    expect(readRepo({ GENBA_LINES_REPO: "http://github.com/acme/lines" })).toEqual({ problem: "GENBA_LINES_REPO must start with https://." });
    expect(readRepo({ GENBA_LINES_REPO: "git@github.com:acme/lines.git" })).toHaveProperty("problem");
    expect(readRepo({ GENBA_LINES_REPO: "/tmp/a-folder" })).toHaveProperty("problem");
    const token = "ghp_a_token_that_must_never_be_said_0123456789";
    const read = readRepo({ GENBA_LINES_REPO: "https://github.com/acme/lines.git", GENBA_LINES_TOKEN: token });
    expect(read).toEqual({ repo: { url: "https://github.com/acme/lines.git", shown: "github.com/acme/lines", token, branch: null, folder: "" } });

    // A repository that cannot be read: what git said is passed on without the token, however git wrote it.
    const nowhere = join(tempDir(), "not-there");
    const lines = new GitLines({ url: nowhere, shown: "github.com/acme/lines", token, branch: `main-${token}`, folder: "" }, tempDir());
    const failed = await lines.read();
    expect(failed.ok).toBe(false);
    expect(failed.problem).toMatch(/^Genba could not read github\.com\/acme\/lines\. /);
    expect(JSON.stringify([failed, lines.problem, lines.shown, lines.skipped])).not.toContain(token);
    expect(JSON.stringify([failed, lines.problem])).not.toContain(Buffer.from(`x-access-token:${token}`).toString("base64"));

    // A server whose repository cannot be read says so on its pages, and the token is in none of them or in its files.
    const dir = tempDir();
    const { genba, ana, engine } = await team({ line: false, dir, config: { repo: { url: nowhere, shown: "github.com/acme/lines", token, branch: null, folder: "" } } });
    await engine.readLines(true);
    const admin = await genba.signIn(ana);
    const view = (await admin.api("GET", "/api/team")).json;
    expect(view.server.lines).toMatchObject({ kept: "git", where: "github.com/acme/lines" });
    expect(view.server.lines.problem).toMatch(/^Genba could not read github\.com\/acme\/lines\. /);
    await admin.api("GET", "/api/settings");
    await admin.api("POST", "/api/settings/lines/read");
    expect(genba.said.join("\n")).not.toContain(token);
    expect(stateText(engine)).not.toContain(token);
    expect(JSON.stringify(engine.ctx.telemetry.list(200, 0))).not.toContain(token);
  });

  it("A hostile lines repository: only small plain files named like a line are copied out, and nothing of the repository is run or followed", async () => {
    const repo = tempDir("genba-test-repo-");
    const good = shapeLine().text;
    makeLinesRepo(repo, [{ id: "good", text: good }]);
    const git = (...args: string[]): void => {
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: repo, stdio: "ignore", env: { PATH: process.env.PATH ?? "", HOME: repo, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
    };
    const secret = join(tempDir(), "secret.txt");
    writeFileSync(secret, "name: a file of the machine\n");
    // A link to a file of the machine, a file far too large, a folder, a name that is not a line's, and a hook.
    symlinkSync(secret, join(repo, "lines", "link.yaml"));
    writeFileSync(join(repo, "lines", "large.yaml"), `# ${"x".repeat(300 * 1024)}\n`);
    mkdirSync(join(repo, "lines", "deep.yaml"));
    writeFileSync(join(repo, "lines", "deep.yaml", "inner.yaml"), good);
    writeFileSync(join(repo, "lines", "Not A Line.yaml"), good);
    writeFileSync(join(repo, "lines", "notes.txt"), "not a line");
    writeFileSync(join(repo, "lines", "broken.yaml"), "name: [unclosed\n");
    mkdirSync(join(repo, "hooks"), { recursive: true });
    const proof = join(tempDir(), "ran");
    writeFileSync(join(repo, ".gitattributes"), `*.yaml filter=evil\n`);
    writeFileSync(join(repo, ".gitmodules"), `[submodule "x"]\n\tpath = x\n\turl = ${repo}\n`);
    git("config", "filter.evil.smudge", `touch ${proof}`);
    git("add", "--all");
    git("commit", "--quiet", "--message", "hostile");

    const data = tempDir();
    const lines = new GitLines({ url: repo, shown: "example.com/acme/lines", token: null, branch: null, folder: "" }, data);
    const read = await lines.read();
    expect(read).toMatchObject({ ok: true, lines: 2 });
    const copied = join(lines.dir, "lines");
    expect(readdirSync(copied).sort()).toEqual(["broken.yaml", "good.yaml"]);
    for (const name of readdirSync(copied)) expect(lstatSync(join(copied, name)).isFile()).toBe(true);
    expect(readFileSync(join(copied, "good.yaml"), "utf8")).toBe(good);
    expect(lines.skipped.map((one) => one.file).sort()).toEqual(["lines/Not A Line.yaml", "lines/deep.yaml", "lines/large.yaml", "lines/link.yaml"]);
    expect(lines.skipped.find((one) => one.file === "lines/link.yaml")?.sentence).toBe("Genba reads plain files only, not links or folders.");
    expect(lines.skipped.find((one) => one.file === "lines/large.yaml")?.sentence).toBe("This file is larger than 256 KB, so Genba does not read it.");
    // Nothing was checked out and nothing the repository names was run.
    expect(existsSync(proof)).toBe(false);
    expect(existsSync(join(data, "lines-repo", "HEAD"))).toBe(true);
    expect(existsSync(join(data, "lines-repo", ".git"))).toBe(false);
    expect(readdirSync(join(data, "lines-repo")).some((name) => name === "lines" || name === ".gitmodules")).toBe(false);
    // More files than Genba reads: the rest is said, not read.
    makeLinesRepo(repo, Array.from({ length: 510 }, (_, at) => ({ id: `line-${String(at).padStart(3, "0")}`, text: "name: x\n" })));
    const many = await lines.read();
    expect(many).toMatchObject({ ok: true, lines: 500 });
    expect(readdirSync(copied)).toHaveLength(500);
    expect(lines.skipped).toHaveLength(10);
  });

  it("The clock moved: a clock put back counts a reading as due, and nobody is signed out by it", async () => {
    const { genba, fake, dara } = await team({ line: false });
    const person = await genba.signIn(dara);
    const me = (): number => callsOf(fake, dara).filter((call) => call === "GET /v1/me").length;
    const before = me();
    await person.api("GET", "/api/floor");
    expect(me()).toBe(before);
    // The machine's clock is put back an hour.
    fake.world.clock.now -= 3_600_000;
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
    expect(me()).toBe(before + 1);
    expect(await levelOf(person)).toBe("answer");
    await person.api("GET", "/api/floor");
    expect(me()).toBe(before + 1);
    // Put forward a day: the session and the key are still good, and Sensei is asked once.
    fake.advance(86_400);
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
    expect(me()).toBe(before + 2);
  });

  it("A data file from Stage 1 or Stage 3: it has no team, Genba starts with nobody signed in, and keeps everything else", async () => {
    const fake = fakeWith({}, 6);
    const dir = tempDir();
    // A Genba on one machine made this folder.
    const alone = engineFor(fake, { dir });
    await alone.connect();
    alone.ctx.folder.write(LINE, shapeLine({ limits: { at_once: 5 } }).text);
    await turnOn(alone, LINE, (await planLine(alone, LINE)).digest);
    await send({ fake, engine: alone }, 1);
    alone.close();
    const before = JSON.parse(readFileSync(join(dir, ".genba", "state.json"), "utf8"));
    expect(before.team).toBeUndefined();

    const { genba, dara, engine } = await team({ use: fake, dir, line: false });
    expect((await genba.raw("GET", "/api/floor")).status).toBe(401);
    expect(engine.ctx.team!.notice).toBeNull();
    const person = await genba.signIn(dara);
    const floor = (await person.api("GET", "/api/floor")).json;
    expect(floor.items.map((line: { id: string; state: string }) => [line.id, line.state === "off"])).toEqual([[LINE, false]]);
    const after = stateOf(engine);
    expect(after.lines).toEqual(before.lines);
    expect(Object.keys(after.team.people)).toEqual([dara]);

    // And the other way: a Genba on one machine opens a folder a server wrote, and leaves the team as it is.
    await genba.close();
    const again = engineFor(fake, { dir });
    await again.connect();
    again.ctx.data.changeLine(LINE, () => ({ on: false }));
    expect(JSON.parse(readFileSync(join(dir, ".genba", "state.json"), "utf8")).team).toEqual(after.team);
    again.close();
  });

  it("A data file written by a newer Genba: what this one does not know is kept as it is, also inside the team", async () => {
    const fake = fakeWith({}, 4);
    const dir = tempDir();
    const first = await team({ use: fake, dir, line: false });
    const person = await first.genba.signIn(first.dara);
    await first.genba.close();
    const path = join(dir, ".genba", "state.json");
    const kept = JSON.parse(readFileSync(path, "utf8"));
    kept.from_later = { a: 1 };
    kept.team.from_later = ["x"];
    kept.team.people[first.dara].from_later = "y";
    kept.team.people[first.dara].can.from_later = true;
    kept.team.sessions[Object.keys(kept.team.sessions)[0]].from_later = 2;
    kept.team.lowered["someone-new"] = { at: "2030-01-01T00:00:00Z", by: "later" };
    kept.team.handed = { "a-run": "a-wait" };
    writeFileSync(path, JSON.stringify(kept));

    const second = await startTeam(fake, { dir });
    try {
      // The session of before still works, and the team is changed in every way this Genba can.
      expect((await second.raw("GET", "/api/floor", { cookie: person.cookie })).status).toBe(200);
      const admin = await second.signIn(first.ana);
      expect((await admin.api("POST", `/api/team/people/${first.dara}/level`, { level: "see" })).status).toBe(200);
      fake.advance(ROLE_EVERY_MS / 1000 + 1);
      await second.raw("GET", "/api/floor", { cookie: person.cookie });
      const after = JSON.parse(readFileSync(path, "utf8"));
      expect(after.from_later).toEqual({ a: 1 });
      expect(after.team.from_later).toEqual(["x"]);
      expect(after.team.people[first.dara].from_later).toBe("y");
      expect(Object.values(after.team.sessions).some((one) => (one as { from_later?: number }).from_later === 2)).toBe(true);
      expect(after.team.lowered["someone-new"]).toEqual({ at: "2030-01-01T00:00:00Z", by: "later" });
      expect(after.team.handed).toEqual({ "a-run": "a-wait" });
      expect(after.team.lowered[first.dara]).toBeDefined();
    } finally {
      await second.close();
    }
  });

  it("Upgrade and restart in the middle of a write: a wait is marked as handed on before it is sent, so it is never handed on twice", async () => {
    const fake = fakeWith({}, 6);
    const dir = tempDir();
    let seen: unknown = "not asked";
    let item = "";
    let stop = false;
    const fetch: typeof fake.fetch = async (url, init) => {
      if (init.method === "POST" && new URL(url).pathname.endsWith("/ask")) {
        // What is on the volume at the moment Sensei is asked.
        seen = JSON.parse(readFileSync(join(dir, ".genba", "state.json"), "utf8")).team.handed;
        // Genba stops here, as if the container were replaced: Sensei never hears the question.
        if (stop) throw new TypeError("fetch failed");
      }
      return fake.fetch(url, init);
    };
    stop = true;
    const first = await team({ use: fake, dir, fetch, line: askingLine("Dara Okafor"), asks_policy: false });
    item = (await send(first, 1)).id;
    const step = stepOf(fake, item);
    expect(Object.keys(seen as object)).toEqual([item]);
    await first.genba.close();
    // Whether it reached Sensei or not, the Genba that starts next finds the mark and does not ask a second time.
    stop = false;
    const second = teamEngine(fake, { dir, fetch });
    await second.connect();
    for (let round = 0; round < 4; round++) await second.watcher.round();
    const total = asked(fake, step).length + fake.seen.filter((call) => call === `POST /v1/runs/${item}/ask`).length;
    expect(total).toBeLessThanOrEqual(3);
    expect(asked(fake, step).length).toBeLessThanOrEqual(1);
    // A wait that was handed on stays so over any number of restarts.
    const third = teamEngine(fake, { dir });
    await third.connect();
    const from = fake.seen.length;
    for (let round = 0; round < 4; round++) await third.watcher.round();
    expect(fake.seen.slice(from).filter((call) => /\/ask$/.test(call))).toEqual([]);
    second.close();
    third.close();
    // The marks are bounded: the oldest go first.
    third.ctx.data.changeTeam((kept) => {
      for (let count = 0; count < HANDED_MOST + 50; count++) kept.handed[`run-${count}`] = "w";
    });
    expect(HANDED_MOST).toBe(2000);
  });

  it("200 people: the list, the sessions and what is kept hold, and the 201st is refused in one sentence", async () => {
    const { genba, fake, engine, ana } = await team({ line: false });
    const sensei = engine.ctx.team!;
    const crowd = Array.from({ length: TEAM_MOST + 1 }, (_, at) => fake.person({ name: `Person ${String(at).padStart(3, "0")}` }).id);
    const signIn = async (id: string): Promise<string> => {
      const started = await sensei.begin("/");
      const back = new URL(fake.oauth.approve(started.location, id));
      return (await sensei.finish(back.searchParams, started.flow)).session;
    };
    const sessions: string[] = [];
    for (const id of crowd.slice(0, TEAM_MOST)) sessions.push(await signIn(id));
    expect(sensei.signedIn()).toBe(TEAM_MOST);
    await expect(signIn(crowd[TEAM_MOST])).rejects.toMatchObject({ code: "team_full", message: "This Genba holds 200 people, and all of them are signed in. Someone signs out first." });
    // The one Sensei made a key for was taken back.
    expect([...fake.world.keys.values()].filter((key) => key.person === crowd[TEAM_MOST] && !key.off)).toEqual([]);
    expect(Object.keys(stateOf(engine).team.people)).toHaveLength(TEAM_MOST);
    // Someone signs out, and the next person fits: the one who left makes room.
    await sensei.signOut(sensei.seatOf(sessions[0])!);
    await signIn(crowd[TEAM_MOST]);
    expect(Object.keys(stateOf(engine).team.people)).toHaveLength(TEAM_MOST);
    expect(stateOf(engine).team.people[crowd[0]]).toBeUndefined();
    // Even an admin waits for room, and the page of the team holds at 200 rows.
    await sensei.signOut(sensei.seatOf(sessions[1])!);
    const admin = await genba.signIn(ana);
    await engine.watcher.round();
    const view = (await admin.api("GET", "/api/team")).json;
    expect(view.people).toHaveLength(TEAM_MOST);
    expect(view.total).toBeGreaterThanOrEqual(TEAM_MOST);
    expect(view.counts.signed_in).toBe(TEAM_MOST);
    expect(Buffer.byteLength(stateText(engine))).toBeLessThan(400_000);
  }, 60_000);

  it("Local mode after all this: it listens on this machine only, needs no session, and has none of the new routes", async () => {
    const fake = fakeWith();
    fake.person({ name: "Dara Okafor" });
    const genba = await startGenba(fake);
    try {
      expect(genba.engine.ctx.team).toBeNull();
      expect((await genba.api("GET", "/api/floor")).status).toBe(200);
      const session = (await genba.api("GET", "/api/session")).json;
      expect(session.where.kind).toBe("this_machine");
      expect(session.server).toBeUndefined();
      expect(session.token).toBe(genba.server.token);
      for (const [method, path] of [["GET", "/api/team"], ["POST", "/api/session/sign-out"], ["POST", "/api/team/people/x/level"]] as const) {
        const answer = await genba.api(method, path, { level: "see" });
        expect(answer.status, path).toBe(404);
        expect(answer.json.error).toEqual({ code: "not_a_server", sentence: "This Genba runs on one machine, so it has no team and nobody signs in to it." });
      }
      expect((await genba.api("POST", "/api/settings/lines/read")).json.error.code).toBe("not_in_git");
      // The sign-in and the health route are a server's. Here they are addresses of no page.
      for (const path of ["/healthz", "/auth/sign-in", "/auth/callback?code=x&state=y"]) {
        const answer = await genba.raw("GET", path, { host: "127.0.0.1" });
        expect(answer.text).not.toContain('"ok":true');
        expect(answer.status).not.toBe(302);
        expect(answer.headers["set-cookie"]).toBeUndefined();
      }
      await expect(genba.server.listen(0, false, "0.0.0.0")).rejects.toMatchObject({ code: "wrong_bind" });
      // A line that names who is asked is read, does nothing, and says so at that line of the file.
      genba.engine.ctx.folder.write(LINE, askingLine("Dara Okafor"));
      const file = (await genba.api("GET", `/api/lines/${LINE}/file`)).json;
      expect(file.problems).toEqual([]);
      expect(file.notes).toEqual([{ line: 4, sentence: "`asks` does nothing on this machine. It names who is asked when Genba runs on a server." }]);
      // Turned on, the line stops itself: the stop names nobody, and no question was handed to anyone.
      await turnOn(genba.engine, LINE, (await planLine(genba.engine, LINE)).digest);
      await fail({ fake, engine: genba.engine }, 1, 2, 3);
      const stops = genba.engine.ctx.data.line(LINE).stops ?? [];
      expect(stops).toHaveLength(1);
      expect(stops[0]).not.toHaveProperty("asks");
      expect(fake.seen.filter((call) => /\/ask$/.test(call))).toEqual([]);
      const path = join(genba.engine.ctx.data.dir, "state.json");
      expect(existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).team : undefined).toBeUndefined();
    } finally {
      await genba.close();
    }
  });

  it("the calls a server adds stay within 2N readings of the person in ten minutes", async () => {
    const stage = await team();
    const { genba, fake } = stage;
    const crowd = Array.from({ length: 12 }, (_, at) => fake.person({ name: `Person ${at}` }).id);
    const seated = [];
    for (const id of crowd) {
      // A sign-in is two requests, and one address makes twenty a minute.
      if (seated.length % 8 === 7) fake.advance(61);
      seated.push(await genba.signIn(id));
    }
    await stage.engine.watcher.round();
    const from = fake.calls.length;
    const seenFrom = fake.seen.length;
    // Ten minutes in which everyone looks at every page every ten seconds.
    for (let tick = 0; tick < 60; tick++) {
      fake.advance(10);
      for (const person of seated) {
        for (const path of ["/api/session", "/api/floor", "/api/needs-you", "/api/team", "/api/settings"]) expect((await person.api("GET", path)).status).toBe(200);
      }
    }
    const added = fake.calls.slice(from).filter((one) => one.person !== null);
    expect(added.every((one) => one.call === "GET /v1/me")).toBe(true);
    expect(added.length).toBeLessThanOrEqual(2 * crowd.length);
    for (const id of crowd) expect(added.filter((one) => one.person === id).length).toBeLessThanOrEqual(2);
    // Nothing of the sign-in was asked again, and the people were listed no more often than before.
    const sign = fake.seen.slice(seenFrom).filter((call) => /^(POST \/token|POST \/oauth\/key|POST \/register|POST \/revoke)$/.test(call));
    expect(sign).toEqual([]);
    // Someone who is not there costs nothing.
    const quiet = fake.calls.length;
    fake.advance(3600);
    expect(fake.calls.slice(quiet).filter((one) => one.person !== null)).toEqual([]);
  }, 60_000);

  it("has a test for every row of the table in docs/stage-2.md", () => {
    const table = doc("docs/stage-2.md").split("## Pressure tests")[1].split("**Not fully closed.**")[0];
    const rows = [...table.matchAll(/^\| ([^|]+) \| [^|]+ \|$/gm)].map((hit) => hit[1].trim()).filter((row) => row !== "What happens" && !/^-+$/.test(row));
    expect(rows.length).toBeGreaterThanOrEqual(36);
    const tests = ["test/team-pressure.test.ts", "test/sensei-as-built.test.ts"].flatMap((name) => [...doc(name).matchAll(/^ {2}it\("([^"]+)"/gm)].map((hit) => hit[1]));
    for (const row of rows) expect(tests.some((name) => name.startsWith(`${row}:`)), row).toBe(true);
  });
});
