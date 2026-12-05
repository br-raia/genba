/**
 * Genba's sign-in against Sensei's sign-in as it is built. The first part
 * holds the fake to what Sensei answers, route by route, so the two can be
 * compared. The second holds Genba to what follows from it.
 */
import { mkdirSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import type { FetchLike } from "@senselab-ai/sensei";
import { afterEach, describe, expect, it } from "vitest";
import { askOptions, askSomeone } from "../src/actions/ask.js";
import { DataFolder } from "../src/data/state.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import * as oauth from "../src/signin/oauth.js";
import { readServerConfig, senseiUrlProblem } from "../src/team/config.js";
import { FOUND_FOR_MS, FOUND_TO_GO_MS, MINT_AGAIN_MS, OFF_FOR_MS, ROLE_EVERY_MS } from "../src/team/team.js";
import { stepOf, waiting } from "./asking.js";
import { cookiesSet, fakeWith, tempDir, TEAM_SECRET, type Seated } from "./help.js";
import { events, LINE, pass, send } from "./stage3.js";
import { askingLine, closeAll, levelOf, stateOf, team } from "./teaming.js";

afterEach(closeAll);

const AT = "http://127.0.0.1:1";
const SESSION = "__Host-genba";
const OFF = "Sign-in is not turned on on this Sensei yet, so nobody can sign in to this Genba until whoever runs Sensei turns it on.";
const OVER = "Your sign-in to Sensei is over. Sign in again.";

interface Said {
  status: number;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a test reads whatever came back
  headers?: Record<string, string>;
  html?: string;
}

/** One call to the fake, as it would come over HTTP to Sensei's own address. */
function say(fake: FakeSensei, method: string, path: string, body?: unknown, headers: Record<string, string> = {}, query = ""): Said {
  return fake.handle({ method, path, query: new URLSearchParams(query), headers, body, origin: AT }) as Said;
}

const REGISTRATION = {
  client_name: "A program",
  redirect_uris: ["https://app.example/back"],
  scope: "runs key offline_access",
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
};

interface Program {
  client_id: string;
  client_secret?: string;
  redirect: string;
}

function program(fake: FakeSensei, over: Record<string, unknown> = {}): Program {
  const made = say(fake, "POST", "/register", { ...REGISTRATION, ...over });
  if (made.status !== 201) throw new Error(`not registered: ${JSON.stringify(made.body)}`);
  return { ...made.body, redirect: made.body.redirect_uris[0] };
}

/** The address a program sends a person to, and the verifier it keeps. */
function asking(made: Program, over: Record<string, string> = {}): { address: string; verifier: string } {
  const pkce = oauth.newPkce();
  const query = new URLSearchParams({
    response_type: "code",
    client_id: made.client_id,
    redirect_uri: made.redirect,
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    scope: "runs key offline_access",
    state: "a-state",
    resource: `${AT}/mcp`,
    ...over,
  });
  return { address: `${AT}/authorize?${query.toString()}`, verifier: pkce.verifier };
}

const form = (made: Program, fields: Record<string, string>): Record<string, string> => ({ client_id: made.client_id, ...(made.client_secret ? { client_secret: made.client_secret } : {}), ...fields });

/** A person signs a program in on the fake: the tokens it gets. */
function signedIn(fake: FakeSensei, made: Program, person: string, over: Record<string, string> = {}): { access: string; refresh: string; code: string; verifier: string } {
  const { address, verifier } = asking(made, over);
  const code = new URL(fake.oauth.approve(address, person)).searchParams.get("code") as string;
  const got = say(fake, "POST", "/token", form(made, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: made.redirect }));
  if (got.status !== 200) throw new Error(`no tokens: ${JSON.stringify(got.body)}`);
  return { access: got.body.access_token, refresh: got.body.refresh_token, code, verifier };
}

const keyOf = (fake: FakeSensei, access: string, body: unknown = {}): Said => say(fake, "POST", "/oauth/key", body, { authorization: `Bearer ${access}` });
const live = (fake: FakeSensei, person: string): string[] => [...fake.world.keys.values()].filter((key) => key.person === person && !key.off).map((key) => key.key);
const count = (fake: FakeSensei, call: string, from = 0): number => fake.seen.slice(from).filter((one) => one === call).length;
/** Ends the key Genba holds for a person, as its 90 days would. */
const endKey = (fake: FakeSensei, person: string): void => {
  for (const key of fake.world.keys.values()) if (key.person === person && !key.off) key.until = fake.world.clock.now - 1;
};
/** What Genba keeps for a person, opened. */
function keptOf(engine: { ctx: { team: { sealer: { open(sealed: unknown, about: string): string | null } } | null } }, person: string): { key: string; refresh: string } {
  const state = stateOf(engine as never).team.people[person];
  return JSON.parse(engine.ctx.team!.sealer.open(state.kept, `person:${person}`) as string);
}
const problemOf = async (person: Seated | { api: Seated["api"] }, query = ""): Promise<string | null> => (await person.api("GET", `/api/session${query}`)).json.server.problem;

