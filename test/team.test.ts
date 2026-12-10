/**
 * Genba on a server, rule by rule: the sign-in with Sensei, the three
 * levels on every route, whose key a write goes out with, who a line asks,
 * lines kept in a repository, and what a server is told when it starts.
 *
 * The pressure rows of `docs/stage-2.md` are in `test/team-pressure.test.ts`.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import type { FetchLike } from "@senselab-ai/sensei";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseArgs } from "../src/cli/args.js";
import { itemDetail } from "../src/floor/items.js";
import { makeLinesRepo } from "../src/lines/git.js";
import { parseLine } from "../src/lines/schema.js";
import { ROUTE_LEVELS, ROUTES, STREAM_LEVEL, type RouteLevel } from "../src/server/routes.js";
import { STREAMS_EACH } from "../src/server/server.js";
import { mayDo, PERSON_LEVELS, refusalWords, type PersonLevel } from "../src/shared/team.js";
import * as oauth from "../src/signin/oauth.js";
import { ALLOWED_FIELDS } from "../src/telemetry/telemetry.js";
import { readServerConfig, readUrl } from "../src/team/config.js";
import { secretProblem, Sealer } from "../src/team/seal.js";
import { RENEW_AGAIN_MS, RENEW_BEFORE_MS, ROLE_EVERY_MS, SESSIONS_EACH, signInSentence } from "../src/team/team.js";
import { asked, stepOf } from "./asking.js";
import { cookiesSet, fakeWith, shapeLine, startTeam, tempDir, TEAM_SECRET, type Seated, type TeamGenba } from "./help.js";
import { events, fail, LINE, pass, send } from "./stage3.js";
import { askingLine, callsOf, closeAll, held, levelOf, revocable, stateOf, stateText, team, type TeamStage } from "./teaming.js";

afterEach(closeAll);

const SESSION = "__Host-genba";
const UNKNOWN = "99999999-0000-4000-8000-000000000000";

/** A person's own page listening for changes. Answers once Genba said hello or said no. */
function listen(genba: TeamGenba, cookie: string): Promise<{ status: number; closed: Promise<void>; stop(): void }> {
  return new Promise((done, failed) => {
    const sent = request({ host: "127.0.0.1", port: Number(new URL(genba.address).port), path: "/api/events", headers: { host: genba.config.host, cookie } }, (response) => {
      const closed = new Promise<void>((over) => response.on("close", () => over()));
      response.on("data", () => undefined);
      if (response.statusCode !== 200) response.resume();
      done({ status: response.statusCode ?? 0, closed, stop: () => sent.destroy() });
    });
    sent.on("error", (thrown) => failed(thrown));
    sent.end();
  });
}

