/**
 * The fake Sensei's sign-in: an OAuth 2.1 authorisation server at the same
 * address as its API, as Sensei's design says it. A client registers, a
 * person approves on a page of the fake's own, the code is changed for
 * tokens, and a token is changed for a key in that person's name.
 *
 * Everything is made up and held in memory. The page that stands in for
 * Sensei's consent page lists the fake's people, so a test or the demo
 * picks who signs in.
 */
import { createHash, randomBytes } from "node:crypto";
import { publicName, Refused } from "./runs.js";
import type { FakePerson, World } from "./world.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const ACCESS_FOR_MS = HOUR;
export const REFRESH_FOR_MS = 30 * DAY;
export const KEY_FOR_MS = 90 * DAY;
const CODE_FOR_MS = MINUTE;
/** How often one grant may ask for a key in a minute. */
const KEYS_A_MINUTE = 10;
const NAME_MAX = 60;

export interface FakeClient {
  id: string;
  secret: string;
  name: string;
  redirects: string[];
}

interface Pending {
  client: string;
  redirect: string;
  state: string;
  challenge: string;
  scope: string;
}

interface Code extends Pending {
  person: string;
  until: number;
  used: boolean;
  grant: string | null;
}

export interface FakeGrant {
  id: string;
  client: string;
  person: string;
  scope: string;
  refresh: string;
  refresh_until: number;
  access: Map<string, number>;
  revoked: boolean;
  /** The one live key of this grant. */
  key: string | null;
  keyCalls: number[];
}

export interface OAuthCall {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: unknown;
}

export interface OAuthAnswer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
  /** A page, instead of JSON. */
  html?: string;
}

const token = (prefix: string): string => `${prefix}_${randomBytes(24).toString("base64url")}`;
const oauthError = (status: number, error: string, description: string): OAuthAnswer => ({ status, body: { error, error_description: description } });

const escape = (text: string): string => text.replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);