describe("the fake's sign-in, held to Sensei as it is built", () => {
  it("serves the two discovery documents in Sensei's shape, with its own address, and lists the key scope in neither", () => {
    const fake = fakeWith();
    const about = say(fake, "GET", "/.well-known/oauth-authorization-server");
    expect(about).toEqual({
      status: 200,
      body: {
        issuer: `${AT}/`,
        authorization_endpoint: `${AT}/authorize`,
        token_endpoint: `${AT}/token`,
        registration_endpoint: `${AT}/register`,
        scopes_supported: ["runs", "offline_access"],
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
        revocation_endpoint: `${AT}/revoke`,
        revocation_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
        code_challenge_methods_supported: ["S256"],
      },
      headers: { "cache-control": "public, max-age=3600" },
    });
    expect(say(fake, "GET", "/.well-known/oauth-protected-resource/mcp")).toEqual({
      status: 200,
      body: { resource: `${AT}/mcp`, authorization_servers: [`${AT}/`], scopes_supported: ["runs", "offline_access"], bearer_methods_supported: ["header"] },
      headers: { "cache-control": "public, max-age=3600" },
    });
    // Where a token is changed for a key is in neither document.
    expect(JSON.stringify(about.body)).not.toContain("/oauth/key");
  });

  it("answers 404 on every route of the sign-in while sign-in is off, and nothing else changes", () => {
    const fake = fakeWith();
    fake.oauth.on = false;
    const routes: [string, string][] = [
      ["GET", "/.well-known/oauth-authorization-server"],
      ["GET", "/.well-known/oauth-protected-resource/mcp"],
      ["POST", "/register"],
      ["GET", "/authorize"],
      ["POST", "/token"],
      ["POST", "/revoke"],
      ["POST", "/oauth/key"],
    ];
    for (const [method, path] of routes) expect(say(fake, method, path, {}), path).toEqual({ status: 404, body: { detail: "Not Found" } });
    // The API itself is there as ever.
    expect(say(fake, "GET", "/v1/me", undefined, { authorization: `Bearer ${fake.key}` }).status).toBe(200);
    fake.oauth.on = true;
    expect(say(fake, "GET", "/.well-known/oauth-authorization-server").status).toBe(200);
  });

  it("registers a program as Sensei does: a secret unless it says none, the scopes it may ask for, any address to come back to, and a name cut at 60", () => {
    const fake = fakeWith();
    const plain = say(fake, "POST", "/register", { ...REGISTRATION, client_name: `  A   program\n${"x".repeat(80)}` });
    expect(plain.status).toBe(201);
    expect(plain.body).toMatchObject({ token_endpoint_auth_method: "client_secret_post", scope: "runs key offline_access", redirect_uris: ["https://app.example/back"] });
    expect(plain.body.client_secret).toMatch(/^[0-9a-f]{64}$/);
    expect(plain.body.client_name).toBe(`A program ${"x".repeat(50)}`);
    expect(plain.body.client_name.length).toBe(60);
    // A Basic header is a way Sensei takes too, and a program with no secret gets none.
    expect(say(fake, "POST", "/register", { ...REGISTRATION, token_endpoint_auth_method: "client_secret_basic" }).body).toMatchObject({ token_endpoint_auth_method: "client_secret_basic", client_secret: expect.any(String) });
    const open = say(fake, "POST", "/register", { ...REGISTRATION, token_endpoint_auth_method: "none" });
    expect(open.body.token_endpoint_auth_method).toBe("none");
    expect(open.body).not.toHaveProperty("client_secret");
    // Named no scope: the two a connector always got, which never reach a key.
    expect(say(fake, "POST", "/register", { ...REGISTRATION, scope: undefined }).body.scope).toBe("runs offline_access");
    const refused = (over: Record<string, unknown>): Said => say(fake, "POST", "/register", { ...REGISTRATION, ...over });
    expect(refused({ scope: "runs key admin" })).toMatchObject({ status: 400, body: { error: "invalid_client_metadata", error_description: "Requested scopes are not valid: admin" } });
    expect(refused({ grant_types: ["authorization_code"] })).toMatchObject({ status: 400, body: { error: "invalid_client_metadata" } });
    expect(refused({ response_types: ["token"] })).toMatchObject({ status: 400, body: { error: "invalid_client_metadata" } });
    expect(refused({ redirect_uris: [] })).toMatchObject({ status: 400, body: { error: "invalid_client_metadata" } });
    expect(refused({ token_endpoint_auth_method: "made_up" })).toMatchObject({ status: 400, body: { error: "invalid_client_metadata" } });
    // Sensei has no rule about https for where a person goes back to: a Genba tried on this machine registers, and so would any address.
    for (const address of ["http://127.0.0.1:4801/auth/callback", "http://localhost:4801/auth/callback", "http://genba.example.com/auth/callback"]) {
      expect(refused({ redirect_uris: [address] }).status, address).toBe(201);
    }
  });

  it("refuses a scope a program did not register for before anyone is asked, adds runs to a request for a key, and matches an address on this machine whatever its port", () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const location = (made: Program, over: Record<string, string> = {}): URL => new URL(say(fake, "GET", "/authorize", undefined, {}, new URL(asking(made, over).address).search.slice(1)).headers?.location ?? "", AT);
    // Registered without runs, and asking for it: sent back with `invalid_scope`.
    const narrow = program(fake, { scope: "key offline_access" });
    const back = location(narrow);
    expect(`${back.origin}${back.pathname}`).toBe("https://app.example/back");
    expect(Object.fromEntries(back.searchParams)).toEqual({ error: "invalid_scope", error_description: "Client was not registered with scope runs", state: "a-state" });
    // Asking only for what it registered is taken, and Sensei adds runs itself: a key starts runs.
    const consent = location(narrow, { scope: "key offline_access" });
    expect(consent.pathname).toBe("/oauth/consent");
    const tokens = signedIn(fake, narrow, dara, { scope: "key offline_access" });
    expect([...fake.oauth.grants.values()][0].scopes).toEqual(["key", "offline_access", "runs"]);
    expect(keyOf(fake, tokens.access).status).toBe(201);
    // A program that registered for no key cannot ask for one, and a sign-in without the scope gets none.
    const without = program(fake, { scope: "runs offline_access" });
    expect(location(without).searchParams.get("error")).toBe("invalid_scope");
    const sam = fake.person({ name: "Sam Reed" }).id;
    const runsOnly = signedIn(fake, without, sam, { scope: "runs offline_access" });
    expect(keyOf(fake, runsOnly.access)).toMatchObject({
      status: 403,
      body: { error: "insufficient_scope", error_description: "This sign-in does not cover making a key. Sign in again and ask for the scope key." },
      headers: { "www-authenticate": 'Bearer realm="Sensei", error="insufficient_scope", scope="key"' },
    });
    // A program Sensei does not know, or an address it did not register: said to the person, who is sent nowhere.
    expect(say(fake, "GET", "/authorize", undefined, {}, "client_id=nobody&state=s")).toMatchObject({ status: 400, body: { error: "invalid_request", state: "s" } });
    expect(say(fake, "GET", "/authorize", undefined, {}, new URL(asking(narrow, { redirect_uri: "https://evil.example/back" }).address).search.slice(1))).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    // On this machine the port may differ, the path and the scheme may not.
    const local = program(fake, { redirect_uris: ["http://127.0.0.1:4801/auth/callback"] });
    expect(location(local, { redirect_uri: "http://127.0.0.1:4999/auth/callback" }).pathname).toBe("/oauth/consent");
    expect(say(fake, "GET", "/authorize", undefined, {}, new URL(asking(local, { redirect_uri: "http://127.0.0.1:4999/other" }).address).search.slice(1)).status).toBe(400);
  });

  it("keeps a person whose role cannot connect on its own page with a 403, and sends one who cancels back with access_denied", () => {
    const fake = fakeWith();
    const made = program(fake);
    for (const role of ["user", "ops", "security"]) {
      const reader = fake.person({ name: `A ${role}`, role }).id;
      const stays = fake.oauth.connect(asking(made).address, reader);
      expect(stays.status, role).toBe(403);
      expect(stays.headers?.location).toBeUndefined();
      expect(stays.html).toContain("Your role can read runs but not start them. Ask an admin to connect this.");
      expect(() => fake.oauth.approve(asking(made).address, reader)).toThrow();
    }
    for (const role of ["admin", "owner", "developer"]) {
      const writer = fake.person({ name: `A ${role}`, role }).id;
      expect(fake.oauth.connect(asking(made).address, writer).status, role).toBe(302);
    }
    expect(fake.oauth.grants.size).toBe(3);
    const cancelled = new URL(fake.oauth.cancel(asking(made).address));
    expect(`${cancelled.origin}${cancelled.pathname}`).toBe("https://app.example/back");
    expect(Object.fromEntries(cancelled.searchParams)).toEqual({ error: "access_denied", error_description: "The user declined to connect Sensei.", state: "a-state" });
  });

  it("holds one sign-in for a person and a program: a second code gives a new refresh token, the one before works a minute more, and a code that comes twice takes it all back", () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const made = program(fake);
    const first = signedIn(fake, made, dara);
    const one = keyOf(fake, first.access);
    const second = signedIn(fake, made, dara);
    expect(fake.oauth.grants.size).toBe(1);
    expect(second.refresh).not.toBe(first.refresh);
    const refresh = (token: string): Said => say(fake, "POST", "/token", form(made, { grant_type: "refresh_token", refresh_token: token }));
    // Within the minute the token before still gives an access token, and after it no more.
    expect(refresh(first.refresh).status).toBe(200);
    fake.advance(61);
    expect(refresh(first.refresh)).toMatchObject({ status: 401, body: { error: "invalid_grant", error_description: "refresh token does not exist" } });
    expect(refresh(second.refresh).status).toBe(200);
    // The key before is switched off by the next one of the same sign-in, and named.
    const two = keyOf(fake, second.access);
    expect(two.body.replaces).toBe(one.body.id);
    expect(live(fake, dara)).toEqual([two.body.key]);
    // A code presented a second time: the sign-in is revoked, with its key.
    const again = say(fake, "POST", "/token", form(made, { grant_type: "authorization_code", code: second.code, code_verifier: second.verifier, redirect_uri: made.redirect }));
    expect(again).toMatchObject({ status: 401, body: { error: "invalid_grant", error_description: "authorization code has already been used" } });
    expect(live(fake, dara)).toEqual([]);
    expect(refresh(second.refresh).status).toBe(401);
  });

  it("answers the token route as Sensei does: tokens of Sensei's shape, the secret in the form or in a Basic header, 401 for a grant or a program that is not good, and 400 for another address", () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const made = program(fake);
    const { address, verifier } = asking(made);
    const code = new URL(fake.oauth.approve(address, dara)).searchParams.get("code") as string;
    const fields = { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: made.redirect };
    expect(say(fake, "POST", "/token", { ...fields, client_id: made.client_id, client_secret: "wrong" })).toEqual({
      status: 401,
      body: { error: "invalid_client", error_description: "Client authentication failed" },
      headers: { "cache-control": "no-store", pragma: "no-cache" },
    });
    expect(say(fake, "POST", "/token", form(made, { ...fields, redirect_uri: "https://app.example/other" }))).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    expect(say(fake, "POST", "/token", form(made, { ...fields, code_verifier: "not-the-one" }))).toMatchObject({ status: 401, body: { error: "invalid_grant" } });
    expect(say(fake, "POST", "/token", form(made, { ...fields, grant_type: "password" }))).toMatchObject({ status: 400, body: { error: "unsupported_grant_type" } });
    // The secret in a Basic header, the id in neither place twice.
    const basic = { authorization: `Basic ${Buffer.from(`${made.client_id}:${made.client_secret}`).toString("base64")}` };
    const got = say(fake, "POST", "/token", fields, basic);
    expect(got.status).toBe(200);
    expect(Object.keys(got.body).sort()).toEqual(["access_token", "expires_in", "refresh_token", "scope", "token_type"]);
    expect(got.body).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    expect(got.body.scope.split(" ").sort()).toEqual(["key", "offline_access", "runs"]);
    expect(got.body.access_token).toMatch(/^amfs_at_/);
    expect(got.body.refresh_token).toMatch(/^amfs_rt_/);
    // A code that ran out: two minutes.
    const late = asking(made);
    const old = new URL(fake.oauth.approve(late.address, dara)).searchParams.get("code") as string;
    fake.advance(121);
    expect(say(fake, "POST", "/token", form(made, { ...fields, code: old, code_verifier: late.verifier }))).toMatchObject({ status: 401, body: { error: "invalid_grant", error_description: "authorization code has expired" } });
  });

  it("sends a web client no new refresh token when it refreshes, slides its 30 days, and gives a program with no secret a new one each time", () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const web = program(fake);
    const tokens = signedIn(fake, web, dara);
    const refresh = (made: Program, token: string): Said => say(fake, "POST", "/token", form(made, { grant_type: "refresh_token", refresh_token: token }));
    const again = refresh(web, tokens.refresh);
    expect(again.status).toBe(200);
    expect(Object.keys(again.body).sort()).toEqual(["access_token", "expires_in", "scope", "token_type"]);
    // Used on day 29, it is good for 30 more: on day 58 it still works, and 31 days after its last use it does not.
    fake.advance(29 * 86_400);
    expect(refresh(web, tokens.refresh).status).toBe(200);
    fake.advance(29 * 86_400);
    expect(refresh(web, tokens.refresh).status).toBe(200);
    fake.advance(31 * 86_400);
    expect(refresh(web, tokens.refresh)).toMatchObject({ status: 401, body: { error: "invalid_grant" } });
    // An access token is good for an hour.
    const fresh = signedIn(fake, web, dara);
    fake.advance(3601);
    expect(keyOf(fake, fresh.access)).toMatchObject({ status: 401, body: { error: "invalid_token", error_description: "This sign-in has ended. Sign in again." } });

    const sam = fake.person({ name: "Sam Reed" }).id;
    const open = program(fake, { token_endpoint_auth_method: "none" });
    const own = signedIn(fake, open, sam);
    const turned = refresh(open, own.refresh);
    expect(turned.body.refresh_token).toMatch(/^amfs_rt_/);
    expect(turned.body.refresh_token).not.toBe(own.refresh);
  });

  it("revokes as Sensei does: the id is read from the form, a program registered for Basic must send it, the secret is not looked at, and only a refresh token takes the sign-in back", () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const made = program(fake);
    const tokens = signedIn(fake, made, dara);
    const key = keyOf(fake, tokens.access).body.key as string;
    const basic = { authorization: `Basic ${Buffer.from(`${made.client_id}:${made.client_secret}`).toString("base64")}` };
    // With a Basic header and no id in the form, Sensei does not know who asks.
    expect(say(fake, "POST", "/revoke", { token: tokens.refresh }, basic)).toEqual({ status: 401, body: { error: "unauthorized_client", error_description: "Missing client_id" } });
    expect(say(fake, "POST", "/revoke", { token: tokens.refresh, client_id: "nobody" })).toMatchObject({ status: 401, body: { error: "unauthorized_client" } });
    expect(say(fake, "POST", "/revoke", { client_id: made.client_id })).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    expect(live(fake, dara)).toEqual([key]);
    // A token that is nobody's is answered like one that was revoked.
    expect(say(fake, "POST", "/revoke", { client_id: made.client_id, token: "amfs_rt_made_up" }).status).toBe(200);
    // An access token is only dropped: the key stays.
    expect(say(fake, "POST", "/revoke", { client_id: made.client_id, token: tokens.access }).status).toBe(200);
    expect(keyOf(fake, tokens.access).status).toBe(401);
    expect(live(fake, dara)).toEqual([key]);
    // The refresh token takes the sign-in and its key, with any secret or none.
    const done = say(fake, "POST", "/revoke", { client_id: made.client_id, client_secret: "not-looked-at", token: tokens.refresh, token_type_hint: "refresh_token" });
    expect([done.status, done.body]).toEqual([200, undefined]);
    expect(live(fake, dara)).toEqual([]);
    // The one before, within its minute, does the same.
    const first = signedIn(fake, made, dara);
    const second = signedIn(fake, made, dara);
    keyOf(fake, second.access);
    expect(say(fake, "POST", "/revoke", { client_id: made.client_id, token: first.refresh }).status).toBe(200);
    expect(live(fake, dara)).toEqual([]);
    expect([...fake.oauth.grants.values()].every((grant) => grant.revoked)).toBe(true);
    // A program that registered for a Basic header must send one here.
    const strict = program(fake, { token_endpoint_auth_method: "client_secret_basic" });
    const theirs = signedIn(fake, strict, dara);
    expect(say(fake, "POST", "/revoke", { client_id: strict.client_id, token: theirs.refresh })).toMatchObject({ status: 401, body: { error: "unauthorized_client" } });
    const header = { authorization: `Basic ${Buffer.from(`${strict.client_id}:${strict.client_secret}`).toString("base64")}` };
    expect(say(fake, "POST", "/revoke", { client_id: strict.client_id, token: theirs.refresh }, header).status).toBe(200);
  });

  it("makes a key as Sensei does: for the default project or none, 90 days, the one before named, and each refusal a code and a description side by side", () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const made = program(fake);
    const tokens = signedIn(fake, made, dara);
    const first = keyOf(fake, tokens.access);
    expect(first.status).toBe(201);
    expect(Object.keys(first.body).sort()).toEqual(["expires_at", "id", "key", "name", "person", "prefix", "project", "replaces"]);
    expect(first.body).toMatchObject({ name: "A program (signed in)", project: { id: fake.world.project.id, name: "Acme", slug: "acme" }, person: { id: dara, name: "Dara Okafor" }, replaces: null });
    expect(first.body.prefix).toBe(first.body.key.slice(0, 12));
    expect(Date.parse(first.body.expires_at) - fake.world.clock.now).toBe(90 * 86_400_000);
    expect(first.headers).toMatchObject({ "cache-control": "no-store", pragma: "no-cache", "x-ratelimit-limit": "5", "x-ratelimit-remaining": "4" });
    // The body may name the key and nothing else. A project is refused in words of its own, and they promise
    // no other place to move the key: Sensei's Keys page keeps a sign-in's key on the default project too.
    for (const field of ["project", "project_id", "project_slug"]) {
      expect(keyOf(fake, tokens.access, { [field]: "billing" }), field).toMatchObject({ status: 400, body: { error: "project_not_supported", error_description: "A key made here is always on the account's default project. Leave the project out." } });
    }
    fake.advance(61);
    expect(keyOf(fake, tokens.access, { scope: "admin" })).toMatchObject({ status: 400, body: { error: "invalid_request" } });
    expect(keyOf(fake, tokens.access, { name: "x".repeat(61) })).toMatchObject({ status: 400, body: { error: "invalid_name" } });
    expect(keyOf(fake, tokens.access, ["a"])).toMatchObject({ status: 400, body: { error: "invalid_json" } });
    // A key, or nothing, in place of the token.
    for (const bearer of [fake.key, "", first.body.key as string]) {
      const refused = keyOf(fake, bearer);
      expect(refused).toMatchObject({ status: 401, body: { error: "invalid_token" }, headers: { "www-authenticate": 'Bearer realm="Sensei", error="invalid_token"' } });
      expect(Object.keys(refused.body).sort()).toEqual(["error", "error_description"]);
    }
    // A token asked for another server. One under Sensei's own address, or naming none, is taken.
    fake.advance(61);
    const elsewhere = signedIn(fake, made, dara, { resource: "https://other.example/mcp" });
    expect(keyOf(fake, elsewhere.access)).toMatchObject({ status: 401, body: { error: "invalid_token", error_description: "This token was given for another server." } });
    for (const resource of [AT, `${AT}/`, `${AT}/mcp`]) expect(keyOf(fake, signedIn(fake, made, dara, { resource }).access).status, resource).toBe(201);
    fake.advance(61);
    const refreshed = say(fake, "POST", "/token", form(made, { grant_type: "refresh_token", refresh_token: signedIn(fake, made, dara).refresh })).body.access_token as string;
    expect(keyOf(fake, refreshed).status).toBe(201);
    // No default project: the key is for none.
    fake.advance(61);
    fake.world.defaultProject = null;
    expect(keyOf(fake, refreshed).body.project).toBeNull();
    // The role is read at this moment, and a refused call switches nothing off.
    const before = live(fake, dara);
    (fake.world.people.find((one) => one.id === dara) as { role: string }).role = "user";
    expect(keyOf(fake, refreshed)).toMatchObject({ status: 403, body: { error: "role_cannot_connect" } });
    expect(live(fake, dara)).toEqual(before);
  });

  it("takes five key requests a minute for one sign-in, counts the ones it refuses, and says how long to wait", () => {
    const fake = fakeWith();
    const dara = fake.person({ name: "Dara Okafor" }).id;
    const sam = fake.person({ name: "Sam Reed" }).id;
    const made = program(fake);
    const tokens = signedIn(fake, made, dara);
    // Three good ones and two that are refused for their body: five.
    for (let made = 0; made < 3; made++) expect(keyOf(fake, tokens.access).status).toBe(201);
    expect(keyOf(fake, tokens.access, { project: "x" }).status).toBe(400);
    expect(keyOf(fake, tokens.access, { other: 1 }).status).toBe(400);
    fake.advance(20);
    const sixth = keyOf(fake, tokens.access);
    expect(sixth).toEqual({
      status: 429,
      body: { error: "rate_limited", error_description: "This sign-in asked for a key 5 times in a minute. Ask again in 40s." },
      headers: { "cache-control": "no-store", pragma: "no-cache", "retry-after": "40", "x-ratelimit-limit": "5", "x-ratelimit-remaining": "0", "x-ratelimit-window": "60" },
    });
    // One that is refused for being too many is not counted again, and another person's sign-in has its own count.
    expect(keyOf(fake, signedIn(fake, made, sam).access).status).toBe(201);
    fake.advance(41);
    expect(keyOf(fake, tokens.access).status).toBe(201);
  });
});