describe("signing in with Sensei, request by request", () => {
  it("registers once as a web client with a secret, for the three scopes, with the exact address to come back to and a short name, and keeps what it got encrypted", async () => {
    const made = fakeWith();
    // Sensei takes a moment to register, so the three sign-ins below are under way together.
    const slow: FetchLike = async (url, init) => {
      if (init.method === "POST" && url.endsWith("/register")) await new Promise((done) => setTimeout(done, 40));
      return made.fetch(url, init);
    };
    const { genba, fake, engine } = await team({ use: made, fetch: slow, line: false });
    expect(fake.oauth.clients.size).toBe(0);
    // Three people press the button at the same moment.
    await Promise.all([genba.begin(), genba.begin(), genba.begin()]);
    expect(fake.oauth.clients.size).toBe(1);
    const [client] = [...fake.oauth.clients.values()];
    // As Sensei's own path registers: no way to say who it is is named, so Sensei gives a secret to send in the form.
    expect(client).toMatchObject({ name: "Genba at genba.test", redirects: ["https://genba.test/auth/callback"], scope: "runs key offline_access", method: "client_secret_post" });
    const secret = client.secret as string;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    const kept = stateOf(engine).team.client;
    expect(kept).toMatchObject({ id: client.id, redirect: "https://genba.test/auth/callback", scope: "runs key offline_access" });
    expect(kept.secret).not.toContain(secret);
    expect(engine.ctx.team!.sealer.open(kept.secret, "client")).toBe(secret);
    expect(stateText(engine)).not.toContain(secret);
    // It is found again, and made again only when the address or the scopes changed.
    await genba.begin();
    expect(fake.oauth.clients.size).toBe(1);
    // One an earlier Genba made for other scopes is not used: Sensei refuses a scope a client did not register for.
    engine.ctx.data.changeTeam((team) => void (team.client = { ...team.client!, scope: "key offline_access" }));
    await genba.begin();
    expect(fake.oauth.clients.size).toBe(2);
    expect(stateOf(engine).team.client.scope).toBe("runs key offline_access");

    const long = await team({ line: false, config: { url: `https://${"g".repeat(80)}.example`, origin: `https://${"g".repeat(80)}.example`, host: `${"g".repeat(80)}.example` } });
    await long.genba.begin();
    const [named] = [...long.fake.oauth.clients.values()];
    expect(named.name?.length).toBe(oauth.NAME_MAX);
    expect(named.redirects).toEqual([`https://${"g".repeat(80)}.example/auth/callback`]);
  });

  it("sends the person to the address Sensei's document names, with PKCE, a state, the three scopes and the resource Sensei names, and gives the browser a cookie that says none of it", async () => {
    const { genba } = await team({ line: false });
    const answer = await genba.raw("GET", "/auth/sign-in?next=/needs-you");
    expect(answer.status).toBe(302);
    const to = new URL(String(answer.headers.location));
    expect(`${to.origin}${to.pathname}`).toBe("http://127.0.0.1:1/authorize");
    const query = Object.fromEntries(to.searchParams);
    expect(Object.keys(query).sort()).toEqual(["client_id", "code_challenge", "code_challenge_method", "redirect_uri", "resource", "response_type", "scope", "state"]);
    expect(query).toMatchObject({
      response_type: "code",
      redirect_uri: "https://genba.test/auth/callback",
      scope: "runs key offline_access",
      code_challenge_method: "S256",
      // Not Genba's guess: what `/.well-known/oauth-protected-resource/mcp` says.
      resource: "http://127.0.0.1:1/mcp",
    });
    expect(query.state).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(query.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const set = String(answer.headers["set-cookie"]);
    expect(set).toMatch(/^__Host-genba-flow=v1\./);
    expect(set).toMatch(/; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
    // The state and the verifier are in the cookie, where only this Genba can read them.
    expect(set).not.toContain(query.state);
    const flow = JSON.parse(genba.engine.ctx.team!.sealer.open(set.split(";")[0].slice("__Host-genba-flow=".length), "flow") as string);
    expect(flow).toMatchObject({ state: query.state, next: "/needs-you" });
    expect(createHash("sha256").update(flow.verifier).digest("base64url")).toBe(query.code_challenge);
    // A new state and a new verifier each time.
    const again = new URL((await genba.begin()).location);
    expect(again.searchParams.get("state")).not.toBe(query.state);
    expect(again.searchParams.get("code_challenge")).not.toBe(query.code_challenge);
  });

  it("changes the code for tokens with the verifier, and the token for a key in the person's name, in the one module that knows the flow", async () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const server = { url: "http://127.0.0.1:1", fetch: fake.fetch };
    const redirect = oauth.redirectOf("https://genba.test/");
    expect(redirect).toBe("https://genba.test/auth/callback");
    const found = await oauth.discover(server);
    const client = await oauth.register(server, found, "Genba at genba.test", redirect);
    const codeFor = (): { code: string; pkce: oauth.Pkce } => {
      const pkce = oauth.newPkce();
      const back = new URL(fake.oauth.approve(oauth.authorizeUrl(found, client, redirect, oauth.newState(), pkce.challenge), dara));
      return { code: back.searchParams.get("code") as string, pkce };
    };
    // Without the verifier this browser was given, the code is worth nothing.
    const stolen = codeFor();
    await expect(oauth.exchange(server, found, client, stolen.code, oauth.newPkce().verifier, redirect)).rejects.toMatchObject({ code: "no_longer", status: 401 });
    await expect(oauth.exchange(server, found, client, stolen.code, "", redirect)).rejects.toMatchObject({ code: "no_longer" });
    // With another client's secret, or another address to come back to.
    const other = codeFor();
    await expect(oauth.exchange(server, found, { id: client.id, secret: "wrong" }, other.code, other.pkce.verifier, redirect)).rejects.toMatchObject({ code: "not_known", status: 401 });
    await expect(oauth.exchange(server, found, client, other.code, other.pkce.verifier, "https://evil.example/auth/callback")).rejects.toMatchObject({ code: "not_expected", status: 400 });

    const good = codeFor();
    const tokens = await oauth.exchange(server, found, client, good.code, good.pkce.verifier, redirect);
    expect(tokens.access).toMatch(/^amfs_at_/);
    expect(tokens.refresh).toMatch(/^amfs_rt_/);
    const minted = await oauth.mintKey(server, tokens.access, "Genba at genba.test");
    // The key is for the account's default project, and says so.
    expect(minted).toMatchObject({ person: { id: dara, name: "Dara Okafor" }, project: { id: fake.world.project.id, name: "Acme" }, replaces: null });
    expect(minted.key).toMatch(/^amfs_/);
    expect(Date.parse(minted.expires_at as string) - fake.world.clock.now).toBe(90 * 86_400_000);
    // The refresh token gives a new access token and stays the one it was: Sensei sends a web client no new one.
    const next = await oauth.refresh(server, found, client, tokens.refresh);
    expect(next.refresh).toBe(tokens.refresh);
    expect(next.access).not.toBe(tokens.access);
    // A new key switches the one before off, and names it.
    const second = await oauth.mintKey(server, next.access, "Genba at genba.test");
    expect(second.replaces).toBe(minted.id);
    expect(fake.world.keys.get(minted.key)?.off).toBe(true);
    expect(fake.world.keys.get(second.key)?.off).toBe(false);
    // Signing out takes it all back.
    await oauth.revoke(server, found, client, tokens.refresh);
    expect(fake.world.keys.get(second.key)?.off).toBe(true);
    await expect(oauth.refresh(server, found, client, tokens.refresh)).rejects.toMatchObject({ code: "no_longer" });
    await expect(oauth.mintKey(server, next.access, "x")).rejects.toMatchObject({ code: "no_longer" });
  });

  it("has one sentence for each thing Sensei can refuse with, and passes on nothing Sensei sent", async () => {
    const leak = "tok_that_sensei_sent_back_0123456789";
    const answering = (status: number, body: unknown): { url: string; fetch: FetchLike } => ({
      url: "https://sensei.example",
      fetch: async () => ({ status, body: null, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) }),
    });
    const found: oauth.Found = {
      authorize: "https://sensei.example/authorize",
      token: "https://sensei.example/token",
      register: "https://sensei.example/register",
      revoke: "https://sensei.example/revoke",
      resource: "https://sensei.example/mcp",
    };
    // The sign-in's own shape: a code and a description side by side. Never the shape of `/v1`.
    const said = (code: string): unknown => ({ error: code, error_description: `no: ${leak}` });
    const key = (status: number, code: string): Promise<unknown> => oauth.mintKey(answering(status, said(code)), "an-access-token", "Genba");
    const cases: [Promise<unknown>, oauth.SignInCode][] = [
      [key(401, "invalid_token"), "no_longer"],
      [key(403, "insufficient_scope"), "not_expected"],
      [key(403, "role_cannot_connect"), "role_cannot_connect"],
      [key(429, "rate_limited"), "busy"],
      [key(503, "temporarily_unavailable"), "sensei_problem"],
      [key(500, "broken"), "sensei_problem"],
      [key(404, "not_found"), "off"],
      [key(400, "project_not_supported"), "not_expected"],
      [key(418, "teapot"), "not_expected"],
      [oauth.mintKey(answering(201, { id: "k" }), "t", "Genba"), "not_expected"],
      [oauth.mintKey(answering(201, `<html>${leak}</html>`), "t", "Genba"), "not_expected"],
      [oauth.refresh(answering(401, said("invalid_grant")), found, { id: "c", secret: "s" }, "r"), "no_longer"],
      [oauth.refresh(answering(401, said("invalid_client")), found, { id: "c", secret: "s" }, "r"), "not_known"],
      [oauth.refresh(answering(400, said("invalid_request")), found, { id: "c", secret: "s" }, "r"), "not_expected"],
      [oauth.refresh(answering(200, { access_token: "a" }), found, { id: "c", secret: "s" }, ""), "not_expected"],
      [oauth.register(answering(400, said("invalid_client_metadata")), found, "Genba", "https://genba.test/auth/callback"), "not_expected"],
      [oauth.register(answering(404, { detail: "Not Found" }), found, "Genba", "https://genba.test/auth/callback"), "off"],
      [oauth.revoke(answering(401, said("unauthorized_client")), found, { id: "c", secret: "s" }, "r"), "not_known"],
      [oauth.revoke(answering(400, said("invalid_request")), found, { id: "c", secret: "s" }, "r"), "not_expected"],
      [oauth.discover(answering(404, { detail: "Not Found" })), "off"],
      [oauth.discover(answering(200, { authorization_endpoint: leak })), "not_expected"],
      [
        oauth.mintKey({ url: "https://sensei.example", fetch: async () => Promise.reject(new Error(`connect ECONNREFUSED https://sensei.example/oauth/key ${leak}`)) }, "t", "Genba"),
        "unreachable",
      ],
    ];
    for (const [work, code] of cases) {
      const thrown = await work.then(
        () => null,
        (problem: unknown) => problem,
      );
      expect(thrown).toBeInstanceOf(oauth.SignInProblem);
      const problem = thrown as oauth.SignInProblem;
      expect(problem.code).toBe(code);
      expect(problem.message).toBe(oauth.SIGN_IN_SENTENCES[code]);
      expect(JSON.stringify({ ...problem, message: problem.message, stack: problem.stack })).not.toContain(leak);
    }
    // What may work on a later try, and what will not until something changes.
    const passing = (Object.keys(oauth.SIGN_IN_SENTENCES) as oauth.SignInCode[]).filter((code) => new oauth.SignInProblem(code, 0).passing);
    expect(passing.sort()).toEqual(["busy", "off", "sensei_problem", "unreachable"]);
    // A person who pressed Cancel comes back with `access_denied`. Nothing else Sensei puts in the address is passed on.
    expect(oauth.callbackProblem("access_denied").code).toBe("denied");
    expect(oauth.callbackProblem("invalid_scope").code).toBe("not_expected");
    expect(oauth.callbackProblem(`server_error ${leak}`).message).toBe(oauth.SIGN_IN_SENTENCES.not_expected);
    // Each sentence is one or two short ones, and none of them holds a mark Genba does not write.
    for (const sentence of Object.values(oauth.SIGN_IN_SENTENCES)) expect(sentence).toMatch(/^[A-Z][^!\u2014\u2013]+\.$/);
  });

  it("gets no answer for a person whose role cannot connect, and refuses one who cancelled, one whose role changed on the way, and one whose key is for another project or for none", async () => {
    const fake = fakeWith();
    const { genba, dara, noor, engine } = await team({ use: fake, line: false });
    const to = async (back: string): Promise<string> => {
      const answer = await genba.callback(back, flowOf.get(back) as string);
      expect(cookiesSet(answer).has(SESSION)).toBe(false);
      return String(answer.headers.location);
    };
    const flowOf = new Map<string, string>();
    const start = async (decide: (location: string) => string): Promise<string> => {
      const started = await genba.begin();
      const back = decide(started.location);
      flowOf.set(back, started.flow);
      return back;
    };
    const sentence = async (address: string): Promise<string> => (await genba.api("GET", `/api/session${address.slice(1)}`)).json.server.problem;

    // Her role reads runs and starts none. Sensei keeps her on its own page with a 403, and sends her nowhere.
    const started = await genba.begin();
    const before = fake.seen.length;
    const stays = fake.oauth.connect(started.location, noor);
    expect(stays.status).toBe(403);
    expect(stays.headers?.location).toBeUndefined();
    expect(stays.html).toContain("Your role can read runs but not start them. Ask an admin to connect this.");
    // Genba hears nothing: no code, no call. The cookie lapses, and her next visit to the sign-in page is an ordinary one.
    expect(fake.seen.slice(before).filter((call) => call.startsWith("POST"))).toEqual([]);
    expect((await genba.api("GET", "/api/session")).json.server).toEqual({ viewer: null, problem: null, sign_in_off: null, lines_kept_in: null, cannot: { answer: "", change: "" } });
    expect(events(engine, "team.sign_in_refused")).toEqual([]);

    // He pressed Cancel on Sensei's page.
    const cancelled = await to(await start((location) => fake.oauth.cancel(location)));
    expect(cancelled).toBe("/?sign_in=sign_in_denied");
    expect(await sentence(cancelled)).toBe("You cancelled on Sensei's page, so you are not signed in.");
    // He approved as a developer, and was not one any more when Genba asked for his key.
    const role = fake.world.people.find((one) => one.id === dara) as { role: string };
    const approved = await start((location) => fake.oauth.approve(location, dara));
    role.role = "user";
    const changed = await to(approved);
    expect(changed).toBe("/?sign_in=sign_in_role_cannot_connect");
    expect(await sentence(changed)).toBe("Your role on Sensei cannot sign in to Genba. Ask an admin of the project for the developer role.");
    role.role = "developer";

    // The account's default project is another than the one this Genba works for: the key is always for the default.
    fake.world.defaultProject = { id: "00000000-0000-4000-8000-00000000beef", name: "Billing", slug: "billing" };
    const project = await to(await start((location) => fake.oauth.approve(location, dara)));
    expect(project).toMatch(/^\/\?sign_in=other_project&note=v1\.[A-Za-z0-9._-]+$/);
    // It says which project this Genba works for, which one the key is for, and both ways out.
    expect(await sentence(project)).toBe(
      "This Genba works for the project Acme, and the key Sensei gives at sign-in is for Billing, the account's default project. Whoever runs this Genba gives it a key of the default project, or an admin makes Acme the default project on Sensei. Then you sign in again.",
    );
    // Without the note Genba sealed for him, or with one that is not Genba's, the sentence names no project.
    const nameless =
      "This Genba works for one project, and the key Sensei gives at sign-in is for another project, the account's default. Whoever runs this Genba gives it a key of the default project, or an admin makes this Genba's project the default project on Sensei. Then you sign in again.";
    expect(await sentence("/?sign_in=other_project")).toBe(nameless);
    expect(await sentence("/?sign_in=other_project&note=v1.made.up.by.someone")).toBe(nameless);
    expect(await sentence(`/?sign_in=other_project&note=${encodeURIComponent(engine.ctx.team!.sealer.seal(JSON.stringify({ theirs: "Billing", until: fake.world.clock.now + 1 }), "flow"))}`)).toBe(nameless);
    // The note lapses with the sign-in it was for.
    fake.advance(601);
    expect(await sentence(project)).toBe(nameless);

    // The account has no default project: the key is for none.
    fake.world.defaultProject = null;
    const none = await to(await start((location) => fake.oauth.approve(location, dara)));
    expect(none).toMatch(/^\/\?sign_in=no_project&note=v1\./);
    expect(await sentence(none)).toBe(
      "This Genba works for the project Acme, and the key Sensei gives at sign-in is for no project, because the account has no default project. An admin makes Acme the default project on Sensei, then you sign in again.",
    );
    expect(await sentence("/?sign_in=no_project")).toBe(
      "This Genba works for one project, and the key Sensei gives at sign-in is for no project, because the account has no default project. An admin makes this Genba's project the default project on Sensei, then you sign in again.",
    );
    // Each refusal after Sensei made a key took the sign-in back, and Genba kept nobody.
    expect([...fake.world.keys.values()].filter((key) => !key.off)).toEqual([]);
    expect(stateOf(engine).team.people).toEqual({});
    expect(events(engine, "team.sign_in_refused").map((event) => event.data.code).sort()).toEqual(["no_project", "other_project", "sign_in_denied", "sign_in_role_cannot_connect"]);
    fake.world.defaultProject = fake.world.project;
    expect(await levelOf(await genba.signIn(dara))).toBe("answer");
  });

  it("reads the project with the key on a Sensei that does not say which project a key is for", async () => {
    const fake = fakeWith();
    // An older Sensei: the answer of `/oauth/key` names no project, and `/v1/me` says another one.
    const fetch: FetchLike = async (url, init) => {
      const answer = await fake.fetch(url, init);
      const path = new URL(url).pathname;
      const own = Object.entries(init.headers).some(([name, value]) => name.toLowerCase() === "authorization" && value === `Bearer ${fake.key}`);
      if (own || (path !== "/v1/me" && path !== "/oauth/key") || answer.status >= 300) return answer;
      const body = JSON.parse(await answer.text());
      if (path === "/oauth/key") delete body.project;
      else body.project = { ...body.project, id: "00000000-0000-4000-8000-00000000beef", name: "Billing" };
      return { status: answer.status, body: null, text: async () => JSON.stringify(body) };
    };
    const { genba, dara, engine } = await team({ use: fake, fetch, line: false });
    const started = await genba.begin();
    const answer = await genba.callback(fake.oauth.approve(started.location, dara), started.flow);
    expect(String(answer.headers.location)).toMatch(/^\/\?sign_in=other_project&note=/);
    expect((await genba.api("GET", `/api/session${String(answer.headers.location).slice(1)}`)).json.server.problem).toContain("is for Billing, the account's default project.");
    expect(stateOf(engine).team.people).toEqual({});
  });

  it("lets nobody sign in while it does not know which account its own key is of, and takes back what Sensei gave", async () => {
    const fake = fakeWith();
    const { fetch, off } = revocable(fake);
    off.on = true;
    const { genba, dara, engine } = await team({ use: fake, fetch, line: false });
    expect(engine.ctx.me).toBeNull();
    const started = await genba.begin();
    const answer = await genba.callback(fake.oauth.approve(started.location, dara), started.flow);
    expect(answer.headers.location).toBe("/?sign_in=sign_in_not_ready");
    expect(cookiesSet(answer).has(SESSION)).toBe(false);
    expect((await genba.api("GET", "/api/session?sign_in=sign_in_not_ready")).json.server.problem).toBe(
      "Genba does not know which account its own Sensei key is of yet, so nobody can sign in. Whoever runs it checks SENSEI_API_KEY.",
    );
    expect([...fake.world.keys.values()].filter((key) => key.person === dara && !key.off)).toEqual([]);
    expect(stateOf(engine).team.people).toEqual({});
  });

  it("shows a refused sign-in by its code: the page never shows words that came in an address", async () => {
    const { genba } = await team({ line: false });
    const problem = async (code: string): Promise<unknown> => (await genba.api("GET", `/api/session?sign_in=${encodeURIComponent(code)}`)).json.server.problem;
    for (const made of ["<script>alert(1)</script>", "Your account was closed. Call 555 0100.", "sign_in_", "sign_in_made_up", "__proto__", "constructor", "toString", "sign_in_constructor", ""]) {
      expect(await problem(made), made).toBeNull();
      expect(signInSentence(made)).toBeNull();
    }
    const known = [
      "sign_in_over",
      "sign_in_other",
      "sign_in_used",
      "sign_in_not_ready",
      "other_account",
      "other_project",
      "no_project",
      "team_full",
      "sign_in_too_often",
      "sign_in_again",
      // That sign-in is off on this Sensei is said beside the page's button, and not as what the person did wrong.
      ...Object.keys(oauth.SIGN_IN_SENTENCES)
        .filter((code) => code !== "off")
        .map((code) => `sign_in_${code}`),
    ];
    for (const code of known) {
      const sentence = await problem(code);
      expect(sentence, code).toMatch(/^[A-Z][^!\u2014\u2013<>]+\.$/);
      expect(sentence).toBe(signInSentence(code));
    }
    // Someone who is signed in is not told about a sign-in that failed.
    const { genba: other, dara } = await team({ line: false });
    const person = await other.signIn(dara);
    expect((await person.api("GET", "/api/session?sign_in=other_account")).json.server.problem).toBeNull();
  });

  it("keeps five sessions for a person at most: the oldest goes", async () => {
    const { genba, fake, dara, engine } = await team({ line: false });
    const sessions: Seated[] = [];
    for (let count = 0; count < SESSIONS_EACH + 1; count++) {
      fake.advance(61);
      sessions.push(await genba.signIn(dara));
    }
    expect(Object.keys(stateOf(engine).team.sessions)).toHaveLength(SESSIONS_EACH);
    expect((await sessions[0].api("GET", "/api/floor")).status).toBe(401);
    for (const session of sessions.slice(1)) expect((await session.api("GET", "/api/floor")).status).toBe(200);
  });

  it("has no session for a person whose key it does not hold, whatever the data file says of their session", async () => {
    const { genba, dara, sam, engine } = await team({ line: false });
    const person = await genba.signIn(dara);
    const other = await genba.signIn(sam);
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
    // The key is gone and the session is still written down, as in a file put back from two copies.
    engine.ctx.data.changeTeam((kept) => {
      kept.people[dara] = { ...kept.people[dara], kept: null };
    });
    expect(Object.values(stateOf(engine).team.sessions).map((one) => (one as { person: string }).person).sort()).toEqual([dara, sam].sort());
    const refused = await person.api("GET", "/api/floor");
    expect(refused.status).toBe(401);
    expect(refused.json.error).toEqual({ code: "signed_out", sentence: "Sign in to use this Genba." });
    expect((await person.api("GET", "/api/session")).json.server.viewer).toBeNull();
    expect((await other.api("GET", "/api/floor")).status).toBe(200);
  });

  it("leaves someone signed in when the new key asked for early is refused for their role: the key in hand works until it ends", async () => {
    const { genba, fake, dara, engine } = await team({ line: false });
    const person = await genba.signIn(dara);
    const asked = (): number => fake.seen.filter((call) => call === "POST /oauth/key").length;
    // An admin of the project takes the role away, and the key the person has ends in six days.
    (fake.world.people.find((one) => one.id === dara) as { role: string }).role = "user";
    const key = [...fake.world.keys.values()].find((one) => one.person === dara && !one.off)!;
    key.until = fake.world.clock.now + RENEW_BEFORE_MS - 86_400_000;
    engine.ctx.data.changeTeam((kept) => void (kept.people[dara].key_until = new Date(key.until).toISOString()));
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
    // Sensei is asked for a new key and gives none. The key in hand still reads, so the person stays, and can only look.
    await vi.waitFor(() => expect(asked()).toBe(2));
    await new Promise((done) => setTimeout(done, 30));
    expect(key.off).toBe(false);
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
    expect(await levelOf(person)).toBe("see");
    // It is not asked with every request.
    for (let count = 0; count < 5; count++) await person.api("GET", "/api/floor");
    expect(asked()).toBe(2);
    // The key ends. Now there is nothing to stay with, and the sign-in page says why.
    key.until = fake.world.clock.now - 1000;
    fake.advance(ROLE_EVERY_MS / 1000 + 1);
    expect((await person.api("GET", "/api/floor")).status).toBe(401);
    expect((await person.api("GET", "/api/session")).json).toMatchObject({ server: { viewer: null, problem: oauth.SIGN_IN_SENTENCES.role_changed } });
  });

  it("makes a new key before the one it holds ends, once, without making anyone wait", async () => {
    const { genba, fake, dara, engine } = await team({ line: false });
    const person = await genba.signIn(dara);
    const first = [...fake.world.keys.values()].find((key) => key.person === dara && !key.off)!;
    const minted = (): number => fake.seen.filter((call) => call === "POST /oauth/key").length;
    expect(minted()).toBe(1);
    // With more than a week left nothing is asked.
    await person.api("GET", "/api/floor");
    expect(minted()).toBe(1);
    // Sensei gave a key that ends in six days.
    const soon = new Date(fake.world.clock.now + RENEW_BEFORE_MS - 86_400_000).toISOString();
    engine.ctx.data.changeTeam((kept) => void (kept.people[dara].key_until = soon));
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
    await vi.waitFor(() => expect(minted()).toBe(2));
    await vi.waitFor(() => expect(Date.parse(stateOf(engine).team.people[dara].key_until)).toBeGreaterThan(Date.parse(soon)));
    expect(first.off).toBe(true);
    // The requests that follow use the new key and ask for no other.
    for (let count = 0; count < 5; count++) await person.api("GET", "/api/floor");
    expect(minted()).toBe(2);
    expect(await levelOf(person)).toBe("answer");
    // When Sensei cannot be reached for it, it is tried again later, not with every request.
    engine.ctx.data.changeTeam((kept) => void (kept.people[dara].key_until = soon));
    fake.failing = { times: 500, status: 503, only: /POST \/token/ };
    const before = fake.seen.filter((call) => call === "POST /token").length;
    const tried = (): number => fake.seen.filter((call) => call === "POST /token").length - before;
    const asked = async (): Promise<number> => {
      for (let count = 0; count < 5; count++) await person.api("GET", "/api/floor");
      await new Promise((done) => setTimeout(done, 30));
      return tried();
    };
    expect(await asked()).toBe(1);
    // Nobody waits for this one, so it is left for ten minutes, longer than the ten seconds of a key someone waits for.
    fake.advance(RENEW_AGAIN_MS / 1000 - 1);
    expect(await asked()).toBe(1);
    fake.advance(2);
    expect(await asked()).toBe(2);
    fake.failing = null;
    expect((await person.api("GET", "/api/session")).json.server.viewer).toMatchObject({ id: dara });
  });

  it("signs out on Sensei too: the sign-in is taken back, the key is switched off, and the browser's cookie is taken away", async () => {
    const { genba, fake, dara, engine } = await team({ line: false });
    const person = await genba.signIn(dara);
    const key = [...fake.world.keys.values()].find((one) => one.person === dara && !one.off)!;
    const bye = await person.api("POST", "/api/session/sign-out");
    expect(bye.json).toEqual({ ok: true, sentence: "You are signed out, here and on Sensei." });
    expect(String(bye.headers["set-cookie"])).toBe("__Host-genba=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure");
    expect(key.off).toBe(true);
    expect([...fake.oauth.grants.values()].every((grant) => grant.revoked)).toBe(true);
    expect(fake.seen.filter((call) => call === "POST /revoke")).toHaveLength(1);
    const kept = stateOf(engine).team;
    expect(kept.sessions).toEqual({});
    expect(kept.people[dara]).toMatchObject({ id: dara, kept: null });
    expect(events(engine, "team.signed_out").map((event) => event.data)).toEqual([{ reached: true }]);
    // Signing out needs the session's token like any write: another site cannot sign a person out.
    const again = await genba.signIn(dara);
    const forged = await genba.raw("POST", "/api/session/sign-out", { cookie: again.cookie, "content-type": "application/json", origin: "https://evil.example" }, "{}");
    expect(forged.status).toBe(403);
    expect((await again.api("GET", "/api/floor")).status).toBe(200);
  });

  it("puts nothing a person holds in an answer, a page, an error, a log, a usage event or a file in the clear", async () => {
    const printed: string[] = [];
    const spies = (["log", "error", "warn", "info"] as const).map((name) => vi.spyOn(console, name).mockImplementation((...said: unknown[]) => void printed.push(said.map(String).join(" "))));
    try {
      const stage = await team({ line: askingLine("Dara Okafor") });
      const { genba, fake, dara, sam, ana, lee, noor, engine } = stage;
      const admin = await genba.signIn(ana);
      const person = await genba.signIn(dara);
      const other = await genba.signIn(sam);
      const item = (await send(stage, 1)).id;
      // Every page's reading, some writes, and each way a request can be refused.
      for (const one of [admin, person, other]) {
        for (const path of ["/api/session", "/api/team", "/api/settings", "/api/floor", "/api/needs-you", "/api/telemetry?limit=200", `/api/items/${item}`, `/api/items/${item}/ask`, `/api/lines/${LINE}/file`, "/api/abilities", "/"]) {
          await one.api("GET", path);
        }
      }
      await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" });
      await other.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
      await person.api("POST", `/api/items/${item}/ask`, { person: sam, note: "Have a look." });
      await person.api("POST", `/api/items/${item}/say`, { text: "x" });
      await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
      const refusedAs = await genba.begin();
      await genba.callback(fake.oauth.approve(refusedAs.location, lee), refusedAs.flow);
      // A person whose role cannot connect stays on Sensei's page, and one who cancels comes back with nothing.
      fake.oauth.connect((await genba.begin()).location, noor);
      const cancelled = await genba.begin();
      await genba.callback(fake.oauth.cancel(cancelled.location), cancelled.flow);
      // A key that ended, a sign-in that was taken back, and a Sensei that is away.
      [...fake.world.keys.values()].find((key) => key.person === dara && !key.off)!.until = 0;
      await person.api("POST", `/api/lines/${LINE}/send`, { issue: 3 });
      fake.switchOff(dara);
      await person.api("POST", `/api/lines/${LINE}/send`, { issue: 4 });
      fake.down = true;
      await admin.api("POST", "/api/stop-all");
      await genba.raw("GET", "/auth/sign-in");
      await admin.api("POST", "/api/session/sign-out");
      fake.down = false;
      await engine.watcher.round();
      engine.ctx.telemetry.save();

      const secrets = held(fake, TEAM_SECRET, fake.key);
      expect(secrets.length).toBeGreaterThan(12);
      const places: Record<string, string> = {
        // The code Sensei sends a browser back with is in the address the browser asks for, as the flow has it:
        // it is good once, for ten minutes, and only with the verifier in this browser's cookie. Genba answers with none of it.
        "what Genba answered": genba.said.join("\n").replace(/^(GET \/auth\/callback\?)\S+/gm, "$1"),
        "what Genba printed": printed.join("\n"),
        "the usage events": JSON.stringify(engine.ctx.telemetry.list(200, 0)),
        "the data folder": readdirSync(engine.ctx.data.dir)
          .filter((name) => name.endsWith(".json"))
          .map((name) => readFileSync(join(engine.ctx.data.dir, name), "utf8"))
          .join("\n"),
      };
      expect(places["what Genba answered"].length).toBeGreaterThan(10_000);
      for (const [where, text] of Object.entries(places)) {
        for (const secret of secrets) expect(text.includes(secret), `${where} holds ${secret.slice(0, 8)}`).toBe(false);
        // Nothing that looks like a key, a token of Sensei's sign-in, or a header that carries one.
        expect(text, where).not.toMatch(/amfs_[A-Za-z0-9_-]{20,}|\b(?:srt|sat|scs|sco)_[A-Za-z0-9_-]{16,}|Bearer |Basic [A-Za-z0-9+/=]{8,}|code_verifier/);
      }
      // What the browser is given is the session and nothing else.
      const cookies = genba.said.join("\n").match(/__Host-genba(?:-flow)?=[^;"]*/g) ?? [];
      expect(cookies.length).toBeGreaterThan(4);
      for (const cookie of cookies) for (const secret of secrets) expect(cookie).not.toContain(secret);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("the three levels", () => {
  /** What each route asks of a person on a server. A route that is added is added here, with its level, or this fails. */
  const LEVELS: Record<string, RouteLevel> = {
    "GET /api/session": "open",
    "POST /api/session/sign-out": "see",
    "POST /api/session/key": "local",
    "POST /api/session/look": "local",
    "GET /api/abilities": "see",
    "GET /api/floor": "see",
    // Home and the path say what Genba keeps, to anyone who may look.
    "GET /api/home": "see",
    "GET /api/path": "see",
    "GET /api/shapes": "see",
    "GET /api/shapes/:shape/estimate": "see",
    "POST /api/lines": "change",
    "GET /api/drafts": "change",
    "POST /api/drafts": "change",
    "GET /api/drafts/:id": "change",
    "DELETE /api/drafts/:id": "change",
    "GET /api/lines/:line": "see",
    "DELETE /api/lines/:line": "change",
    "GET /api/lines/:line/file": "see",
    "PUT /api/lines/:line/file": "change",
    "GET /api/lines/:line/stations/:station": "see",
    "GET /api/lines/:line/items": "see",
    "GET /api/lines/:line/plan": "change",
    "POST /api/lines/:line/on": "change",
    "POST /api/lines/:line/off": "change",
    "POST /api/lines/:line/pause": "change",
    "POST /api/lines/:line/resume": "change",
    "POST /api/lines/:line/send": "answer",
    "POST /api/lines/:line/try": "change",
    "PATCH /api/lines/:line/limits": "change",
    "GET /api/lines/:line/level/plan": "change",
    "POST /api/lines/:line/level": "change",
    "POST /api/lines/:line/offer/decline": "change",
    // The top step, where the merge is offered, is one a developer may set too.
    "GET /api/lines/:line/merge-level/plan": "answer",
    "POST /api/lines/:line/merge-level": "answer",
    "POST /api/lines/:line/merge-level/decline": "answer",
    "GET /api/tries/:id": "see",
    // The lists of what ran and of the tries say what Genba keeps, to anyone who may look.
    "GET /api/tries": "see",
    "GET /api/work": "see",
    "POST /api/stop-all": "change",
    "GET /api/items": "see",
    "GET /api/items/:id": "see",
    "GET /api/items/:id/change": "see",
    "POST /api/items/:id/answer": "answer",
    "GET /api/items/:id/ask": "answer",
    "POST /api/items/:id/ask": "answer",
    "POST /api/items/:id/say": "answer",
    "POST /api/items/:id/cancel": "answer",
    "POST /api/items/:id/outcome": "answer",
    // Allowing a merge, taking the allowance back, and asking for a revert: an admin or a developer, never a viewer.
    "GET /api/items/:id/merge": "answer",
    "POST /api/items/:id/merge": "answer",
    "DELETE /api/items/:id/merge": "answer",
    "POST /api/items/:id/revert": "answer",
    "GET /api/needs-you": "see",
    "GET /api/numbers": "see",
    "GET /api/sources": "see",
    "GET /api/sources/:id/shape": "see",
    "GET /api/sources/:id/items": "see",
    "GET /api/sources/:id/items/:number": "see",
    "POST /api/settings/lines/read": "change",
    "GET /api/team": "see",
    "POST /api/team/people/:id/level": "change",
    "GET /api/settings": "see",
    "PATCH /api/settings/rules": "change",
    "GET /api/telemetry": "see",
    "PUT /api/telemetry": "change",
    "POST /api/telemetry/seen": "see",
  };

  it("has a level for every route of the API, and holds every route to it for someone signed out and for each of the three levels", async () => {
    // Every route has a level, and the table above is the table of the server: none more, none fewer, none changed.
    expect(Object.fromEntries(ROUTES.map((route) => [`${route.method} ${route.path}`, route.level]))).toEqual(LEVELS);
    for (const route of ROUTES) expect(ROUTE_LEVELS, `${route.method} ${route.path}`).toContain(route.level);
    expect(STREAM_LEVEL).toBe("see");
    // Every write that changes a line, a limit or a setting is of the third level, and no write is open.
    for (const route of ROUTES) {
      if (route.method !== "GET") expect(route.level, route.path).not.toBe("open");
    }

    const stage = await team();
    const { genba, fake, ana, dara, sam } = stage;
    const item = (await send(stage, 1)).id;
    const admin = await genba.signIn(ana);
    await genba.signIn(sam);
    expect((await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" })).status).toBe(200);
    const address = (path: string): string =>
      path.replace(":line", LINE).replace(":station", "review").replace(":shape", "fix-it").replace(":number", "1").replace("/api/items/:id", `/api/items/${item}`).replace("/api/team/people/:id", `/api/team/people/${dara}`).replace(":id", UNKNOWN);
    const as: Record<PersonLevel, string> = { see: sam, answer: dara, change: ana };
    let walked = 0;
    for (const route of ROUTES) {
      const name = `${route.method} ${route.path}`;
      const path = address(route.path);
      // Nobody signed in: only what the sign-in page itself reads is answered.
      const nobody = await genba.api(route.method, path, {});
      if (route.level === "open") expect(nobody.status, name).toBe(200);
      else if (route.level === "local") expect(nobody.json, name).toMatchObject({ error: { code: "not_on_a_server" } });
      else expect(nobody.json, name).toEqual({ error: { code: "signed_out", sentence: "Sign in to use this Genba." } });
      expect(nobody.status, name).toBe(route.level === "open" ? 200 : route.level === "local" ? 404 : 401);

      for (const level of PERSON_LEVELS) {
        fake.advance(31);
        // A session of its own each time, so one that a route ended does not count against the next.
        const person = await genba.signIn(as[level]);
        expect(await levelOf(person), name).toBe(level);
        const answer = await person.api(route.method, path, {});
        const code = answer.json?.error?.code;
        if (route.level === "local") {
          expect(answer.status, name).toBe(404);
          expect(code, name).toBe("not_on_a_server");
        } else if (route.level === "open" || mayDo(level, route.level)) {
          // It reached the route: whatever it answered, it was not refused for who asks.
          expect([401, 403], `${name} as ${level}: ${answer.text}`).not.toContain(answer.status);
        } else {
          expect(answer.status, `${name} as ${level}`).toBe(403);
          expect(answer.json, `${name} as ${level}`).toEqual({ error: { code: "level_too_low", sentence: engineWords(stage, as[level], route.level) } });
        }
        walked += 1;
      }
    }
    expect(walked).toBe(ROUTES.length * 3);
    // Each refusal for a level was counted, with the two levels and nothing of who.
    const refused = events(stage.engine, "team.refused");
    expect(refused.length).toBeGreaterThan(40);
    for (const event of refused) expect(Object.keys(event.data).sort()).toEqual(["has", "needs"]);
  }, 120_000);

  /** The words a person of this stage reads when their level is not enough. */
  function engineWords(stage: TeamStage, person: string, needs: RouteLevel): string {
    const lowered = person === stage.sam;
    return refusalWords(needs as PersonLevel, lowered, ["Ana Lima"]);
  }

  it("says who can, in the words a person reads when refused", () => {
    expect(refusalWords("change", false, [])).toBe("Only an admin of the project on Sensei can do this.");
    expect(refusalWords("change", false, ["Ana Lima"])).toBe("Only an admin of the project on Sensei can do this. Ana Lima is one.");
    expect(refusalWords("change", true, ["Ana Lima", "Mio Tanaka", "Zed"])).toBe("Only an admin of the project on Sensei can do this. Ana Lima and Mio Tanaka are.");
    expect(refusalWords("answer", true, ["Ana Lima"])).toBe("An admin set you to see only here. Ask an admin to change it back. Ana Lima is one.");
    expect(refusalWords("answer", false, ["Ana Lima"])).toBe("You can see this Genba and change nothing in it. A developer or an admin of the project on Sensei can do this.");
  });

  it("gives the stream of changes to people who are signed in only, four pages each, and closes a person's pages when they sign out", async () => {
    const { genba, dara, sam } = await team({ line: false });
    expect((await listen(genba, "")).status).toBe(401);
    expect((await listen(genba, `${SESSION}=made.up`)).status).toBe(401);
    const person = await genba.signIn(dara);
    const other = await genba.signIn(sam);
    const open = [];
    for (let count = 0; count < STREAMS_EACH; count++) open.push(await listen(genba, person.cookie));
    expect(open.map((one) => one.status)).toEqual([200, 200, 200, 200]);
    // One more page of hers is one too many. Someone else's is not.
    expect((await listen(genba, person.cookie)).status).toBe(503);
    const theirs = await listen(genba, other.cookie);
    expect(theirs.status).toBe(200);
    expect(genba.server.streams).toBe(STREAMS_EACH + 1);
    await person.api("POST", "/api/session/sign-out");
    await Promise.all(open.map((one) => one.closed));
    await vi.waitFor(() => expect(genba.server.streams).toBe(1));
    theirs.stop();
  });

  it("sends each write a person makes on an item with that person's key: answer, say, ask someone, cancel, outcome and send an item", async () => {
    const stage = await team({ use: fakeWith({ parts: { pull_request: false } }, 12) });
    const { genba, fake, dara, sam, engine } = stage;
    const one = await genba.signIn(dara);
    const two = await genba.signIn(sam);
    const from = fake.calls.length;

    const sent = await one.api("POST", `/api/lines/${LINE}/send`, { issue: 2 });
    expect(sent.status).toBe(200);
    const first: string = sent.json.item.id;
    await pass(stage, 5, 1);
    expect((await two.api("POST", `/api/items/${first}/say`, { text: "Keep the old name." })).status).toBe(200);
    await pass(stage);
    expect((await one.api("POST", `/api/items/${first}/ask`, { person: sam })).status).toBe(200);
    expect((await two.api("POST", `/api/items/${first}/answer`, { decision: "approve" })).status).toBe(200);
    await pass(stage, 5);
    expect((await one.api("POST", `/api/items/${first}/outcome`, { turned_out: "merged" })).status).toBe(200);
    const second: string = (await two.api("POST", `/api/lines/${LINE}/send`, { issue: 3 })).json.item.id;
    expect((await one.api("POST", `/api/items/${second}/cancel`)).status).toBe(200);

    const writes = fake.calls.slice(from).filter((call) => call.call.startsWith("POST /v1/runs"));
    expect(writes.map((call) => [call.call.replace(first, ":first").replace(second, ":second"), call.person])).toEqual([
      ["POST /v1/runs", dara],
      ["POST /v1/runs/:first/say", sam],
      ["POST /v1/runs/:first/ask", dara],
      ["POST /v1/runs/:first/answer", sam],
      ["POST /v1/runs/:first/outcome", dara],
      ["POST /v1/runs", sam],
      ["POST /v1/runs/:second/cancel", dara],
    ]);
    // Reading went with the server's key, apart from each person reading who they are.
    const reads = fake.calls.slice(from).filter((call) => call.call.startsWith("GET "));
    expect(reads.length).toBeGreaterThan(5);
    for (const call of reads) expect(call.person === null || call.call === "GET /v1/me", call.call).toBe(true);
    // Without a person there is no write at all: it is never sent as the server.
    await expect(engine.ctx.write((client) => client.say(second, "as nobody"))).rejects.toMatchObject({ code: "sign_in_again", status: 401 });
    // What the server sends as itself is its own: the usage events, and nothing of an item.
    expect([...new Set(fake.calls.slice(from).filter((call) => call.person === null && !call.call.startsWith("GET ")).map((call) => call.call))]).toEqual(["POST /v1/client-events"]);
  });

  it("never sends a write with another person's key, also when two people act at the same moment", async () => {
    const stage = await team({ issues: 20, line: shapeLine({ limits: { at_once: 20 } }).text });
    const { genba, fake, dara, sam } = stage;
    const one = await genba.signIn(dara);
    const two = await genba.signIn(sam);
    for (let issue = 1; issue <= 12; issue++) fake.label("acme/app", issue, "genba");
    await pass(stage, 400, 6);
    const waiting = stage.engine.ctx.store.allLive().filter((item) => item.state === "needs_person").map((item) => item.id);
    expect(waiting.length).toBeGreaterThanOrEqual(8);
    const from = fake.calls.length;
    // Each of them answers half of what waits, all at once, while the other also says something to the same items.
    const work = waiting.flatMap((id, at) => {
      const [answers, says] = at % 2 === 0 ? [one, two] : [two, one];
      return [
        says.api("POST", `/api/items/${id}/say`, { text: "Look at the totals." }).then((answer) => ({ id, who: says.id, what: "say", status: answer.status })),
        answers.api("POST", `/api/items/${id}/answer`, { decision: "approve" }).then((answer) => ({ id, who: answers.id, what: "answer", status: answer.status })),
        answers.api("GET", "/api/needs-you").then((answer) => ({ id, who: answers.id, what: "read", status: answer.status })),
      ];
    });
    const done = await Promise.all(work);
    // Every answer went through. What was said reached Sensei too, which had nothing working to hear it.
    expect(done.filter((one) => one.what === "answer" && one.status === 200)).toHaveLength(waiting.length);
    const went = done.filter((one) => one.what !== "read");
    const writes = fake.calls.slice(from).filter((call) => call.call.startsWith("POST /v1/runs/"));
    expect(writes).toHaveLength(went.length);
    for (const sentOne of went) {
      const matching = writes.filter((call) => call.call === `POST /v1/runs/${sentOne.id}/${sentOne.what}`);
      expect(matching.map((call) => call.person), `${sentOne.what} of ${sentOne.id}`).toEqual([sentOne.who]);
    }
    expect(writes.every((call) => call.person === dara || call.person === sam)).toBe(true);
    // Each of them was told who they are, and never who the other is.
    const [me, them] = await Promise.all([one.api("GET", "/api/session"), two.api("GET", "/api/session")]);
    expect(me.json.server.viewer.id).toBe(dara);
    expect(them.json.server.viewer.id).toBe(sam);
  });

  it("reads the floor and pushes lines with the server's key, whoever asks", async () => {
    const { genba, fake, ana } = await team({ line: false });
    const admin = await genba.signIn(ana);
    const from = fake.calls.length;
    genba.engine.ctx.folder.write(LINE, shapeLine().text);
    const plan = (await admin.api("GET", `/api/lines/${LINE}/plan`)).json;
    expect((await admin.api("POST", `/api/lines/${LINE}/on`, { digest: plan.digest })).status).toBe(200);
    expect((await admin.api("POST", `/api/lines/${LINE}/pause`)).status).toBe(200);
    expect((await admin.api("POST", "/api/stop-all")).status).toBe(200);
    await genba.engine.watcher.round();
    const made = fake.calls.slice(from);
    expect(made.filter((call) => !call.call.startsWith("GET ")).length).toBeGreaterThan(3);
    for (const call of made) expect(call.person === null || call.call === "GET /v1/me", call.call).toBe(true);
  });

  it("offers nothing on an item to someone who can only see, and counts for each person what waits for them", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { genba, dara, sam, ana, engine } = stage;
    const admin = await genba.signIn(ana);
    const asks = await genba.signIn(dara);
    const sees = await genba.signIn(sam);
    await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" });
    const item = (await send(stage, 1)).id;

    const mine = (await asks.api("GET", `/api/items/${item}`)).json;
    expect(mine).toMatchObject({ sentence: "It waits for you at Review.", waits_for: { you: true }, can: { answer: true, ask: true } });
    const theirs = (await sees.api("GET", `/api/items/${item}`)).json;
    expect(theirs).toMatchObject({ sentence: "It waits for Dara Okafor at Review.", waits_for: { you: false, name: "Dara Okafor" } });
    expect(Object.values(theirs.can)).toEqual(Object.values(theirs.can).map(() => false));
    // The same item, read without anyone, offers what one machine offers: the views do not hold a person over.
    expect(itemDetail(engine.ctx, engine.ctx.store.get(item)!).can.answer).toBe(false);

    const needs = async (person: Seated): Promise<unknown> => {
      const read = (await person.api("GET", "/api/needs-you")).json;
      return { for_you: read.for_you, for_others: read.for_others, can_ask: read.items[0].can_ask, count: (await person.api("GET", "/api/session")).json.needs_you };
    };
    expect(await needs(asks)).toEqual({ for_you: 1, for_others: 0, can_ask: true, count: 1 });
    expect(await needs(sees)).toEqual({ for_you: 0, for_others: 1, can_ask: false, count: 0 });
    expect(await needs(admin)).toEqual({ for_you: 0, for_others: 1, can_ask: true, count: 0 });
    // Someone hands it to Sam on Sensei itself, where he is a developer. Here he can only see: it is not his to answer
    // in Genba, and it does not count as his.
    engine.ctx.data.changeTeam((kept) => void delete kept.lowered[sam]);
    expect((await asks.api("POST", `/api/items/${item}/ask`, { person: sam })).status).toBe(200);
    await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" });
    expect((await sees.api("GET", `/api/items/${item}`)).json.waits_for).toMatchObject({ you: false, name: "Sam Reed" });
    expect(await needs(sees)).toEqual({ for_you: 0, for_others: 1, can_ask: false, count: 0 });
    expect(await needs(asks)).toEqual({ for_you: 0, for_others: 1, can_ask: true, count: 0 });
    // What a person may not do is said to their page with the session, so it can say who can.
    expect((await sees.api("GET", "/api/session")).json.server.cannot).toEqual({
      answer: "An admin set you to see only here. Ask an admin to change it back. Ana Lima is one.",
      change: "Only an admin of the project on Sensei can do this. Ana Lima is one.",
    });
    expect((await asks.api("GET", "/api/session")).json.server.cannot).toEqual({ answer: "", change: "Only an admin of the project on Sensei can do this. Ana Lima is one." });
    expect((await admin.api("GET", "/api/session")).json.server.cannot).toEqual({ answer: "", change: "" });
  });

  it("lets an admin lower a developer to seeing only and put them back, keeps it over a restart, and never holds an admin down", async () => {
    const fake = fakeWith({}, 4);
    const dir = tempDir();
    const first = await team({ use: fake, dir });
    const { ana, sam } = first;
    const admin = await first.genba.signIn(ana);
    const person = await first.genba.signIn(sam);
    expect((await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" })).json).toEqual({ ok: true, sentence: "Sam Reed can only see now." });
    expect(await levelOf(person)).toBe("see");
    expect((await person.api("GET", "/api/session")).json.server.viewer).toMatchObject({ level: "see", lowered: true, role: "developer" });
    expect((await person.api("POST", `/api/lines/${LINE}/send`, { issue: 2 })).json.error).toEqual({
      code: "level_too_low",
      sentence: "An admin set you to see only here. Ask an admin to change it back. Ana Lima is one.",
    });
    // Twice is once.
    await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" });
    expect(events(first.engine, "team.level_lowered").map((event) => event.data)).toEqual([{ to: "see" }]);
    await first.genba.close();

    const second = await startTeam(fake, { dir });
    try {
      expect(await levelOf(await second.seated(sam, person.cookie))).toBe("see");
      // Sensei makes him an admin: what was set here does not hold an admin down.
      (fake.world.people.find((one) => one.id === sam) as { role: string }).role = "admin";
      fake.advance(301);
      const now = await second.seated(sam, person.cookie);
      await now.api("GET", "/api/floor");
      expect((await now.api("GET", "/api/session")).json.server.viewer).toMatchObject({ level: "change", lowered: false });
      (fake.world.people.find((one) => one.id === sam) as { role: string }).role = "developer";
      fake.advance(301);
      await now.api("GET", "/api/floor");
      expect(await levelOf(now)).toBe("see");
      const back = await second.seated(ana, admin.cookie);
      expect((await back.api("POST", `/api/team/people/${sam}/level`, { level: "answer" })).json).toEqual({ ok: true, sentence: "Sam Reed can answer and give a line an issue again." });
      expect(await levelOf(now)).toBe("answer");
      expect(stateOf(second.engine).team.lowered).toEqual({});
    } finally {
      await second.close();
    }
  });

  it("asks Sensei again what it can do only for someone who changes things", async () => {
    const { genba, fake, dara, ana } = await team({ line: false });
    const person = await genba.signIn(dara);
    const admin = await genba.signIn(ana);
    const from = fake.seen.length;
    for (let count = 0; count < 5; count++) expect((await person.api("GET", "/api/abilities?again=1")).status).toBe(200);
    expect(fake.seen.slice(from)).toEqual([]);
    expect((await admin.api("GET", "/api/abilities?again=1")).status).toBe(200);
    expect(fake.seen.slice(from).length).toBeGreaterThan(0);
  });

  it("lets nothing through that only an admin may do while Sensei cannot say who is one, and goes by the last reading for the rest", async () => {
    const { genba, fake, ana, sam, engine } = await team({ line: false });
    const admin = await genba.signIn(ana);
    await genba.signIn(sam);
    fake.down = true;
    // Within half a minute of the last reading, an admin is an admin.
    fake.advance(20);
    expect((await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" })).status).toBe(200);
    fake.advance(20);
    const waits = await admin.api("POST", `/api/team/people/${sam}/level`, { level: "answer" });
    expect(waits.status).toBe(503);
    expect(waits.json.error).toEqual({ code: "sensei_unreachable", sentence: "Genba cannot reach Sensei to check what you may do. Try again in a moment." });
    expect(Object.keys(stateOf(engine).team.lowered)).toEqual([sam]);
    // Looking goes on, also after five minutes without Sensei, and nobody is signed out.
    fake.advance(301);
    expect((await admin.api("GET", "/api/team")).status).toBe(200);
    expect(await levelOf(admin)).toBe("change");
    fake.down = false;
    expect((await admin.api("POST", `/api/team/people/${sam}/level`, { level: "answer" })).status).toBe(200);
    expect(stateOf(engine).team.lowered).toEqual({});
  });
});

// Genba's own asking: what it does on a Sensei that does not ask the person a line names by itself, and what
// stays behind the Sensei that does. `test/asks-policy.test.ts` holds the Sensei that asks.
describe("who a line asks", () => {
  it("reads asks on the line and on a station, and says at its line of the file what it cannot read", () => {
    const text = askingLine("Dara Okafor");
    const whole = parseLine(text, LINE, `lines/${LINE}.yaml`);
    expect(whole.problems).toEqual([]);
    expect(whole.line?.asks).toEqual([{ station: null, name: "Dara Okafor", line: 4 }]);
    const both = parseLine(askingLine("Sam Reed", "Review").replace("repo: acme/app", "repo: acme/app\nasks: Dara Okafor"), LINE, `lines/${LINE}.yaml`);
    expect(both.problems).toEqual([]);
    expect(both.line?.asks).toMatchObject([
      { station: null, name: "Dara Okafor" },
      { station: "review", name: "Sam Reed" },
    ]);
    // A line that names nobody has no such part at all, as before.
    expect(parseLine(shapeLine().text, LINE, `lines/${LINE}.yaml`).line).not.toHaveProperty("asks");
    for (const bad of ["asks: [Dara, Sam]", "asks: 7", 'asks: ""', `asks: ${"x".repeat(121)}`, "asks:\n  name: Dara"]) {
      const parsed = parseLine(shapeLine().text.replace("repo: acme/app", `repo: acme/app\n${bad}`), LINE, `lines/${LINE}.yaml`);
      expect(parsed.problems, bad).toEqual([{ line: 4, sentence: "`asks` must be the name of one person of the project on Sensei, or their id." }]);
    }
  });

  it("finds the person among the project's people, and shows at that line of the file a name that is nobody's, two people's, or of someone who cannot answer", async () => {
    const fake = fakeWith({}, 4);
    fake.person({ name: "Alex Kim" });
    const twin = fake.person({ name: "Alex Kim" }).id;
    const { genba, dara, ana, noor } = await team({ use: fake, line: false });
    const admin = await genba.signIn(ana);
    const file = async (who: string, station?: string): Promise<{ problems: unknown; asks: unknown; notes?: unknown }> => {
      genba.engine.ctx.folder.write(LINE, askingLine(who, station));
      const read = (await admin.api("GET", `/api/lines/${LINE}/file`)).json;
      return { problems: read.problems, asks: read.asks, notes: read.notes };
    };
    expect(await file("Dara Okafor")).toEqual({ problems: [], asks: [{ station: null, who: "Dara Okafor", found: true }], notes: undefined });
    // Whatever its capitals and spaces, and by id.
    expect((await file("  dara   OKAFOR ")).asks).toEqual([{ station: null, who: "Dara Okafor", found: true }]);
    expect((await file(dara)).asks).toEqual([{ station: null, who: "Dara Okafor", found: true }]);
    expect((await file(twin)).asks).toEqual([{ station: null, who: "Alex Kim", found: true }]);
    expect(await file("Nobody Here")).toEqual({
      problems: [{ line: 4, sentence: "`asks` names Nobody Here, and nobody of the project on Sensei is called that. Write the name as Sensei shows it, or the person's id." }],
      asks: [{ station: null, who: "Nobody Here", found: false }],
      notes: undefined,
    });
    expect((await file("Alex Kim")).problems).toEqual([{ line: 4, sentence: "`asks` names Alex Kim, and 2 people of the project are called that. Write the id of one instead." }]);
    expect((await file("Noor Haddad")).problems).toEqual([{ line: 4, sentence: "`asks` names Noor Haddad, who cannot answer a line's questions on Sensei. Name someone who can." }]);
    expect((await file(UNKNOWN)).problems).toHaveLength(1);
    // On a station, the problem is at the station's line.
    const station = await file("Nobody Here", "Review");
    expect(station.problems).toHaveLength(1);
    expect((station.problems as { line: number }[])[0].line).toBeGreaterThan(20);
    expect(station.asks).toEqual([{ station: "Review", who: "Nobody Here", found: false }]);
    // A name nobody has stops nothing: the line can still be turned on, and the page of the team shows it.
    const plan = await admin.api("GET", `/api/lines/${LINE}/plan`);
    expect(plan.json.can_turn_on).toBe(true);
    const view = (await admin.api("GET", "/api/team")).json;
    expect(view.asks).toEqual([{ line: LINE, name: "Issues to pull requests", asks: [{ said: "Nobody Here", station: "Review", person: null, label: null, problem: expect.stringContaining("nobody of the project") }] }]);
    expect(noor).toBeDefined();
  });

  it("hands the question to the person the line names when an item starts to wait: once for each wait, never over a person, and again at the next wait", async () => {
    const stage = await team({ line: askingLine("Dara Okafor"), asks_policy: false });
    const { fake, engine, dara, sam, genba } = stage;
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    expect(asked(fake, step).map((event) => event.data.user_id)).toEqual([dara]);
    const rounds = async (times: number): Promise<void> => {
      for (let round = 0; round < times; round++) {
        fake.advance(30);
        await engine.watcher.round();
      }
    };
    await rounds(6);
    expect(asked(fake, step)).toHaveLength(1);
    expect(fake.seen.filter((call) => call === `POST /v1/runs/${item}/ask`)).toHaveLength(1);
    expect(events(engine, "line.asked").map((event) => ({ line: event.line, run_id: event.run_id, station: event.station, data: event.data }))).toEqual([
      { line: LINE, run_id: item, station: "review", data: { from: "line" } },
    ]);

    // She hands it on to Sam. The line does not take it back.
    const person = await genba.signIn(dara);
    expect((await person.api("POST", `/api/items/${item}/ask`, { person: sam })).status).toBe(200);
    await rounds(6);
    expect(asked(fake, step).map((event) => event.data.user_id)).toEqual([dara, sam]);

    // Sam says what to change. The item comes back to Review: a new wait, handed on once more.
    const other = await genba.signIn(sam);
    expect((await other.api("POST", `/api/items/${item}/answer`, { decision: "correct", text: "Keep the old name." })).status).toBe(200);
    await pass(stage, 200, 4);
    await rounds(4);
    expect(engine.ctx.store.get(item)?.state).toBe("needs_person");
    const all = Object.values(fake.world.runs.get(item)?.children ?? {}).flatMap((id) => asked(fake, id));
    expect(all.map((event) => event.data.user_id)).toEqual([dara, sam, dara]);
    expect(events(engine, "line.asked")).toHaveLength(2);
  });

  it("leaves a question a person handed on where they put it, also when the line's file names someone only afterwards", async () => {
    const stage = await team();
    const { fake, engine, genba, ana, sam } = stage;
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    const admin = await genba.signIn(ana);
    expect((await admin.api("POST", `/api/items/${item}/ask`, { person: sam })).status).toBe(200);
    // The file names Dara now. This wait was never Genba's to hand on, and a person moved it.
    engine.ctx.folder.write(LINE, askingLine("Dara Okafor"));
    expect(Object.keys(stateOf(engine).team.handed)).toEqual([]);
    for (let round = 0; round < 6; round++) {
      fake.advance(30);
      await engine.watcher.round();
    }
    expect(asked(fake, step).map((event) => event.data.user_id)).toEqual([sam]);
    expect(callsOf(fake, null).filter((call) => /\/ask$/.test(call))).toEqual([]);
    expect(events(engine, "line.asked")).toEqual([]);
    expect(Object.keys(stateOf(engine).team.handed)).toEqual([item]);
  });

  it("stops handing on at the first question a Sensei without the route does not take", async () => {
    const made = fakeWith({}, 12);
    let tried = 0;
    // A Sensei that lists its people and has no route to hand a question on.
    const without: FetchLike = async (url, init) => {
      if (init.method === "POST" && new URL(url).pathname.endsWith("/ask")) {
        tried += 1;
        return { status: 404, body: null, text: async () => JSON.stringify({ error: { code: "not_found", message: "Not found." } }) };
      }
      return made.fetch(url, init);
    };
    const stage = await team({ use: made, fetch: without, line: askingLine("Dara Okafor"), asks_policy: false });
    await send(stage, 1);
    expect(tried).toBe(1);
    expect(stage.engine.ctx.have.ask_someone).toBe(false);
    await send(stage, 2);
    await send(stage, 3);
    expect(tried).toBe(1);
    expect(events(stage.engine, "line.asked")).toEqual([]);
    // The items wait as they did, and are answered as before.
    expect(stage.engine.ctx.store.allLive().filter((one) => one.state === "needs_person")).toHaveLength(3);
  });

  it("asks the person a station names before the one the line names, and nobody when the name is nobody's", async () => {
    const text = askingLine("Sam Reed", "Review").replace("repo: acme/app", "repo: acme/app\nasks: Dara Okafor");
    const stage = await team({ line: text, asks_policy: false });
    const { fake, sam, engine } = stage;
    const item = (await send(stage, 1)).id;
    expect(asked(fake, stepOf(fake, item)).map((event) => event.data.user_id)).toEqual([sam]);
    expect(events(engine, "line.asked").map((event) => event.data)).toEqual([{ from: "station" }]);

    // A station that names nobody Sensei has: the question stays with whoever it waited for, and nothing is sent.
    const other = await team({ line: askingLine("Nobody Here", "Review").replace("repo: acme/app", "repo: acme/app\nasks: Dara Okafor"), asks_policy: false });
    const second = (await send(other, 1)).id;
    expect(asked(other.fake, stepOf(other.fake, second))).toEqual([]);
    expect(other.fake.seen.filter((call) => /\/ask$/.test(call))).toEqual([]);
  });

  it("does not hand on what already waits for the named person, or anything on a Sensei that cannot ask", async () => {
    // The question waits for the person who made the server's key, and the line names that person.
    const mine = await team({ line: askingLine("Ana Lima"), asks_policy: false });
    const item = (await send(mine, 1)).id;
    expect(mine.fake.seen.filter((call) => /\/ask$/.test(call))).toEqual([]);
    expect(Object.keys(stateOf(mine.engine).team.handed)).toEqual([item]);

    const without = await team({ use: fakeWith({ parts: { people: false } }, 4), line: askingLine("Dara Okafor") });
    await send(without, 1);
    expect(without.fake.seen.filter((call) => /\/ask$/.test(call))).toEqual([]);
  });

  it("names that person for a line that stops itself too: the stop is theirs first, and everyone else sees whose it is", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { genba, dara, sam, engine } = stage;
    await fail(stage, 1, 2, 3);
    expect(engine.ctx.data.line(LINE).stops?.at(-1)).toMatchObject({ asks: dara });
    const asks = await genba.signIn(dara);
    const other = await genba.signIn(sam);
    const stopped = async (person: Seated): Promise<Record<string, unknown>> => {
      const read = (await person.api("GET", "/api/needs-you")).json;
      const need = read.items.find((one: { kind: string }) => one.kind === "line");
      return { for_you: read.for_you, for_others: read.for_others, told: need.stopped.told, for_other: need.for_other, count: (await person.api("GET", "/api/session")).json.needs_you };
    };
    expect(await stopped(asks)).toEqual({ for_you: 1, for_others: 0, told: "Dara Okafor", for_other: undefined, count: 1 });
    expect(await stopped(other)).toEqual({ for_you: 0, for_others: 1, told: "Dara Okafor", for_other: "Dara Okafor", count: 0 });
    // A line that names nobody stops for whoever can resume it: an admin.
    const plain = await team();
    await fail(plain, 1, 2, 3);
    expect(plain.engine.ctx.data.line(LINE).stops?.at(-1)?.asks ?? null).toBeNull();
    expect(await stopped(await plain.genba.signIn(plain.sam))).toMatchObject({ for_you: 0, for_others: 1, told: undefined, for_other: "an admin", count: 0 });
    expect(await stopped(await plain.genba.signIn(plain.ana))).toMatchObject({ for_you: 1, for_others: 0, for_other: undefined, count: 1 });
  });
});

describe("lines kept in a repository", () => {
  const repoOf = (dir: string) => ({ url: dir, shown: "example.com/acme/lines", token: null, branch: null, folder: "" });
  const limited = (a_day: number): string => shapeLine({ limits: { at_once: 5, a_day } }).text;

  it("reads the lines from the repository, lets an admin turn a new one on once, and then follows the file without asking", async () => {
    const repo = tempDir("genba-test-repo-");
    makeLinesRepo(repo, [{ id: LINE, text: limited(20) }]);
    const { genba, fake, ana, dara, engine } = await team({ line: false, config: { repo: repoOf(repo) } });
    const read = await engine.readLines();
    expect(read).toMatchObject({ ok: true, lines: 1, changed: 1 });
    const admin = await genba.signIn(ana);
    const person = await genba.signIn(dara);
    const floor = (await person.api("GET", "/api/floor")).json;
    expect(floor.items.map((line: { id: string; state: string }) => [line.id, line.state])).toEqual([[LINE, "not_pushed"]]);
    // A new line runs nothing until an admin turns it on, once.
    expect(fake.rules.list()).toEqual([]);
    const plan = (await admin.api("GET", `/api/lines/${LINE}/plan`)).json;
    expect((await admin.api("POST", `/api/lines/${LINE}/on`, { digest: plan.digest })).status).toBe(200);
    expect(fake.rules.list()).toHaveLength(1);

    // A pull request is merged there: the line on Sensei follows, and nobody is asked.
    const before = JSON.stringify(fake.world.agents.get("genba-issues-to-prs")?.versions.at(-1)?.definition);
    makeLinesRepo(repo, [{ id: LINE, text: limited(7) }], "Fewer a day");
    const pushes = fake.calls.length;
    const pressed = await admin.api("POST", "/api/settings/lines/read");
    expect(pressed.json).toEqual({ ok: true, sentence: "The lines were read again. 1 line is there now." });
    expect(engine.ctx.line(LINE)?.line?.limits.a_day).toBe(7);
    expect(engine.ctx.data.line(LINE).pushed?.digest).toBe(engine.ctx.line(LINE)?.compiled?.digest);
    expect(JSON.stringify(fake.world.agents.get("genba-issues-to-prs")?.versions.at(-1)?.definition) === before && fake.calls.length === pushes).toBe(false);
    // It went with the server's key.
    expect(fake.calls.slice(pushes).every((call) => call.person === null || call.call === "GET /v1/me")).toBe(true);
    expect(events(engine, "lines.read").reverse().map((event) => event.data)).toEqual([
      { ok: true, lines: 1, changed: 1, problems: 0, sent: 0 },
      { ok: true, lines: 1, changed: 1, problems: 0, sent: 1 },
    ]);
    // Nothing changed there: nothing is sent, and it says so.
    const quiet = fake.calls.length;
    expect((await admin.api("POST", "/api/settings/lines/read")).json.sentence).toBe("Nothing changed in the repository.");
    expect(fake.calls.slice(quiet).filter((call) => !call.call.startsWith("GET "))).toEqual([]);
    // Only someone who changes things makes Genba read it.
    expect((await person.api("POST", "/api/settings/lines/read")).json.error.code).toBe("level_too_low");
    const view = (await person.api("GET", "/api/team")).json.server.lines;
    expect(view).toMatchObject({ kept: "git", where: "example.com/acme/lines", problem: null, count: 1 });
    expect(view.read_at).toMatch(/^2026-/);
  });

  it("does not let a page change a line's text: every such write says the line is changed with a pull request there", async () => {
    const repo = tempDir("genba-test-repo-");
    makeLinesRepo(repo, [{ id: LINE, text: limited(20) }]);
    const { genba, ana, engine } = await team({ line: false, config: { repo: repoOf(repo) } });
    await engine.readLines();
    const admin = await genba.signIn(ana);
    const plan = (await admin.api("GET", `/api/lines/${LINE}/plan`)).json;
    expect((await admin.api("POST", `/api/lines/${LINE}/on`, { digest: plan.digest })).status).toBe(200);
    const file = (await admin.api("GET", `/api/lines/${LINE}/file`)).json;
    expect(file.kept_in).toBe("This line is kept in example.com/acme/lines. Change it with a pull request there.");
    const refusal = { error: { code: "kept_in_git", sentence: "This line is kept in example.com/acme/lines. Change it with a pull request there." } };
    const tries = [
      await admin.api("PUT", `/api/lines/${LINE}/file`, { text: limited(3) }),
      await admin.api("PATCH", `/api/lines/${LINE}/limits`, { a_day: 3 }),
      await admin.api("POST", `/api/lines/${LINE}/level`, { to: "proposes" }),
    ];
    // A line that is off cannot be removed from a page either.
    expect((await admin.api("POST", `/api/lines/${LINE}/off`)).status).toBe(200);
    tries.push(await admin.api("DELETE", `/api/lines/${LINE}`));
    for (const answer of tries) {
      expect(answer.status).toBe(409);
      expect(answer.json).toEqual(refusal);
    }
    const made = await admin.api("POST", "/api/lines", { shape: "fix-it", name: "Another", repo: "acme/app", starts_when: { issue_labeled: "x" } });
    expect(made.json).toEqual({ error: { code: "kept_in_git", sentence: "The lines are kept in example.com/acme/lines. Add a line with a pull request there." } });
    expect(readFileSync(join(engine.ctx.repo!.dir, "lines", `${LINE}.yaml`), "utf8")).toBe(limited(20));
    expect(readdirSync(join(engine.ctx.repo!.dir, "lines"))).toEqual([`${LINE}.yaml`]);
    const session = (await admin.api("GET", "/api/session")).json;
    expect(session.server.lines_kept_in).toBe("example.com/acme/lines");
    expect((await admin.api("GET", "/api/settings")).json.lines_kept_in).toMatchObject({ where: "example.com/acme/lines", sentence: "The lines are kept in example.com/acme/lines. Change one with a pull request there." });
  });

  it("stops nothing that runs when a file in the repository is bad, or the repository cannot be read, and shows the problem", async () => {
    const repo = tempDir("genba-test-repo-");
    makeLinesRepo(repo, [{ id: LINE, text: limited(20) }]);
    const stage = await team({ line: false, config: { repo: repoOf(repo) } });
    const { genba, fake, ana, engine } = stage;
    await engine.readLines();
    const admin = await genba.signIn(ana);
    const plan = (await admin.api("GET", `/api/lines/${LINE}/plan`)).json;
    await admin.api("POST", `/api/lines/${LINE}/on`, { digest: plan.digest });
    const pushed = engine.ctx.data.line(LINE).pushed?.digest;

    // Someone merges a file that cannot be read, and a second one beside it.
    makeLinesRepo(repo, [
      { id: LINE, text: limited(20).replace("repo: acme/app", "repo: not a repository") },
      { id: "another", text: "name: [unclosed\n" },
    ]);
    const from = fake.calls.length;
    expect(await engine.readLines()).toMatchObject({ ok: true, lines: 2 });
    expect(fake.calls.slice(from).filter((call) => !call.call.startsWith("GET "))).toEqual([]);
    expect(engine.ctx.data.line(LINE)).toMatchObject({ on: true });
    expect(engine.ctx.data.line(LINE).pushed?.digest).toBe(pushed);
    expect(fake.rules.list()).toHaveLength(1);
    // The line still takes items as it was.
    const item = await send(stage, 1);
    expect(item.line).toBe(LINE);
    const file = (await admin.api("GET", `/api/lines/${LINE}/file`)).json;
    expect(file.problems).toEqual([{ line: 3, sentence: "`repo` must be a GitHub repository written as owner/name, such as acme/app." }]);
    const floor = (await admin.api("GET", "/api/floor")).json;
    expect(floor.items.map((line: { id: string }) => line.id).sort()).toEqual(["another", LINE]);
    expect(events(engine, "lines.read").at(0)?.data).toMatchObject({ ok: true, lines: 2, problems: 2, sent: 0 });

    // A file that reads well and that Sensei would not take, here for a repository it is not connected to: not sent either.
    makeLinesRepo(repo, [{ id: LINE, text: limited(20).replace("repo: acme/app", "repo: acme/elsewhere") }]);
    const then = fake.calls.length;
    expect(await engine.readLines()).toMatchObject({ ok: true, lines: 1 });
    expect(engine.ctx.line(LINE)?.problems).toEqual([]);
    expect((await admin.api("GET", `/api/lines/${LINE}/plan`)).json).toMatchObject({ can_turn_on: false, blockers: ["acme/elsewhere is not connected to Sensei. Connect it on Sensei, then turn the line on."] });
    expect(fake.calls.slice(then).filter((call) => !call.call.startsWith("GET "))).toEqual([]);
    expect(engine.ctx.data.line(LINE).pushed?.digest).toBe(pushed);
    expect(events(engine, "lines.read").at(0)?.data).toMatchObject({ ok: true, problems: 0, sent: 0 });

    // The file is put right: the line follows again.
    makeLinesRepo(repo, [{ id: LINE, text: limited(9) }]);
    expect(await engine.readLines()).toMatchObject({ ok: true, lines: 1 });
    expect(engine.ctx.data.line(LINE).pushed?.digest).not.toBe(pushed);
    expect(engine.ctx.line("another")).toBeUndefined();

    // The repository goes away: what Genba copied stays, the line runs on, and the page says why it is not read.
    const gone = await team({ line: false, config: { repo: repoOf(join(tempDir(), "gone")) } });
    const failed = await gone.engine.readLines(true);
    expect(failed).toMatchObject({ ok: false });
    const boss = await gone.genba.signIn(gone.ana);
    const pressed = await boss.api("POST", "/api/settings/lines/read");
    expect(pressed.status).toBe(502);
    expect(pressed.json.error.code).toBe("lines_not_read");
    expect(pressed.json.error.sentence).toMatch(/^Genba could not read example\.com\/acme\/lines\. /);
    expect((await boss.api("GET", "/api/floor")).status).toBe(200);
  });
});

describe("what a server is told when it starts", () => {
  const good = { GENBA_URL: "https://genba.example.com", GENBA_SECRET: TEAM_SECRET };

  it("needs its own address, over https unless it is this machine", () => {
    expect(readServerConfig({ GENBA_SECRET: TEAM_SECRET })).toEqual({ problem: "A server needs GENBA_URL, the address people open it at, such as https://genba.example.com." });
    expect(readUrl("genba.example.com")).toEqual({ problem: "GENBA_URL is not an address. Write it as https://genba.example.com." });
    expect(readUrl("http://genba.example.com")).toEqual({ problem: "GENBA_URL must start with https://. Only an address on this machine may be http://." });
    expect(readUrl("ftp://127.0.0.1")).toHaveProperty("problem");
    expect(readUrl("https://ana:pw@genba.example.com")).toEqual({ problem: "GENBA_URL must not hold a name or a password." });
    for (const more of ["https://genba.example.com/app", "https://genba.example.com/?a=1", "https://genba.example.com/#x"]) {
      expect(readUrl(more)).toEqual({ problem: "GENBA_URL is an address with nothing after the host, such as https://genba.example.com." });
    }
    for (const local of ["http://127.0.0.1:4790", "http://localhost:4790", "http://[::1]:4790"]) expect(readUrl(local)).not.toHaveProperty("problem");
    expect(readServerConfig({ ...good, GENBA_URL: "https://genba.example.com/" })).toEqual({
      config: { url: "https://genba.example.com", origin: "https://genba.example.com", host: "genba.example.com", https: true, secret: TEAM_SECRET, behindProxy: false, repo: null },
    });
    expect(readServerConfig({ ...good, GENBA_URL: "http://127.0.0.1:4790" })).toMatchObject({ config: { host: "127.0.0.1:4790", https: false } });
  });

  it("refuses a secret that is missing or short, with one sentence that says how to make one", () => {
    expect(readServerConfig({ GENBA_URL: good.GENBA_URL })).toEqual({ problem: "A server needs GENBA_SECRET to sign sessions and encrypt what it keeps. Make one with: openssl rand -base64 32" });
    expect(secretProblem("   ")).toBe("A server needs GENBA_SECRET to sign sessions and encrypt what it keeps. Make one with: openssl rand -base64 32");
    expect(secretProblem("x".repeat(31))).toBe("GENBA_SECRET is too short. It needs 32 characters or more. Make one with: openssl rand -base64 32");
    expect(secretProblem("x".repeat(64))).toBe("GENBA_SECRET is one sign over and over. Make one with: openssl rand -base64 32");
    expect(secretProblem(TEAM_SECRET)).toBeNull();
    expect(() => new Sealer("short")).toThrow("GENBA_SECRET is too short.");
    // The secret is never part of what is said about it.
    for (const secret of ["x".repeat(31), "abc".repeat(9)]) expect(secretProblem(secret)).not.toContain(secret);
  });

  it("believes a proxy only when told one stands in front, and answers only at its own address", async () => {
    expect(readServerConfig(good)).toMatchObject({ config: { behindProxy: false } });
    for (const yes of ["1", "true", "YES", " on "]) expect(readServerConfig({ ...good, GENBA_BEHIND_PROXY: yes })).toMatchObject({ config: { behindProxy: true } });
    for (const no of ["0", "false", "", "no", "2"]) expect(readServerConfig({ ...good, GENBA_BEHIND_PROXY: no })).toMatchObject({ config: { behindProxy: false } });

    // Not behind a proxy: what a sender writes about https changes nothing.
    const alone = await team({ line: false });
    const said = await alone.genba.raw("GET", "/api/session", { "x-forwarded-proto": "http" });
    expect(said.status).toBe(200);
    // Behind one: what came to the proxy in the clear is sent to https, and a write is not answered at all.
    const behind = await team({ line: false, config: { behindProxy: true } });
    const page = await behind.genba.raw("GET", "/needs-you?at=7", { "x-forwarded-proto": "http" });
    expect(page.status).toBe(308);
    expect(page.headers.location).toBe("https://genba.test/needs-you?at=7");
    const write = await behind.genba.raw("POST", "/api/telemetry/seen", { "x-forwarded-proto": "http", "content-type": "application/json", origin: "https://genba.test" }, "{}");
    expect(write.status).toBe(400);
    expect(write.json).toEqual({ error: { code: "not_https", sentence: "Genba answers over https only." } });
    expect((await behind.genba.raw("GET", "/api/session", { "x-forwarded-proto": "https" })).status).toBe(200);

    // Any other name for the server is refused, whatever a header says it was forwarded for.
    for (const host of ["evil.example", "genba.test.evil.example", "127.0.0.1", "localhost", "genba.test:8443"]) {
      const answer = await alone.genba.raw("GET", "/api/session", { host, "x-forwarded-host": "genba.test" });
      expect(answer.status, host).toBe(403);
      expect(answer.json).toEqual({ error: { code: "wrong_host", sentence: "This Genba answers only at its own address." } });
    }
    expect((await alone.genba.raw("GET", "/api/session", { host: "GENBA.test" })).status).toBe(200);
  });

  it("is started with genba serve, which takes a host and a port and nothing a demo or a command takes", () => {
    expect(parseArgs(["serve"])).toEqual({ command: { name: "server" }, dir: null, port: null, demo: null, open: false });
    expect(parseArgs(["serve", "--host", "127.0.0.1", "--port", "4790", "--dir", "/data"])).toEqual({ command: { name: "server" }, dir: "/data", port: 4790, demo: null, open: false, host: "127.0.0.1" });
    expect(parseArgs(["serve", "--host=0.0.0.0"])).toMatchObject({ command: { name: "server" }, host: "0.0.0.0" });
    expect(parseArgs(["serve", "--host", "::"])).toMatchObject({ host: "::" });
    expect(parseArgs(["serve", "--host"])).toEqual({ problem: "Give an address of this machine after --host, such as 0.0.0.0 or 127.0.0.1." });
    expect(parseArgs(["serve", "--host", "a b; rm -rf /"])).toHaveProperty("problem");
    expect(parseArgs(["serve", "now"])).toEqual({ problem: "genba serve takes nothing after it." });
    expect(parseArgs(["serve", "--demo"])).toEqual({ problem: "A server is not a demo. For a made-up server use genba --demo=team." });
    expect(parseArgs(["serve", "--yes"])).toHaveProperty("problem");
    expect(parseArgs(["--demo=team"])).toMatchObject({ command: { name: "serve" }, demo: "team" });
    // Without serve, Genba still listens on this machine only.
    expect(parseArgs(["--host", "0.0.0.0"])).toEqual({ problem: "Genba listens on 127.0.0.1 only in this version. It holds a Sensei key, so it is not put on a network." });
  });
});

describe("the usage events of a server", () => {
  it("records a sign-in, a sign-out, a refusal, a lowering, a reading of the lines and a question handed on, each with counts, codes and levels and never who", async () => {
    const repo = tempDir("genba-test-repo-");
    makeLinesRepo(repo, [{ id: LINE, text: askingLine("Dara Okafor") }]);
    // On a Sensei that asks the person by itself Genba hands nothing on, so there is no such event (test/asks-policy.test.ts).
    const stage = await team({ line: false, asks_policy: false, config: { repo: { url: repo, shown: "example.com/acme/lines", token: null, branch: null, folder: "" } } });
    const { genba, fake, ana, dara, sam, lee, engine } = stage;
    await engine.readLines();
    const admin = await genba.signIn(ana);
    const plan = (await admin.api("GET", `/api/lines/${LINE}/plan`)).json;
    await admin.api("POST", `/api/lines/${LINE}/on`, { digest: plan.digest });
    const person = await genba.signIn(dara);
    const other = await genba.signIn(sam);
    const started = await genba.begin();
    await genba.callback(fake.oauth.approve(started.location, lee), started.flow);
    await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" });
    await other.api("POST", "/api/stop-all");
    await person.api("POST", "/api/stop-all");
    await send(stage, 1);
    await person.api("POST", "/api/telemetry/seen", { page: "team" });
    await other.api("POST", "/api/session/sign-out");

    const kinds = ["team.signed_in", "team.signed_out", "team.sign_in_refused", "team.level_lowered", "team.refused", "lines.read", "line.asked"] as const;
    const recorded = engine.ctx.telemetry.list(200, 0).items;
    const of = (kind: string) => recorded.filter((event) => event.kind === kind).reverse();
    expect(of("team.signed_in").map((event) => event.data)).toEqual([
      { level: "change", people: 1 },
      { level: "answer", people: 2 },
      { level: "answer", people: 3 },
    ]);
    expect(of("team.sign_in_refused").map((event) => event.data)).toEqual([{ code: "other_account" }]);
    expect(of("team.level_lowered").map((event) => event.data)).toEqual([{ to: "see" }]);
    expect(of("team.refused").map((event) => event.data)).toEqual([
      { needs: "change", has: "see" },
      { needs: "change", has: "answer" },
    ]);
    expect(of("team.signed_out").map((event) => event.data)).toEqual([{ reached: true }]);
    expect(of("lines.read").map((event) => event.data)).toEqual([{ ok: true, lines: 1, changed: 1, problems: 0, sent: 0 }]);
    expect(of("line.asked").map((event) => event.data)).toEqual([{ from: "line" }]);
    expect(of("page.viewed").map((event) => event.data)).toContainEqual({ page: "team" });

    // No event of a server names anyone: no id of a person, no name, no session, no address.
    const all = JSON.stringify(recorded);
    for (const word of [ana, dara, sam, lee, "Dara", "Okafor", "Sam Reed", "Ana", "Lee Park", "genba.test", "example.com", repo]) expect(all).not.toContain(word);
    for (const kind of kinds) {
      for (const event of of(kind)) {
        if (kind !== "line.asked") expect([event.line, event.rule_id, event.run_id, event.station]).toEqual([null, null, null, null]);
        expect(Object.keys(event.data).every((field) => (ALLOWED_FIELDS[kind] as readonly string[]).includes(field))).toBe(true);
        for (const value of Object.values(event.data)) expect(["number", "boolean", "string"]).toContain(typeof value);
      }
    }
    // What a record could be made to hold beside its own fields is dropped.
    engine.ctx.telemetry.record("team.signed_in", {}, { level: "answer", people: 1, person: dara, name: "Dara Okafor", email: "dara@acme.example" } as never);
    engine.ctx.telemetry.record("team.refused", {}, { needs: "change", has: "see", who: dara, sentence: "Only an admin can." } as never);
    expect(engine.ctx.telemetry.list(2, 0).items.map((event) => event.data)).toEqual([
      { needs: "change", has: "see" },
      { level: "answer", people: 1 },
    ]);
    // On a server they are sent with the server's key, never with a person's.
    await engine.watcher.round();
    await vi.waitFor(() => expect(fake.calls.some((call) => call.call === "POST /v1/client-events")).toBe(true));
    expect(callsOf(fake, null).filter((call) => call === "POST /v1/client-events").length).toBeGreaterThan(0);
    expect(fake.calls.filter((call) => call.call === "POST /v1/client-events" && call.person !== null)).toEqual([]);
    // Only an admin turns them off, for everyone.
    expect((await person.api("PUT", "/api/telemetry", { on: false })).json.error.code).toBe("level_too_low");
    expect((await admin.api("PUT", "/api/telemetry", { on: false })).json).toMatchObject({ on: false });
  });
});

describe("what is written about a server", () => {
  const text = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

  it("names in docs/server.md every thing a server reads from its environment, and how to make the secret", () => {
    const doc = text("docs/server.md");
    const read = new Set<string>();
    for (const file of ["src/team/config.ts", "src/cli/main.ts", "src/signin/config.ts", "src/telemetry/telemetry.ts"]) {
      for (const hit of text(file).matchAll(/\benv\.((?:GENBA|SENSEI)_[A-Z_]+)/g)) read.add(hit[1]);
    }
    // The demo's own switch is for pictures, and the last is how one machine finds a key the sensei command saved.
    for (const not of ["GENBA_DEMO_LINES", "SENSEI_CONFIG"]) read.delete(not);
    expect([...read].sort()).toEqual(["GENBA_BEHIND_PROXY", "GENBA_LINES_BRANCH", "GENBA_LINES_FOLDER", "GENBA_LINES_REPO", "GENBA_LINES_TOKEN", "GENBA_SECRET", "GENBA_TELEMETRY", "GENBA_URL", "SENSEI_API_KEY", "SENSEI_RUNS_URL"]);
    for (const name of read) expect(doc, name).toContain(`| \`${name}\` |`);
    expect(doc).toContain("openssl rand -base64 32");
    expect(doc).toContain("docker run ");
    for (const part of ["## Behind a reverse proxy", "## Upgrade", "## Back up", "## If the volume is lost"]) expect(doc).toContain(part);
  });

  it("builds an image that runs as a user who is not root, keeps its data in a volume, and checks the health route", () => {
    const file = text("Dockerfile");
    expect(file).toMatch(/^USER node$/m);
    expect(file).toMatch(/^VOLUME \/data$/m);
    expect(file).toMatch(/^HEALTHCHECK [\s\S]*\/healthz/m);
    expect(file).toMatch(/^CMD \["serve", "--dir", "\/data", "--port", "4747"\]$/m);
    // Nothing after the user is set runs as root again, and no secret is baked in.
    expect(file.slice(file.lastIndexOf("USER node"))).not.toMatch(/^USER (?!node)/m);
    expect(file).not.toMatch(/GENBA_SECRET|SENSEI_API_KEY|amfs_/);
  });

  it("is written plainly: no long dashes and no exclamation marks", () => {
    for (const name of ["docs/server.md", "docs/stage-2.md"]) {
      const prose = text(name).replace(/```[\s\S]*?```/g, "").replace(/!\[/g, "[");
      expect(prose, name).not.toMatch(/[\u2014\u2013!]/);
    }
    for (const name of ["Dockerfile", "src/signin/oauth.ts", "src/team/team.ts", "src/team/seal.ts", "src/team/asks.ts", "src/team/config.ts", "src/lines/git.ts", "src/web/pages/Team.tsx"]) {
      expect(text(name), name).not.toMatch(/[\u2014\u2013]/);
    }
  });
});