/** True for an address a client may be sent back to: https, or http on this machine. */
function goodRedirect(address: unknown): address is string {
  if (typeof address !== "string") return false;
  try {
    const url = new URL(address);
    return url.protocol === "https:" || (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost"));
  } catch {
    return false;
  }
}

export class OAuth {
  readonly clients = new Map<string, FakeClient>();
  readonly grants = new Map<string, FakeGrant>();
  readonly #pending = new Map<string, Pending>();
  readonly #codes = new Map<string, Code>();
  /** True: a refresh token is changed for a new one each time it is used. */
  rotates = false;
  /** Where its own pages are, when they are not at the top: the demo puts them under Genba's address. */
  base = "";

  constructor(private readonly world: World) {}

  /** The routes of the sign-in. Null: the call is not one of them. */
  handle(call: OAuthCall): OAuthAnswer | null {
    const route = `${call.method} ${call.path}`;
    switch (route) {
      case "POST /register":
        return this.#register(call.body);
      case "GET /authorize":
        return this.#authorize(call.query);
      case "GET /authorize/approve":
        return this.#approve(call.query.get("request") ?? "", call.query.get("person") ?? "");
      case "POST /token":
        return this.#token(call);
      case "POST /revoke":
        return this.#revoke(call);
      case "POST /oauth/key":
        return this.#key(call);
      default:
        return null;
    }
  }

  // ---------------------------------------------------------------- registering

  #register(body: unknown): OAuthAnswer {
    const sent = (body ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
    const name = typeof sent.client_name === "string" ? sent.client_name.trim() : "";
    if (!name || name.length > NAME_MAX) return oauthError(400, "invalid_client_metadata", `client_name is 1 to ${NAME_MAX} characters.`);
    const redirects = Array.isArray(sent.redirect_uris) ? sent.redirect_uris : [];
    if (redirects.length === 0 || !redirects.every(goodRedirect)) return oauthError(400, "invalid_redirect_uri", "Give redirect_uris that are https, or http on this machine.");
    const client: FakeClient = { id: token("scl"), secret: token("scs"), name, redirects: redirects as string[] };
    this.clients.set(client.id, client);
    return {
      status: 201,
      body: {
        client_id: client.id,
        client_secret: client.secret,
        client_name: name,
        redirect_uris: client.redirects,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "client_secret_basic",
      },
    };
  }

  /** The client a call names, when it also gives that client's secret: in the header, or in the form. */
  #client(call: OAuthCall, form: Record<string, string>): FakeClient | null {
    let id = form.client_id ?? "";
    let secret = form.client_secret ?? "";
    const basic = /^Basic (.+)$/.exec(call.headers.authorization ?? "");
    if (basic) {
      const [name, ...rest] = Buffer.from(basic[1], "base64").toString("utf8").split(":");
      id = decodeURIComponent(name);
      secret = decodeURIComponent(rest.join(":"));
    }
    const client = this.clients.get(id);
    return client && client.secret === secret ? client : null;
  }

  // ---------------------------------------------------------------- the consent page

  #authorize(query: URLSearchParams): OAuthAnswer {
    const client = this.clients.get(query.get("client_id") ?? "");
    const redirect = query.get("redirect_uri") ?? "";
    // A client or a redirect it does not know: the person is told here, and sent nowhere.
    if (!client || !client.redirects.includes(redirect)) return { status: 400, body: null, html: page("This sign-in cannot go on", "<p>The program that sent you here is not known to this Sensei.</p>") };
    const back = (error: string): OAuthAnswer => {
      const to = new URL(redirect);
      to.searchParams.set("error", error);
      if (query.get("state")) to.searchParams.set("state", query.get("state") as string);
      return { status: 302, body: null, headers: { location: to.href } };
    };
    if (query.get("response_type") !== "code") return back("unsupported_response_type");
    if (query.get("code_challenge_method") !== "S256" || !query.get("code_challenge")) return back("invalid_request");
    const id = token("sar");
    this.#pending.set(id, { client: client.id, redirect, state: query.get("state") ?? "", challenge: query.get("code_challenge") as string, scope: query.get("scope") ?? "" });
    while (this.#pending.size > 200) this.#pending.delete(this.#pending.keys().next().value as string);
    const people = this.world.people
      .filter((one) => !one.removed)
      .map((one) => {
        const can = one.role === "admin" || one.role === "developer";
        const name = escape(publicName(one.name) ?? "A person with no name");
        const href = `${this.base}/authorize/approve?request=${encodeURIComponent(id)}&person=${encodeURIComponent(one.id)}`;
        return `<li><a href="${href}" data-person="${escape(one.id)}"><b>${name}</b><span>${escape(one.role)}${one.account ? ", of another account" : ""}${can ? "" : ", cannot approve"}</span></a></li>`;
      })
      .join("");
    return {
      status: 200,
      body: null,
      html: page(
        `Let ${escape(client.name)} work for you on Sensei?`,
        `<p>It asks for a key in your name. This Sensei is made up, and so are these people. Pick who you are.</p><ul>${people}</ul>`,
      ),
    };
  }

  #approve(request: string, personId: string): OAuthAnswer {
    const pending = this.#pending.get(request);
    if (!pending) return { status: 400, body: null, html: page("This sign-in is over", "<p>Start again from Genba.</p>") };
    this.#pending.delete(request);
    const person = this.world.people.find((one) => one.id === personId && !one.removed);
    const to = new URL(pending.redirect);
    if (pending.state) to.searchParams.set("state", pending.state);
    // Only an admin or a developer can let a program work for them.
    if (!person || (person.role !== "admin" && person.role !== "developer")) {
      to.searchParams.set("error", "access_denied");
      return { status: 302, body: null, headers: { location: to.href } };
    }
    const code = token("sco");
    this.#codes.set(code, { ...pending, person: person.id, until: this.world.clock.now + CODE_FOR_MS, used: false, grant: null });
    to.searchParams.set("code", code);
    return { status: 302, body: null, headers: { location: to.href } };
  }

  /**
   * What the consent page does when a person picks who they are, without a
   * browser: the address Sensei sends them back to. For tests.
   */
  approve(authorize: string, personId: string): string {
    const url = new URL(authorize);
    const shown = this.#authorize(url.searchParams);
    if (shown.status === 302) return shown.headers?.location ?? "";
    if (shown.status !== 200) throw new Error("The fake's consent page refused the request.");
    const request = [...this.#pending.keys()].at(-1) as string;
    return this.#approve(request, personId).headers?.location ?? "";
  }

  // ---------------------------------------------------------------- tokens

  #tokens(grant: FakeGrant): OAuthAnswer {
    const now = this.world.clock.now;
    const access = token("sat");
    for (const [old, until] of grant.access) if (until <= now) grant.access.delete(old);
    grant.access.set(access, now + ACCESS_FOR_MS);
    grant.refresh_until = now + REFRESH_FOR_MS;
    return {
      status: 200,
      body: { access_token: access, token_type: "Bearer", expires_in: ACCESS_FOR_MS / 1000, refresh_token: grant.refresh, scope: grant.scope },
      headers: { "cache-control": "no-store" },
    };
  }

  #token(call: OAuthCall): OAuthAnswer {
    const form = (call.body ?? {}) as Record<string, string>;
    const client = this.#client(call, form);
    if (!client) return oauthError(401, "invalid_client", "The client is not known, or its secret is wrong.");
    const now = this.world.clock.now;
    if (form.grant_type === "authorization_code") {
      const code = this.#codes.get(form.code ?? "");
      if (!code || code.client !== client.id) return oauthError(400, "invalid_grant", "The code is not known.");
      if (code.used) {
        // A code that comes a second time may have been stolen: what the first use made is taken back.
        if (code.grant) this.revoke(code.grant);
        return oauthError(400, "invalid_grant", "The code was used already.");
      }
      if (code.until <= now) return oauthError(400, "invalid_grant", "The code is too old.");
      if (form.redirect_uri !== code.redirect) return oauthError(400, "invalid_grant", "The redirect is not the one the code was made for.");
      const verifier = form.code_verifier ?? "";
      if (!verifier || createHash("sha256").update(verifier).digest("base64url") !== code.challenge) {
        return oauthError(400, "invalid_grant", "The verifier does not fit the code.");
      }
      code.used = true;
      const grant: FakeGrant = {
        id: token("sgr"),
        client: client.id,
        person: code.person,
        scope: code.scope,
        refresh: token("srt"),
        refresh_until: now + REFRESH_FOR_MS,
        access: new Map(),
        revoked: false,
        key: null,
        keyCalls: [],
      };
      code.grant = grant.id;
      this.grants.set(grant.id, grant);
      return this.#tokens(grant);
    }
    if (form.grant_type === "refresh_token") {
      const grant = [...this.grants.values()].find((one) => one.refresh === form.refresh_token && one.client === client.id);
      if (!grant || grant.revoked || grant.refresh_until <= now || !this.#person(grant)) {
        return oauthError(400, "invalid_grant", "The refresh token is not good any more.");
      }
      if (this.rotates) grant.refresh = token("srt");
      return this.#tokens(grant);
    }
    return oauthError(400, "unsupported_grant_type", "The grant is a code or a refresh token.");
  }

  #person(grant: FakeGrant): FakePerson | undefined {
    return this.world.people.find((one) => one.id === grant.person && !one.removed);
  }

  /** Takes a grant back: its tokens stop working and its key is switched off. */
  revoke(id: string): void {
    const grant = this.grants.get(id);
    if (!grant) return;
    grant.revoked = true;
    grant.access.clear();
    const key = grant.key ? this.world.keys.get(grant.key) : undefined;
    if (key) key.off = true;
  }

  #revoke(call: OAuthCall): OAuthAnswer {
    const form = (call.body ?? {}) as Record<string, string>;
    const client = this.#client(call, form);
    if (!client) return oauthError(401, "invalid_client", "The client is not known, or its secret is wrong.");
    const grant = [...this.grants.values()].find((one) => one.refresh === form.token && one.client === client.id);
    // A token that is not known is answered the same way, as the standard says.
    if (grant) this.revoke(grant.id);
    return { status: 200, body: {} };
  }

  // ---------------------------------------------------------------- a key for the person

  #key(call: OAuthCall): OAuthAnswer {
    const now = this.world.clock.now;
    const given = /^Bearer (.+)$/.exec(call.headers.authorization ?? "")?.[1] ?? "";
    const grant = [...this.grants.values()].find((one) => (one.access.get(given) ?? 0) > now);
    const person = grant ? this.#person(grant) : undefined;
    if (!grant || grant.revoked || !person) throw new Refused(401, "invalid_token", "The access token is not good.");
    if (!grant.scope.split(/\s+/).includes("key")) throw new Refused(403, "insufficient_scope", "The token may not make a key.");
    if (person.role !== "admin" && person.role !== "developer") throw new Refused(403, "role_cannot_connect", "This person's role cannot connect a program.");
    grant.keyCalls = grant.keyCalls.filter((at) => now - at < MINUTE);
    if (grant.keyCalls.length >= KEYS_A_MINUTE) throw new Refused(429, "rate_limited", "Too many keys were asked for. Try again in a minute.");
    grant.keyCalls.push(now);
    const sent = (call.body ?? {}) as { name?: unknown };
    if (sent.name !== undefined && (typeof sent.name !== "string" || sent.name.length > NAME_MAX)) throw new Refused(400, "invalid_name", `The name is at most ${NAME_MAX} characters.`);
    // One live key for each grant: the one before is switched off.
    const before = grant.key ? this.world.keys.get(grant.key) : undefined;
    if (before) before.off = true;
    const key = `amfs_${randomBytes(30).toString("base64url")}`;
    const kept = { id: this.world.id(), key, person: person.id, kind: "person" as const, name: (sent.name as string | undefined) ?? null, until: now + KEY_FOR_MS, off: false, grant: grant.id };
    this.world.keys.set(key, kept);
    grant.key = key;
    return {
      status: 201,
      body: {
        key,
        id: kept.id,
        prefix: key.slice(0, 9),
        name: kept.name,
        project: { id: this.world.project.id, name: this.world.project.name, slug: this.world.project.slug },
        person: { id: person.id, name: publicName(person.name) },
        expires_at: new Date(kept.until).toISOString(),
        replaces: before?.id ?? null,
      },
    };
  }
}

/** A page of the made-up Sensei. It loads nothing and runs nothing. */
function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sensei (made up)</title>
<style>
body { margin: 0; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; font-size: 14px; color: #1f2030; background: #f4f4f7; }
main { max-width: 520px; margin: 64px auto; background: #fff; border: 1px solid #e3e3ea; border-radius: 16px; padding: 24px 28px; }
small { color: #9a9cab; border: 1px dashed #cfcfda; border-radius: 6px; padding: 2px 8px; font-size: 11px; }
h1 { font-size: 20px; margin: 14px 0 8px; }
p { color: #5c6072; margin: 0 0 16px; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
a { display: flex; align-items: baseline; gap: 10px; padding: 10px 14px; border: 1px solid #d9d9e4; border-radius: 10px; color: inherit; text-decoration: none; }
a:hover { border-color: #6d5df6; }
a span { color: #747889; font-size: 12.5px; margin-left: auto; }
</style>
</head>
<body><main data-fake-sensei><small>Made-up Sensei</small><h1>${title}</h1>${body}</main></body>
</html>
`;
}