describe("Genba's sign-in, lined up with Sensei as it is built", () => {
  it("takes every address and the resource from Sensei's documents, and refuses documents that send a secret anywhere but https or this machine", async () => {
    const asked: { url: string; method: string; body?: string; headers: Record<string, string> }[] = [];
    const documents = (over: Record<string, unknown> = {}): FetchLike => async (url, init) => {
      asked.push({ url, method: init.method, body: init.body, headers: init.headers });
      const path = new URL(url).pathname;
      const answer = (status: number, body: unknown) => ({ status, body: null, text: async () => JSON.stringify(body) });
      if (path === "/.well-known/oauth-authorization-server") {
        return answer(200, {
          issuer: "https://sensei.example/",
          authorization_endpoint: "https://id.sensei.example/go",
          token_endpoint: "https://id.sensei.example/tokens",
          registration_endpoint: "https://id.sensei.example/programs",
          revocation_endpoint: "https://id.sensei.example/back",
          code_challenge_methods_supported: ["S256"],
          ...over,
        });
      }
      if (path === "/.well-known/oauth-protected-resource/mcp") return answer(200, { resource: "https://sensei.example/mcp", ...(over.resource === undefined ? {} : { resource: over.resource }) });
      if (path === "/programs") return answer(201, { client_id: "an-id", client_secret: "a-secret" });
      if (path === "/tokens") return answer(200, { access_token: "amfs_at_x", refresh_token: "amfs_rt_x" });
      if (path === "/back") return answer(200, undefined);
      return answer(404, { detail: "Not Found" });
    };
    const server = { url: "https://sensei.example/", fetch: documents() };
    const found = await oauth.discover(server);
    expect(found).toEqual({
      authorize: "https://id.sensei.example/go",
      token: "https://id.sensei.example/tokens",
      register: "https://id.sensei.example/programs",
      revoke: "https://id.sensei.example/back",
      resource: "https://sensei.example/mcp",
    });
    expect(asked.map((one) => `${one.method} ${one.url}`).sort()).toEqual([
      "GET https://sensei.example/.well-known/oauth-authorization-server",
      "GET https://sensei.example/.well-known/oauth-protected-resource/mcp",
    ]);
    const client = await oauth.register(server, found, "Genba at genba.test", "https://genba.test/auth/callback");
    // As Sensei's own path registers: no way to say who it is is named.
    expect(JSON.parse(asked.at(-1)?.body ?? "")).toEqual({
      client_name: "Genba at genba.test",
      redirect_uris: ["https://genba.test/auth/callback"],
      scope: "runs key offline_access",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
    const to = new URL(oauth.authorizeUrl(found, client, "https://genba.test/auth/callback", "s", "c"));
    expect(`${to.origin}${to.pathname}`).toBe("https://id.sensei.example/go");
    expect(to.searchParams.get("resource")).toBe("https://sensei.example/mcp");
    expect(to.searchParams.get("scope")).toBe("runs key offline_access");
    await oauth.exchange(server, found, client, "a-code", "a-verifier", "https://genba.test/auth/callback");
    await oauth.refresh(server, found, client, "amfs_rt_x");
    await oauth.revoke(server, found, client, "amfs_rt_x");
    const sent = asked.slice(-3);
    expect(sent.map((one) => one.url)).toEqual(["https://id.sensei.example/tokens", "https://id.sensei.example/tokens", "https://id.sensei.example/back"]);
    // The id and the secret go in the form, where Sensei's `/revoke` reads the id, and in no header.
    for (const one of sent) {
      const fields = Object.fromEntries(new URLSearchParams(one.body));
      expect(fields).toMatchObject({ client_id: "an-id", client_secret: "a-secret" });
      expect(Object.keys(one.headers).map((name) => name.toLowerCase())).not.toContain("authorization");
    }
    expect(Object.fromEntries(new URLSearchParams(sent[2].body))).toEqual({ token: "amfs_rt_x", token_type_hint: "refresh_token", client_id: "an-id", client_secret: "a-secret" });
    // The key is asked for under Sensei's own address: that route is in neither document.
    await oauth.mintKey(server, "amfs_at_x", "Genba").catch(() => undefined);
    expect(asked.at(-1)).toMatchObject({ url: "https://sensei.example/oauth/key", body: JSON.stringify({ name: "Genba" }), headers: { authorization: "Bearer amfs_at_x" } });

    // Documents that name an address a secret must not go to, or that lack one.
    for (const over of [
      { token_endpoint: "http://id.sensei.example/tokens" },
      { authorization_endpoint: "javascript:alert(1)" },
      { revocation_endpoint: "https://ana:pw@id.sensei.example/back" },
      { registration_endpoint: undefined },
      { resource: "" },
      { code_challenge_methods_supported: ["plain"] },
    ]) {
      await expect(oauth.discover({ url: "https://sensei.example", fetch: documents(over) }), JSON.stringify(over)).rejects.toMatchObject({ code: "not_expected" });
    }
    // On this machine http is taken: a Sensei started locally.
    for (const good of ["https://sensei.example/x", "http://127.0.0.1:8000/x", "http://localhost:8000/x", "http://[::1]:8000/x"]) expect(oauth.usable(good), good).toBe(true);
    for (const bad of ["http://sensei.example/x", "ftp://127.0.0.1/x", "//sensei.example", "", null, "https://a:b@sensei.example"]) expect(oauth.usable(bad), String(bad)).toBe(false);
  });

  it("Sign-in turned off on Sensei: one plain sentence on the sign-in page, as nobody's mistake, and Sensei is asked about it once in twenty seconds", async () => {
    const fake = fakeWith();
    fake.oauth.on = false;
    const { genba, dara, engine } = await team({ use: fake, line: false });
    const reads = (): number => fake.seen.filter((call) => call.startsWith("GET /.well-known/")).length;
    const server = (await genba.api("GET", "/api/session")).json.server;
    // Not a problem of the person's: the sentence has its own place, and `problem` stays empty.
    expect(server).toEqual({ viewer: null, problem: null, sign_in_off: OFF, lines_kept_in: null, cannot: { answer: "", change: "" } });
    expect(reads()).toBe(2);
    // Whoever asks for the sign-in anyway lands on the same page, at the address they were going to. Nothing crashes, and nothing is sent to Sensei's sign-in.
    const pressed = await genba.raw("GET", "/auth/sign-in?next=/needs-you");
    expect([pressed.status, pressed.headers.location]).toEqual([302, "/needs-you?sign_in=sign_in_off"]);
    // Never to another site.
    expect((await genba.raw("GET", "/auth/sign-in?next=//evil.example")).headers.location).toBe("/?sign_in=sign_in_off");
    const landed = (await genba.api("GET", "/api/session?sign_in=sign_in_off")).json.server;
    expect([landed.problem, landed.sign_in_off]).toEqual([null, OFF]);
    // However often the page is looked at, Sensei is asked once in twenty seconds.
    for (let look = 0; look < 8; look++) {
      await genba.api("GET", "/api/session");
      await genba.raw("GET", "/auth/sign-in");
    }
    expect(reads()).toBe(2);
    expect(count(fake, "POST /register")).toBe(0);
    expect(genba.said.filter((line) => line.includes("problem at"))).toEqual([]);
    // Sensei's deployment turns it on. The page says so within twenty seconds, and the sign-in works.
    fake.oauth.on = true;
    expect((await genba.api("GET", "/api/session")).json.server.sign_in_off).toBe(OFF);
    fake.advance(OFF_FOR_MS / 1000 + 1);
    expect((await genba.api("GET", "/api/session")).json.server).toMatchObject({ problem: null, sign_in_off: null });
    expect(reads()).toBe(4);
    const person = await genba.signIn(dara);
    expect(await levelOf(person)).toBe("answer");
    // Someone signed in is told nothing of it, and the documents are read again only after an hour.
    expect((await person.api("GET", "/api/session")).json.server.sign_in_off).toBeNull();
    for (let look = 0; look < 5; look++) await genba.begin();
    expect(reads()).toBe(4);
    fake.advance(FOUND_FOR_MS / 1000 + 1);
    await genba.begin();
    expect(reads()).toBe(6);
    expect(events(engine, "team.sign_in_refused").every((event) => event.data.code === "sign_in_off")).toBe(true);
  });

  it("finds out that sign-in was turned off since it last looked: a person on the way back is told so, and one signed in keeps their sign-in", async () => {
    const stage = await team();
    const { genba, fake, dara, sam } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    const started = await genba.begin();
    const back = fake.oauth.approve(started.location, sam);
    fake.oauth.on = false;
    const answer = await genba.callback(back, started.flow);
    expect(answer.headers.location).toBe("/?sign_in=sign_in_off");
    expect(cookiesSet(answer).has(SESSION)).toBe(false);
    expect((await genba.api("GET", "/api/session?sign_in=sign_in_off")).json.server).toMatchObject({ problem: null, sign_in_off: OFF });
    // Her key ends while sign-in is off: it cannot be made new for now, and that is said as what it is.
    endKey(fake, dara);
    const refused = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(refused.status).toBe(503);
    expect(refused.json).toEqual({ error: { code: "sensei_unreachable", sentence: "Sign-in is turned off on this Sensei, so Genba cannot renew your sign-in until whoever runs Sensei turns it on." } });
    expect((await person.api("GET", "/api/session")).json.server.viewer).toMatchObject({ id: dara });
    fake.oauth.on = true;
    fake.advance(OFF_FOR_MS / 1000 + 1);
    expect((await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(200);
  });

  it("reads the documents again before it sends a browser to a Sensei it last read more than a minute ago: with sign-in off since, the person stays on Genba's page", async () => {
    const { genba, fake, dara } = await team({ line: false });
    const reads = (): number => fake.seen.filter((call) => call.startsWith("GET /.well-known/")).length;
    await genba.signIn(dara);
    expect(reads()).toBe(2);
    // Within the minute the last reading is used, however many people press the button.
    for (let press = 0; press < 5; press++) await genba.begin();
    expect(reads()).toBe(2);
    // Sensei's deployment turns sign-in off. Its /authorize answers "not found" from then on.
    fake.oauth.on = false;
    fake.advance(FOUND_TO_GO_MS / 1000 + 1);
    const pressed = await genba.raw("GET", "/auth/sign-in?next=/needs-you");
    expect([pressed.status, pressed.headers.location]).toEqual([302, "/needs-you?sign_in=sign_in_off"]);
    expect(reads()).toBe(4);
    expect((await genba.api("GET", "/api/session")).json.server).toMatchObject({ problem: null, sign_in_off: OFF });
    // A Sensei that does not answer that reading: the one in hand is used, and the sign-in goes on.
    fake.oauth.on = true;
    fake.advance(OFF_FOR_MS / 1000 + 1);
    await genba.begin();
    fake.advance(FOUND_TO_GO_MS / 1000 + 1);
    fake.failing = { times: 2, status: 503, only: /GET \/\.well-known\// };
    const down = await genba.raw("GET", "/auth/sign-in");
    expect(down.status).toBe(302);
    expect(String(down.headers.location)).toMatch(/\/authorize\?/);
    fake.failing = null;
  });

  it("brings a refused sign-in back to the page the person was going to, so signing in again goes on to it", async () => {
    const { genba, fake, dara } = await team({ line: false });
    const started = await genba.raw("GET", "/auth/sign-in?next=%2Fnumbers%3Fline%3Dpath-fixes");
    const flow = cookiesSet(started).get("__Host-genba-flow") as string;
    const said = await genba.callback(fake.oauth.cancel(String(started.headers.location)), flow);
    expect(said.headers.location).toBe("/numbers?line=path-fixes&sign_in=sign_in_denied");
    // The page takes the code out of the address and keeps the rest: its button asks for the same page again.
    expect((await genba.api("GET", "/api/session?sign_in=sign_in_denied")).json.server.problem).toBe(oauth.SIGN_IN_SENTENCES.denied);
    const again = await genba.raw("GET", "/auth/sign-in?next=%2Fnumbers%3Fline%3Dpath-fixes");
    const back = await genba.callback(fake.oauth.approve(String(again.headers.location), dara), cookiesSet(again).get("__Host-genba-flow") as string);
    expect(back.headers.location).toBe("/numbers?line=path-fixes");
    // An answer this browser did not start names no page: its cookie is not read for one.
    const other = await genba.begin("/numbers");
    const forged = new URL(fake.oauth.approve(other.location, dara));
    forged.searchParams.set("state", "not-the-state");
    expect((await genba.callback(forged.href, other.flow)).headers.location).toBe("/?sign_in=sign_in_other");
    expect((await genba.callback(fake.oauth.approve(other.location, dara), null)).headers.location).toBe("/?sign_in=sign_in_over");
  });

  it("goes straight on for someone who is signed in already: a second tab or the button pressed twice asks Sensei nothing", async () => {
    const { genba, fake, dara } = await team({ line: false });
    const person = await genba.signIn(dara);
    const before = fake.seen.length;
    const again = await genba.raw("GET", "/auth/sign-in?next=/needs-you", { cookie: person.cookie });
    expect([again.status, again.headers.location]).toEqual([302, "/needs-you"]);
    expect(again.headers["set-cookie"]).toBeUndefined();
    // Never to another site, as after any sign-in.
    expect((await genba.raw("GET", "/auth/sign-in?next=//evil.example", { cookie: person.cookie })).headers.location).toBe("/");
    expect(fake.seen.slice(before)).toEqual([]);
    expect(fake.oauth.grants.size).toBe(1);
  });

  it("An answer from Sensei arriving twice: one code goes to Sensei, both share one sign-in, and a later one is refused before Sensei hears of it", async () => {
    const made = fakeWith();
    // Sensei takes a moment over the code, so the two requests below are under way together.
    const slow: FetchLike = async (url, init) => {
      if (init.method === "POST" && url.endsWith("/token")) await new Promise((done) => setTimeout(done, 40));
      return made.fetch(url, init);
    };
    const { genba, fake, dara, engine } = await team({ use: made, fetch: slow, line: false });
    const started = await genba.begin();
    const back = fake.oauth.approve(started.location, dara);
    const [one, two] = await Promise.all([genba.callback(back, started.flow), genba.callback(back, started.flow)]);
    expect([one.status, two.status, one.headers.location, two.headers.location]).toEqual([302, 302, "/", "/"]);
    // One code went to Sensei, one key was made, and both answers carry the same session.
    expect(count(fake, "POST /token")).toBe(1);
    expect(count(fake, "POST /oauth/key")).toBe(1);
    expect(cookiesSet(one).get(SESSION)).toBe(cookiesSet(two).get(SESSION));
    expect(Object.keys(stateOf(engine).team.sessions)).toHaveLength(1);
    const person = await genba.seated(dara, cookiesSet(one).get(SESSION) as string);
    expect(await levelOf(person)).toBe("answer");
    // The address again, later, with the cookie someone kept: refused here. Sensei would take the whole sign-in back.
    const replay = await genba.callback(back, started.flow);
    expect(replay.headers.location).toBe("/?sign_in=sign_in_used");
    expect(await problemOf(genba, "?sign_in=sign_in_used")).toBe("This answer from Sensei was used already. If you are not signed in, sign in again.");
    expect(count(fake, "POST /token")).toBe(1);
    expect([...fake.oauth.grants.values()].map((grant) => grant.revoked)).toEqual([false]);
    expect(live(fake, dara)).toHaveLength(1);
    expect((await person.api("GET", "/api/floor")).status).toBe(200);
  });

  it("The same person signing in a second time: nothing is taken back on Sensei, and both browsers work long after the first refresh token's minute", async () => {
    const stage = await team();
    const { genba, fake, dara, engine } = stage;
    const laptop = await genba.signIn(dara);
    const first = keptOf(engine, dara);
    const phone = await genba.signIn(dara);
    const second = keptOf(engine, dara);
    expect(count(fake, "POST /revoke")).toBe(0);
    // Sensei holds one sign-in for her and this Genba. Genba keeps its newest refresh token and its one live key.
    expect(fake.oauth.grants.size).toBe(1);
    const [grant] = [...fake.oauth.grants.values()];
    expect(grant.revoked).toBe(false);
    expect(second.refresh).toBe(grant.refresh);
    expect(second.refresh).not.toBe(first.refresh);
    expect(live(fake, dara)).toEqual([second.key]);
    // Both browsers write with it, also after the key ends and is made new with the refresh token Genba kept.
    const item = (await send(stage, 1)).id;
    fake.advance(120);
    endKey(fake, dara);
    expect((await laptop.api("POST", `/api/items/${item}/ask`, { person: stage.sam })).status).toBe(200);
    expect((await phone.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(200);
    expect(count(fake, "POST /revoke")).toBe(0);
    expect(live(fake, dara)).toHaveLength(1);
  });

  it("completes sign-ins one at a time, so two of one person at the same moment end with the refresh token Sensei holds last", async () => {
    const made = fakeWith();
    let keys = 0;
    // The first sign-in's key takes a while to come back: without a turn, the second would finish first and be overwritten.
    const slow: FetchLike = async (url, init) => {
      const answer = await made.fetch(url, init);
      if (init.method === "POST" && url.endsWith("/oauth/key") && keys++ === 0) await new Promise((done) => setTimeout(done, 60));
      return answer;
    };
    const stage = await team({ use: made, fetch: slow });
    const { genba, fake, dara, engine } = stage;
    const one = await genba.begin();
    const two = await genba.begin();
    const backs = [fake.oauth.approve(one.location, dara), fake.oauth.approve(two.location, dara)];
    const [first, second] = await Promise.all([genba.callback(backs[0], one.flow), genba.callback(backs[1], two.flow)]);
    expect([first.headers.location, second.headers.location]).toEqual(["/", "/"]);
    const [grant] = [...fake.oauth.grants.values()];
    const kept = keptOf(engine, dara);
    expect(kept.refresh).toBe(grant.refresh);
    expect(live(fake, dara)).toEqual([kept.key]);
    // So the sign-in lasts: after the minute, a new key can still be made.
    const person = await genba.seated(dara, cookiesSet(second).get(SESSION) as string);
    const item = (await send(stage, 1)).id;
    fake.advance(120);
    endKey(fake, dara);
    expect((await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(200);
  });

  it("Requests of one person arriving together: one key request, and none for a refusal that comes back after the new key is in hand", async () => {
    const made = fakeWith();
    let held: Promise<void> | null = null;
    // One answer to a person's own call can be held back, to come in late.
    const late: FetchLike = async (url, init) => {
      const answer = await made.fetch(url, init);
      const own = init.headers.authorization === `Bearer ${made.key}` || init.headers.Authorization === `Bearer ${made.key}`;
      if (held && !own && new URL(url).pathname === "/v1/me") {
        const wait = held;
        held = null;
        await wait;
      }
      return answer;
    };
    const { genba, fake, dara, engine } = await team({ use: made, fetch: late, line: false });
    const person = await genba.signIn(dara);
    const t = engine.ctx.team!;
    const keys = (): number => count(fake, "POST /oauth/key");
    expect(keys()).toBe(1);
    // Six tabs at once, and her key has ended: one refresh and one key request, not six.
    endKey(fake, dara);
    fake.advance(ROLE_EVERY_MS / 1000 + 1);
    const together = await Promise.all([...Array.from({ length: 3 }, () => person.api("GET", "/api/floor")), ...Array.from({ length: 3 }, () => t.as(dara, (client) => client.me()))]);
    expect(together.slice(0, 3).map((answer) => (answer as { status: number }).status)).toEqual([200, 200, 200]);
    expect([keys(), count(fake, "POST /token")]).toEqual([2, 2]);

    // A call goes out with the key she has now, and its refusal comes back only after another call got a new key made.
    endKey(fake, dara);
    let release = (): void => undefined;
    held = new Promise<void>((done) => (release = done));
    const slowOne = t.as(dara, (client) => client.me());
    await new Promise((done) => setTimeout(done, 20));
    await t.as(dara, (client) => client.me());
    expect(keys()).toBe(3);
    release();
    expect((await slowOne).person?.id).toBe(dara);
    // The late refusal asked for no key of its own: the one in hand was used.
    expect(keys()).toBe(3);
    // And said directly: a refusal for a key that is not the one kept any more makes no request.
    await t.mint(dara, "v1.an-older-kept-value");
    expect(keys()).toBe(3);
    expect(live(fake, dara)).toHaveLength(1);
  });

  it("Sensei asked too often for a key: never a loop, one sentence, the wait Sensei named, and then one request", async () => {
    const stage = await team();
    const { genba, fake, dara, sam, engine } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    // Her sign-in spent its five key requests of the minute.
    const [grant] = [...fake.oauth.grants.values()];
    grant.keyCalls = Array.from({ length: 5 }, () => fake.world.clock.now - 15_000);
    endKey(fake, dara);
    const keys = (): number => count(fake, "POST /oauth/key");
    const before = keys();
    const refused = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(refused.status).toBe(503);
    expect(refused.json).toEqual({ error: { code: "sensei_unreachable", sentence: "Sensei is asked too often, so Genba cannot renew your sign-in yet. Try again in a minute." } });
    expect(keys()).toBe(before + 1);
    // She stays signed in, and pressing again, from any tab, asks Sensei nothing until the 45 seconds it named are over.
    for (let press = 0; press < 6; press++) {
      const again = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
      expect([again.status, again.json.error.code]).toEqual([503, "sensei_unreachable"]);
      fake.advance(7);
    }
    expect(keys()).toBe(before + 1);
    expect((await person.api("GET", "/api/session")).json.server.viewer).toMatchObject({ id: dara });
    fake.advance(4);
    expect((await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(200);
    expect(keys()).toBe(before + 2);
    // The wait is the one Sensei wrote in `Retry-After`, read by the one module that knows the flow.
    const tokens = { access: [...grant.access.keys()].at(-1) as string };
    grant.keyCalls = Array.from({ length: 5 }, () => fake.world.clock.now - 20_000);
    await expect(oauth.mintKey({ url: AT, fetch: fake.fetch }, tokens.access, "Genba")).rejects.toMatchObject({ code: "busy", status: 429, wait: 40 });
    const answering = (headers: Record<string, string>): FetchLike => async () => Object.assign({ status: 429, body: null, text: async () => "{}" }, { headers: { get: (name: string) => headers[name] ?? null } });
    for (const [header, wait] of [["7", 7], ["0", 60], ["soon", 60], ["999999", 3600], ["2.2", 3]] as const) {
      await expect(oauth.mintKey({ url: AT, fetch: answering({ "retry-after": header }) }, "t", "Genba"), header).rejects.toMatchObject({ code: "busy", wait });
    }
    await expect(oauth.mintKey({ url: AT, fetch: async () => ({ status: 429, body: null, text: async () => "{}" }) }, "t", "Genba")).rejects.toMatchObject({ code: "busy", wait: 60 });

    // At the sign-in itself: one request, one sentence, and nobody half signed in.
    const samGrant = (): { keyCalls: number[] } => [...fake.oauth.grants.values()].find((one) => one.person === sam) as { keyCalls: number[] };
    await genba.signIn(sam);
    samGrant().keyCalls = Array.from({ length: 5 }, () => fake.world.clock.now);
    const started = await genba.begin();
    const asked = keys();
    const back = await genba.callback(fake.oauth.approve(started.location, sam), started.flow);
    expect(back.headers.location).toBe("/?sign_in=sign_in_busy");
    expect(await problemOf(genba, "?sign_in=sign_in_busy")).toBe("Sensei is asked too often. Wait a minute, then sign in again.");
    expect(keys()).toBe(asked + 1);
    expect(Object.values(stateOf(engine).team.sessions).filter((one) => (one as { person: string }).person === sam)).toHaveLength(1);
  });

  it("takes a Sensei that cannot make a key for now as a sentence and a later try", async () => {
    const stage = await team();
    const { genba, fake, dara } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    endKey(fake, dara);
    // `503 temporarily_unavailable`, as Sensei answers when it cannot check a token.
    fake.failing = { times: 50, status: 503, only: /POST \/oauth\/key/ };
    const before = count(fake, "POST /oauth/key");
    const refused = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect([refused.status, refused.json.error.sentence]).toEqual([503, "Genba cannot reach Sensei to renew your sign-in. Try again in a moment."]);
    for (let press = 0; press < 4; press++) expect((await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(503);
    expect(count(fake, "POST /oauth/key")).toBe(before + 1);
    fake.failing = null;
    fake.advance(MINT_AGAIN_MS / 1000 + 1);
    expect((await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(200);
    // At the sign-in: the same, and what Sensei gave is not kept.
    const started = await genba.begin();
    fake.failing = { times: 1, status: 503, only: /POST \/oauth\/key/ };
    const back = await genba.callback(fake.oauth.approve(started.location, dara), started.flow);
    expect(back.headers.location).toBe("/?sign_in=sign_in_sensei_problem");
    expect(await problemOf(genba, "?sign_in=sign_in_sensei_problem")).toBe("Sensei had a problem. Try again in a moment.");
  });

  it("A person whose role cannot answer: the Team page says they cannot sign in here, and one who signed in before their role dropped sees only until their key cannot be made new", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { genba, fake, ana, dara, sam, noor, engine } = stage;
    const admin = await genba.signIn(ana);
    const person = await genba.signIn(dara);
    const people = async (): Promise<Record<string, unknown[]>> => {
      fake.advance(120);
      await engine.watcher.round();
      const view = (await admin.api("GET", "/api/team")).json;
      return { ...Object.fromEntries(view.people.map((one: { label: string; level: string; signed: string }) => [one.label, [one.level, one.signed]])), counts: [view.counts.signed_in] };
    };
    // Noor's role answers nothing on Sensei: Sensei would keep her on its own page. She is not "has not signed in here".
    expect(await people()).toEqual({ "Ana Lima": ["change", "in"], "Dara Okafor": ["answer", "in"], "Sam Reed": ["answer", "never"], "Noor Haddad": ["see", "cannot"], counts: [2] });

    // Dara signed in as a developer, and an admin on Sensei then gave her a role that only reads.
    (fake.world.people.find((one) => one.id === dara) as { role: string }).role = "user";
    fake.advance(ROLE_EVERY_MS / 1000 + 1);
    expect(await levelOf(person)).toBe("see");
    // She is still signed in, seeing only, and the page says how that can be.
    expect(await people()).toMatchObject({ "Dara Okafor": ["see", "before"], counts: [2] });
    expect((await person.api("GET", "/api/floor")).status).toBe(200);

    // Her key ends. Sensei reads her role when Genba asks for a new one, and gives none.
    endKey(fake, dara);
    fake.advance(ROLE_EVERY_MS / 1000 + 1);
    const refused = await person.api("GET", "/api/floor");
    expect([refused.status, refused.json.error.code]).toEqual([401, "signed_out"]);
    expect(fake.seen.at(-1)).toBe("POST /oauth/key");
    // The sign-in page tells her why, in one sentence, once: it is not an ordinary visit.
    expect(await problemOf(person)).toBe("Your role on Sensei changed and cannot sign in to Genba any more. Ask an admin of the project for the developer role.");
    expect(await problemOf(genba)).toBeNull();
    expect(stateOf(engine).team.people[dara]).toMatchObject({ kept: null });
    // Now she cannot have a sign-in here, and the Team page says that, not "asked to sign in again".
    expect(await people()).toMatchObject({ "Dara Okafor": ["see", "cannot"], counts: [1] });
    // Sam signed in and then out: he can sign in again, and is asked to.
    const other = await genba.signIn(sam);
    await other.api("POST", "/api/session/sign-out");
    expect(await people()).toMatchObject({ "Sam Reed": ["answer", "again"] });
    // His role drops after he signed out. No key of his reads it here any more: Sensei's list of the people does.
    (fake.world.people.find((one) => one.id === sam) as { role: string }).role = "user";
    // The watcher reads the list again every tenth round.
    const listAgain = async (): Promise<void> => {
      for (let round = 0; round < 10; round++) {
        fake.advance(61);
        await engine.watcher.round();
      }
    };
    await listAgain();
    expect(await people()).toMatchObject({ "Sam Reed": ["see", "cannot"] });
    // The role comes back: she signs in again, and nothing was lost of who is asked.
    (fake.world.people.find((one) => one.id === dara) as { role: string }).role = "developer";
    const back = await genba.signIn(dara);
    expect(await levelOf(back)).toBe("answer");
    expect(await problemOf(back)).toBeNull();
    await listAgain();
    expect((await admin.api("GET", "/api/team")).json.asks[0].asks[0]).toMatchObject({ person: dara, problem: null });
    // Her role drops again and her key ends before Genba read the role: the answer she sends is refused with the reason.
    const item = (await send(stage, 1)).id;
    expect(await levelOf(back)).toBe("answer");
    (fake.world.people.find((one) => one.id === dara) as { role: string }).role = "user";
    endKey(fake, dara);
    const late = await back.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(late.status).toBe(401);
    expect(late.json).toEqual({ error: { code: "sign_in_again", sentence: "Your role on Sensei changed and cannot sign in to Genba any more. Ask an admin of the project for the developer role." } });
    expect(fake.world.runs.get(stepOf(fake, item))?.run.status).toBe("waiting");
    void noor;
  });

  it("The account's default project changed: the sign-in ends, the sentence says which project, and no key of that project is used", async () => {
    const stage = await team();
    const { genba, fake, dara, engine } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    // An admin made another project the account's default. Her key ends, and the next is for that one.
    fake.world.defaultProject = { id: "00000000-0000-4000-8000-00000000beef", name: "Billing", slug: "billing" };
    endKey(fake, dara);
    const before = fake.calls.length;
    const refused = await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    const sentence =
      "This Genba works for the project Acme, and the key Sensei gives at sign-in is for Billing, the account's default project. Whoever runs this Genba gives it a key of the default project, or an admin makes Acme the default project on Sensei. Then you sign in again.";
    expect(refused.status).toBe(401);
    expect(refused.json).toEqual({ error: { code: "sign_in_again", sentence } });
    // Nothing went out with the key of the other project, and it is switched off with the sign-in.
    expect(fake.calls.slice(before).filter((one) => one.person === dara)).toEqual([]);
    expect(live(fake, dara)).toEqual([]);
    expect([...fake.oauth.grants.values()].every((grant) => grant.revoked)).toBe(true);
    expect(fake.world.runs.get(stepOf(fake, item))?.run.status).toBe("waiting");
    expect(await problemOf(person)).toBe(sentence);
    expect(stateOf(engine).team.ended[Object.keys(stateOf(engine).team.ended)[0]]).toMatchObject({ why: "project", theirs: "Billing" });
    // No default project at all.
    fake.world.defaultProject = fake.world.project;
    const again = await genba.signIn(dara);
    fake.world.defaultProject = null;
    endKey(fake, dara);
    expect((await again.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).json.error.sentence).toBe(
      "This Genba works for the project Acme, and the key Sensei gives at sign-in is for no project, because the account has no default project. An admin makes Acme the default project on Sensei, then you sign in again.",
    );
  });

  it("names a project by the first 80 characters of its name, at sign-in and at a renewal", async () => {
    const stage = await team();
    const { genba, fake, dara, sam } = stage;
    const person = await genba.signIn(dara);
    const item = (await send(stage, 1)).id;
    fake.world.defaultProject = { id: "00000000-0000-4000-8000-00000000beef", name: "B".repeat(300), slug: "b" };
    const named = `is for ${"B".repeat(80)}, the account's default project.`;
    const started = await genba.begin();
    const back = await genba.callback(fake.oauth.approve(started.location, sam), started.flow);
    const said = await problemOf(genba, String(back.headers.location).slice(1));
    expect(said).toContain(named);
    expect(said).not.toContain("B".repeat(81));
    endKey(fake, dara);
    const refused = (await person.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).json.error.sentence;
    expect(refused).toContain(named);
    expect(refused).not.toContain("B".repeat(81));
    expect(await problemOf(person)).toBe(refused);
  });

  it("does not keep the sign-in page waiting for a Sensei that does not answer: it says nothing of sign-in being off, and does not ask twice", async () => {
    const made = fakeWith();
    let release = (): void => undefined;
    const held = new Promise<void>((done) => (release = done));
    const fetch: FetchLike = async (url, init) => {
      if (url.includes("/.well-known/")) await held;
      return made.fetch(url, init);
    };
    const { genba, fake } = await team({ use: made, fetch, line: false });
    const from = Date.now();
    const [first, second] = await Promise.all([genba.api("GET", "/api/session"), genba.api("GET", "/api/session")]);
    expect(Date.now() - from).toBeLessThan(4500);
    for (const answer of [first, second]) expect(answer.json.server).toMatchObject({ viewer: null, problem: null, sign_in_off: null });
    release();
    await new Promise((done) => setTimeout(done, 20));
    // Both looks shared one reading of the two documents.
    expect(fake.seen.filter((call) => call.startsWith("GET /.well-known/"))).toHaveLength(2);
  }, 15_000);

  it("keeps why sign-ins ended for a day and for a thousand sessions at most, the newest ones", async () => {
    const stage = await team();
    const { genba, fake, dara, sam, engine } = stage;
    const laptop = await genba.signIn(dara);
    await genba.signIn(dara);
    const other = await genba.signIn(sam);
    const item = (await send(stage, 1)).id;
    const at = (ago: number): string => new Date(fake.world.clock.now - ago).toISOString();
    const ended = (): string[] => Object.keys(stateOf(engine).team.ended);
    // Some ended more than a day ago, some an hour ago. The next sign-in that ends drops the old ones and no other.
    engine.ctx.data.changeTeam((kept) => {
      for (let one = 0; one < 5; one++) kept.ended[`old-${one}`] = { why: "over", at: at(86_400_000 + 1000) };
      for (let one = 0; one < 3; one++) kept.ended[`hour-${one}`] = { why: "over", at: at(3_600_000) };
    });
    fake.switchOff(sam);
    expect((await other.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(401);
    expect(ended().slice(0, 3)).toEqual(["hour-0", "hour-1", "hour-2"]);
    expect(ended()).toHaveLength(4);
    // A thousand at most: the oldest go first, and the sessions that just ended are the newest.
    engine.ctx.data.changeTeam((kept) => {
      for (let one = 0; one < 996; one++) kept.ended[`more-${String(one).padStart(4, "0")}`] = { why: "over", at: at(3_600_000) };
    });
    expect(ended()).toHaveLength(1000);
    fake.switchOff(dara);
    expect((await laptop.api("POST", `/api/items/${item}/answer`, { decision: "approve" })).status).toBe(401);
    expect(ended()).toHaveLength(1000);
    expect(ended().slice(0, 2)).toEqual(["hour-2", ended()[1]]);
    expect(ended().slice(-2).every((hash) => !hash.startsWith("more-") && !hash.startsWith("hour-"))).toBe(true);
    expect(await problemOf(laptop)).toBe(OVER);
  });

  it("keeps the refresh token it has when a refresh answers with none, and the newer one when the person signed in again meanwhile", async () => {
    const made = fakeWith();
    let slow = false;
    const fetch: FetchLike = async (url, init) => {
      const answer = await made.fetch(url, init);
      if (slow && init.method === "POST" && url.endsWith("/oauth/key")) {
        slow = false;
        await new Promise((done) => setTimeout(done, 60));
      }
      return answer;
    };
    const { genba, fake, dara, engine } = await team({ use: made, fetch, line: false });
    await genba.signIn(dara);
    const t = engine.ctx.team!;
    const first = keptOf(engine, dara);
    // A new key, made with the refresh token: Sensei sends a web client no new one, and the one kept stays.
    endKey(fake, dara);
    await t.mint(dara);
    const second = keptOf(engine, dara);
    expect(second.refresh).toBe(first.refresh);
    expect(second.key).not.toBe(first.key);
    expect(stateOf(engine).team.people[dara].key_until).toBe(new Date(fake.world.clock.now + 90 * 86_400_000).toISOString());
    // While a new key is on its way, she signs in again from another browser. What that sign-in kept is newer, and stays.
    slow = true;
    const minting = t.mint(dara);
    await new Promise((done) => setTimeout(done, 10));
    await genba.signIn(dara);
    const signed = keptOf(engine, dara);
    await minting;
    expect(keptOf(engine, dara)).toEqual(signed);
    expect(signed.refresh).toBe([...fake.oauth.grants.values()][0].refresh);
    expect(live(fake, dara)).toEqual([signed.key]);
  });

  it("names itself by its whole host when that fits the 60 characters Sensei keeps: a name, an address with a port, an IPv6 one", () => {
    for (const host of [
      "genba.test",
      "genba.acme-robotics.example.com",
      "genba.acme-robotics.example.com:8443",
      "127.0.0.1:4875",
      "localhost:4801",
      "[::1]:4801",
      "[2001:db8:85a3:8d3:1319:8a2e:370:7348]",
      // The longest an IPv6 address and a port are: 47 characters, under the 51 a host has.
      "[2001:0db8:85a3:08d3:1319:8a2e:0370:7348]:65535",
      // Exactly the 51 characters a host has.
      `${"a".repeat(35)}.example.com:443`,
    ]) {
      expect(oauth.genbaName(host)).toBe(`Genba at ${host}`);
      expect(oauth.genbaName(host).length).toBeLessThanOrEqual(60);
    }
  });

  it("cuts a host that is too long where a person would: whole labels, the end and the port kept, never in the middle of a word", () => {
    // Sensei cuts a name at 60 wherever that falls: "Genba at genba.team-platform.engineering.eu-west-1.internal.".
    const long = "genba.team-platform.engineering.eu-west-1.internal.acme-robotics.example.com";
    expect(`Genba at ${long}`.slice(0, 60)).toBe("Genba at genba.team-platform.engineering.eu-west-1.internal.");
    expect(oauth.genbaName(long)).toBe("Genba at genba…eu-west-1.internal.acme-robotics.example.com");
    // With a port there is less room for the host, and the port is whole.
    expect(oauth.genbaName(`${long}:8443`)).toBe("Genba at genba…internal.acme-robotics.example.com:8443");
    // More of the start is kept when the end leaves room for it.
    expect(oauth.genbaName("genba.staging.team-platform-engineering-emea.acme-robotics.example.com")).toBe("Genba at genba.staging…acme-robotics.example.com");
    // One label too long for the name: cut inside it, since there is no other way, with all of the end.
    expect(oauth.genbaName(`${"a".repeat(55)}.genba.example.com`)).toBe(`Genba at ${"a".repeat(33)}…genba.example.com`);
    expect(oauth.genbaName(`${"a".repeat(80)}:4875`)).toBe(`Genba at ${"a".repeat(45)}…:4875`);
    for (const host of [long, `${long}:8443`, `${"a".repeat(55)}.genba.example.com`, `${"a".repeat(80)}:4875`, `${"b".repeat(30)}.${"c".repeat(30)}.${"d".repeat(30)}.example`, "x.".repeat(60) + "com"]) {
      const name = oauth.genbaName(host);
      expect(name.length).toBeLessThanOrEqual(60);
      expect(name.startsWith("Genba at ")).toBe(true);
      // What stands on each side of the "…" is of the host, from its start and to its end.
      const [head, tail] = name.slice("Genba at ".length).split("…");
      expect(host.startsWith(head) && host.endsWith(tail)).toBe(true);
      // Nothing Sensei would cut, clean away or refuse in a name.
      expect(name).toBe(name.trim());
      expect(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)).toBe(false);
    }
  });

  it("gives Sensei the name it made itself, for the registration and for the key, so a Genba at a long address signs in and reads on the Keys page", async () => {
    const host = `${"a".repeat(55)}.genba.example.com`;
    const made = fakeWith();
    const sent: Record<string, { name?: string; client_name?: string }> = {};
    const fetch: FetchLike = (url, init) => {
      if (init.method === "POST" && (url.endsWith("/register") || url.endsWith("/oauth/key"))) sent[new URL(url).pathname] = JSON.parse(String(init.body));
      return made.fetch(url, init);
    };
    const { genba, fake, dara } = await team({ use: made, fetch, line: false, config: { url: `https://${host}`, origin: `https://${host}`, host, https: true } });
    const person = await genba.signIn(dara);
    expect(await levelOf(person)).toBe("answer");
    const name = `Genba at ${"a".repeat(33)}…genba.example.com`;
    expect(name).toHaveLength(60);
    expect([sent["/register"].client_name, sent["/oauth/key"].name]).toEqual([name, name]);
    // Sensei kept all of it: it had nothing to cut.
    expect([...fake.oauth.clients.values()].map((client) => client.name)).toEqual([name]);
    expect([...fake.world.keys.values()].filter((key) => key.person === dara && !key.off).map((key) => key.name)).toEqual([name]);
  });

  it("signs in a Genba tried on this machine over http, and signs out with what Sensei's revoke reads", async () => {
    const local = { url: "http://127.0.0.1:4801", origin: "http://127.0.0.1:4801", host: "127.0.0.1:4801", https: false };
    const { genba, fake, dara } = await team({ line: false, config: local });
    const started = await genba.begin();
    expect(new URL(started.location).searchParams.get("redirect_uri")).toBe("http://127.0.0.1:4801/auth/callback");
    expect(started.flow).toMatch(/^genba-flow=v1\./);
    const person = await genba.signIn(dara);
    expect(person.cookie).toMatch(/^genba=/);
    expect(await levelOf(person)).toBe("answer");
    const key = live(fake, dara);
    expect(key).toHaveLength(1);
    const bye = await person.api("POST", "/api/session/sign-out");
    expect(bye.json).toEqual({ ok: true, sentence: "You are signed out, here and on Sensei." });
    expect(live(fake, dara)).toEqual([]);
  });

  it("A sign-in ended on Sensei's Keys page: the person is told so in one sentence, and keeps their level and who is asked", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { genba, fake, ana, dara, engine } = stage;
    const admin = await genba.signIn(ana);
    const laptop = await genba.signIn(dara);
    const phone = await genba.signIn(dara);
    await admin.api("POST", `/api/team/people/${dara}/level`, { level: "see" });
    await admin.api("POST", `/api/team/people/${dara}/level`, { level: "answer" });
    const item = (await send(stage, 1)).id;
    // She switches the key off on Sensei's Keys page: the whole sign-in ends there.
    fake.switchOff(dara);
    const tokens = count(fake, "POST /token");
    const refused = await laptop.api("POST", `/api/items/${item}/answer`, { decision: "approve" });
    expect(refused.status).toBe(401);
    expect(refused.json).toEqual({ error: { code: "sign_in_again", sentence: OVER } });
    // One refresh was tried, it failed, and nothing is tried again.
    expect(count(fake, "POST /token")).toBe(tokens + 1);
    for (const browser of [laptop, phone]) {
      expect((await browser.api("GET", "/api/floor")).status).toBe(401);
      // The sign-in page of each of her browsers says why, where an ordinary visit says nothing.
      expect((await browser.api("GET", "/api/session")).json.server).toEqual({ viewer: null, problem: OVER, sign_in_off: null, lines_kept_in: null, cannot: { answer: "", change: "" } });
    }
    expect(count(fake, "POST /token")).toBe(tokens + 1);
    expect(await problemOf(genba)).toBeNull();
    expect(await problemOf(admin)).toBeNull();
    // Who she is, her level and who is asked stay.
    const kept = stateOf(engine).team;
    expect(kept.people[dara]).toMatchObject({ id: dara, name: "Dara Okafor", kept: null, can: { change: true, admin: false } });
    expect(Object.keys(kept.ended)).toHaveLength(2);
    const view = (await admin.api("GET", "/api/team")).json;
    expect(view.people.find((one: { id: string }) => one.id === dara)).toMatchObject({ level: "answer", signed: "again", asked_by: ["Issues to pull requests"] });
    expect(view.asks[0].asks[0]).toMatchObject({ person: dara, problem: null });
    // She signs in again on the laptop: it says nothing more there. The phone still says it, for a day.
    const back = await genba.signIn(dara);
    expect(await levelOf(back)).toBe("answer");
    expect(await problemOf(back)).toBeNull();
    expect(await problemOf(phone)).toBe(OVER);
    fake.advance(86_401);
    expect(await problemOf(phone)).toBeNull();
    // A person who signs out, or whose session runs out, is told nothing.
    await back.api("POST", "/api/session/sign-out");
    expect(await problemOf(back)).toBeNull();
  });
});

describe("what was left open", () => {
  it("leaves a person set to see only here out of Ask someone, refuses to ask them in one sentence, and hands them nothing from a line", async () => {
    const stage = await team({ line: askingLine("Sam Reed") });
    const { genba, fake, ana, dara, sam, engine } = stage;
    const admin = await genba.signIn(ana);
    const person = await genba.signIn(dara);
    await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" });
    fake.advance(120);
    await engine.watcher.round();
    // The line names him. Genba says so at that line of the file, and hands him nothing.
    const file = (await admin.api("GET", `/api/lines/${LINE}/file`)).json;
    expect(file.problems).toEqual([{ line: 4, sentence: "`asks` names Sam Reed, who is set to see only here. Name someone who can answer, or an admin puts them back on the Team page." }]);
    const item = (await send(stage, 1)).id;
    await pass(stage, 60);
    expect(fake.seen.filter((call) => call === `POST /v1/runs/${item}/ask`)).toEqual([]);
    expect(events(engine, "line.asked")).toEqual([]);
    // The dialog lists who Genba would let answer, and says how many it left out.
    const options = (await person.api("GET", `/api/items/${item}/ask`)).json;
    expect(options.people.map((one: { label: string }) => one.label)).toEqual(["Ana Lima", "Dara Okafor"]);
    expect([options.cannot_answer, options.see_only]).toEqual([1, 1]);
    // "You" is whoever opened the dialog, not the one who made the server's key.
    expect(options.people.map((one: { you: boolean }) => one.you)).toEqual([false, true]);
    expect((await admin.api("GET", `/api/items/${item}/ask`)).json.people.map((one: { you: boolean }) => one.you)).toEqual([true, false]);
    // Asked for anyway, by the id: refused in one sentence, and Sensei is not asked.
    const refused = await person.api("POST", `/api/items/${item}/ask`, { person: sam });
    expect(refused.status).toBe(409);
    expect(refused.json).toEqual({ error: { code: "sees_only", sentence: "Sam Reed is set to see only here, so Genba does not ask them. An admin can put them back on the Team page." } });
    expect(fake.seen.filter((call) => call === `POST /v1/runs/${item}/ask`)).toEqual([]);
    // Put back, he is listed, can be asked, and the line hands him the next wait.
    await admin.api("POST", `/api/team/people/${sam}/level`, { level: "answer" });
    expect((await person.api("GET", `/api/items/${item}/ask`)).json).toMatchObject({ see_only: 0, people: [{ label: "Ana Lima" }, { label: "Dara Okafor" }, { label: "Sam Reed" }] });
    expect((await admin.api("GET", `/api/lines/${LINE}/file`)).json.problems).toEqual([]);
    expect((await person.api("POST", `/api/items/${item}/ask`, { person: sam })).status).toBe(200);
  });

  it("leaves nobody out on one machine, whatever a data file from a server says of who was set to see only", async () => {
    const stage = await waiting();
    stage.engine.ctx.data.changeTeam((kept) => void (kept.lowered[stage.sam] = { at: new Date().toISOString() }));
    const options = await askOptions(stage.engine, stage.item);
    expect(options.people.map((one) => one.label)).toEqual(["Ana Lima", "Dara Okafor", "Sam Reed"]);
    expect(options.see_only).toBe(0);
    expect((await askSomeone(stage.engine, stage.item, { person: stage.sam })).sentence).toBe("Sam Reed was asked.");
  });

  it("says nobody else can be asked when the only others are set to see only here", async () => {
    // The one who made the server's key left the account: the only people who answer are Dara and Sam.
    const made = fakeWith({}, 12);
    made.removePerson(made.world.keyMaker as string);
    const stage = await team({ use: made, line: askingLine("Dara Okafor") });
    const { genba, fake, dara, sam, engine } = stage;
    const person = await genba.signIn(dara);
    engine.ctx.data.changeTeam((kept) => void (kept.lowered[sam] = { at: new Date(fake.world.clock.now).toISOString() }));
    const item = (await send(stage, 1)).id;
    const options = (await person.api("GET", `/api/items/${item}/ask`)).json;
    expect(options.people.map((one: { label: string }) => one.label)).toEqual(["Dara Okafor"]);
    expect(options.sentence).toBe("Nobody else can be asked here.");
  });

  it("does not hand on the question of a try: a try is the one who started it looking, and nobody is asked about it", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { genba, fake, ana, engine } = stage;
    const admin = await genba.signIn(ana);
    // The item of the try stops at its first station with a question, as an item of the line would.
    fake.script("genba-issues-to-prs--triage", { end: "ask" }, 2);
    const started = await admin.api("POST", `/api/lines/${LINE}/try`, { items: [2] });
    expect(started.status).toBe(200);
    await pass(stage, 200, 4);
    const tried = engine.ctx.store.allLive().filter((item) => item.try);
    expect(tried.map((item) => [item.number, item.state])).toEqual([[2, "needs_person"]]);
    // It waits, the line names someone, and still nothing is handed on: not at Sensei, not in what Genba wrote down.
    expect(tried[0].detail?.waits_for).toMatchObject({ handed: 0, asked_at: null });
    expect(fake.seen.filter((call) => /^POST \/v1\/runs\/[0-9a-f-]+\/ask$/.test(call))).toEqual([]);
    expect(stateOf(engine).team.handed).toEqual({});
    expect(events(engine, "line.asked")).toEqual([]);
    // An item of the line itself that waits the same way is handed on.
    fake.script("genba-issues-to-prs--triage", { end: "ask" }, 3);
    const real = (await send(stage, 3)).id;
    expect(fake.seen.filter((call) => call === `POST /v1/runs/${real}/ask`)).toHaveLength(1);
  });

  it.skipIf(process.platform === "win32")("keeps the data folder and its state for the one who runs Genba only, also when an older Genba left them open", async () => {
    const mode = (path: string): string => (statSync(path).mode & 0o777).toString(8);
    const { engine, genba, dara } = await team({ line: false });
    await genba.signIn(dara);
    const dir = engine.ctx.data.dir;
    expect([mode(dir), mode(join(dir, "state.json"))]).toEqual(["700", "600"]);
    // Every write keeps it so.
    engine.ctx.data.changeTeam((kept) => void (kept.lowered[dara] = { at: "2026-12-04T10:00:00Z" }));
    expect(mode(join(dir, "state.json"))).toBe("600");
    // A folder and a file an older Genba made for everyone to read are closed when this one starts, before anything is written.
    const old = join(tempDir(), ".genba");
    mkdirSync(old, { mode: 0o755 });
    chmodSync(old, 0o755);
    writeFileSync(join(old, "state.json"), JSON.stringify({ version: 1, lines: {}, tries: [] }), { mode: 0o644 });
    chmodSync(join(old, "state.json"), 0o644);
    // One left beside it by a crash, open too.
    writeFileSync(join(old, `state.json.${process.pid}.tmp`), "{}", { mode: 0o644 });
    chmodSync(join(old, `state.json.${process.pid}.tmp`), 0o644);
    const data = new DataFolder(old);
    expect([mode(old), mode(join(old, "state.json"))]).toEqual(["700", "600"]);
    data.changeTeam((kept) => void (kept.handed.a = "b"));
    expect(mode(join(old, "state.json"))).toBe("600");
    // On one machine too: the folder is made the same way.
    const fresh = join(tempDir(), "deep", ".genba");
    new DataFolder(fresh).setRules({ offer_after: 3 });
    expect([mode(fresh), mode(join(fresh, "state.json"))]).toEqual(["700", "600"]);
  });

  it("takes a Sensei on this machine over http, and no other Sensei that is not https", () => {
    const good = { GENBA_URL: "https://genba.example.com", GENBA_SECRET: TEAM_SECRET };
    for (const local of ["http://127.0.0.1:8000", "http://localhost:8000/", "http://[::1]:8000", "https://runs.sense-lab.ai", "https://sensei.example.com/runs", "", undefined]) {
      expect(senseiUrlProblem(local), String(local)).toBeNull();
      expect(readServerConfig({ ...good, ...(local === undefined ? {} : { SENSEI_RUNS_URL: local }) })).toHaveProperty("config");
    }
    const only = "SENSEI_RUNS_URL must start with https://. Only a Sensei on this machine may be http://, such as http://127.0.0.1:8000.";
    for (const far of ["http://sensei.example.com", "http://10.0.0.5:8000", "http://127.0.0.1.example.com", "ftp://127.0.0.1"]) {
      expect(readServerConfig({ ...good, SENSEI_RUNS_URL: far }), far).toEqual({ problem: only });
    }
    expect(senseiUrlProblem("runs.sense-lab.ai")).toBe("SENSEI_RUNS_URL is not an address. Write it as https://runs.sense-lab.ai.");
    expect(senseiUrlProblem("https://ana:pw@runs.sense-lab.ai")).toBe("SENSEI_RUNS_URL must not hold a name or a password.");
    expect(senseiUrlProblem("https://runs.sense-lab.ai/?key=1")).toBe("SENSEI_RUNS_URL is an address with nothing after its path, such as https://runs.sense-lab.ai.");
  });
});
