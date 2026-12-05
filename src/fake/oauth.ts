/**
 * The fake Sensei's sign-in: Sensei's side of `src/signin/oauth.ts`, in
 * the same order, answering what Sensei answers as it is built: the two
 * discovery documents, a registration, the way to the consent page, the
 * code changed for tokens, a token changed for a key, and a revocation.
 *
 * Everything is made up and held in memory. Sensei's consent page is on
 * its dashboard, where a person is signed in. The fake has no dashboard:
 * its page lists the fake's people, and picking one stands for that
 * person pressing Connect.
 */
import { createHash, randomBytes } from "node:crypto";
import { publicName } from "./runs.js";
import type { FakePerson, World } from "./world.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const ACCESS_FOR_MS = HOUR;
/** A refresh token's 30 days start again each time it is used. */
export const REFRESH_FOR_MS = 30 * DAY;
export const KEY_FOR_MS = 90 * DAY;
/** A code is good for two minutes, once. */
export const CODE_FOR_MS = 2 * MINUTE;
/** The way to the consent page is good for ten minutes. */
export const CONSENT_FOR_MS = 10 * MINUTE;
/** A refresh token that was replaced still works for this long. */
export const GRACE_MS = MINUTE;
/** How often one sign-in may ask for a key in a minute. A call that is refused is a call too. */
export const KEYS_A_MINUTE = 5;
const NAME_MAX = 60;
const KEY_BODY_MAX = 4096;

/** What the discovery documents list. `key` is never among them: it is asked for by name. */
const LISTED_SCOPES = ["runs", "offline_access"];
/** What a client may register for. */
const ASKABLE_SCOPES = ["runs", "key", "offline_access"];
/** The roles that may connect a program: the ones that may start a run. */
export const WRITER_ROLES = ["admin", "owner", "developer"];
const LOOPBACK = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

export const SERVER_DOCUMENT = "/.well-known/oauth-authorization-server";
export const RESOURCE_DOCUMENT = "/.well-known/oauth-protected-resource/mcp";
const CONSENT = "/oauth/consent";
const DECIDE = "/oauth/consent/decide";

/** The routes of the sign-in. With sign-in off, each of them answers 404. */
const ROUTES = new Set([
  `GET ${SERVER_DOCUMENT}`,
  `GET ${RESOURCE_DOCUMENT}`,
  "POST /register",
  "GET /authorize",
  `GET ${CONSENT}`,
  `GET ${DECIDE}`,
  "POST /token",
  "POST /revoke",
  "POST /oauth/key",
]);

export interface FakeClient {
  id: string;
  /** Null: a program with no secret, on a person's own machine. */
  secret: string | null;
  name: string | null;
  redirects: string[];
  scope: string;
  /** `client_secret_post`, `client_secret_basic` or `none`. */
  method: string;
}

/** What `/authorize` hands the consent page: Sensei signs it, the fake keeps it. */
interface Asked {
  client: string;
  redirect: string;
  state: string;
  challenge: string;
  scopes: string[];
  resource: string | null;
  until: number;
}

interface Code extends Asked {
  person: string;
  grant: string;
  used: boolean;
}

export interface FakeGrant {
  id: string;
  client: string;
  person: string;
  scopes: string[];
  refresh: string;
  refresh_until: number;
  /** The refresh token this one replaced, and until when it still works. */
  before: { refresh: string; until: number } | null;
  /** Each access token, with when it ends and the server it was asked for. */
  access: Map<string, { until: number; resource: string | null }>;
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
  /** The address the call came to, as `https://host`. */
  origin?: string;
}

export interface OAuthAnswer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
  /** A page, instead of JSON. */
  html?: string;
}

const token = (prefix: string): string => `${prefix}_${randomBytes(32).toString("base64url")}`;
const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };
/** A refusal as the sign-in writes it: never the shape of `/v1`. */
const refusal = (status: number, error: string, description: string, headers: Record<string, string> = {}): OAuthAnswer => ({
  status,
  body: { error, error_description: description },
  headers: { ...NO_STORE, ...headers },
});

const escape = (text: string): string => text.replace(/[&<>"']/g, (one) => `&#${one.charCodeAt(0)};`);

/** A client's name as it is stored: one line, at most 60 characters. */
function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const kept = [...name.replace(/\s/gu, " ").replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, "")].join("").split(" ").filter(Boolean).join(" ");
  return [...kept].slice(0, NAME_MAX).join("").trimEnd() || null;
}

/** A name with nothing in it that controls or formats text. */
const plain = (name: string): boolean => !/[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(name);

function urlOf(address: unknown): URL | null {
  if (typeof address !== "string") return null;
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

export class OAuth {
  readonly clients = new Map<string, FakeClient>();
  readonly grants = new Map<string, FakeGrant>();
  readonly #asked = new Map<string, Asked>();
  readonly #codes = new Map<string, Code>();
  /** False: this Sensei's deployment has not turned sign-in on. Every route of it answers 404. */
  on = true;
  /** Sensei's public address, when it is not the one a call came to. */
  publicUrl: string | null = null;
  /** Where its consent page is, when that is not under its own address: the demo puts it under Genba's. */
  base = "";

  constructor(private readonly world: World) {}

  /** The routes of the sign-in. Null: the call is not one of them. */
  handle(call: OAuthCall): OAuthAnswer | null {
    const route = `${call.method} ${call.path}`;
    if (!ROUTES.has(route)) return null;
    if (!this.on) return { status: 404, body: { detail: "Not Found" } };
    const at = (this.publicUrl ?? call.origin ?? "https://sensei.invalid").replace(/\/+$/, "");
    switch (route) {
      case `GET ${SERVER_DOCUMENT}`:
        return this.#about(at);
      case `GET ${RESOURCE_DOCUMENT}`:
        return this.#resource(at);
      case "POST /register":
        return this.#register(call.body);
      case "GET /authorize":
        return this.#authorize(call.query, at);
      case `GET ${CONSENT}`:
        return this.#consent(call.query.get("request") ?? "");
      case `GET ${DECIDE}`:
        return this.#decide(call.query.get("request") ?? "", call.query.get("decision") ?? "", call.query.get("person") ?? "");
      case "POST /token":
        return this.#token(call);
      case "POST /revoke":
        return this.#revoke(call);
      default:
        return this.#key(call, at);
    }
  }

  // ---------------------------------------------------------------- the discovery documents

  #about(at: string): OAuthAnswer {
    return {
      status: 200,
      body: {
        issuer: `${at}/`,
        authorization_endpoint: `${at}/authorize`,
        token_endpoint: `${at}/token`,
        registration_endpoint: `${at}/register`,
        scopes_supported: LISTED_SCOPES,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
        revocation_endpoint: `${at}/revoke`,
        revocation_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
        code_challenge_methods_supported: ["S256"],
      },
      headers: { "cache-control": "public, max-age=3600" },
    };
  }

  #resource(at: string): OAuthAnswer {
    return {
      status: 200,
      body: { resource: `${at}/mcp`, authorization_servers: [`${at}/`], scopes_supported: LISTED_SCOPES, bearer_methods_supported: ["header"] },
      headers: { "cache-control": "public, max-age=3600" },
    };
  }

  // ---------------------------------------------------------------- registering

  #register(body: unknown): OAuthAnswer {
    const sent = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    const invalid = (why: string): OAuthAnswer => refusal(400, "invalid_client_metadata", why);
    const redirects = Array.isArray(sent.redirect_uris) ? sent.redirect_uris : [];
    // Any address is taken: Sensei has no rule about https here. Where a person goes back to is said on its consent page.
    if (redirects.length === 0 || !redirects.every((one) => urlOf(one) !== null)) return invalid("redirect_uris: give at least one address.");
    const method = sent.token_endpoint_auth_method ?? "client_secret_post";
    if (method !== "none" && method !== "client_secret_post" && method !== "client_secret_basic") return invalid("token_endpoint_auth_method is not one Sensei takes.");
    // A registration that names no scope gets the two a connector always got, and can never ask for a key.
    const scope = typeof sent.scope === "string" ? sent.scope : LISTED_SCOPES.join(" ");
    const strange = scope.split(/\s+/).filter((one) => !ASKABLE_SCOPES.includes(one));
    if (strange.length > 0) return invalid(`Requested scopes are not valid: ${strange.join(", ")}`);
    const grants = Array.isArray(sent.grant_types) ? sent.grant_types : ["authorization_code", "refresh_token"];
    if (!grants.includes("authorization_code") || !grants.includes("refresh_token")) return invalid("grant_types must be authorization_code and refresh_token");
    const responses = Array.isArray(sent.response_types) ? sent.response_types : ["code"];
    if (!responses.includes("code")) return invalid("response_types must include 'code' for authorization_code grant");
    const client: FakeClient = {
      id: randomBytes(16).toString("hex"),
      secret: method === "none" ? null : randomBytes(32).toString("hex"),
      name: cleanName(sent.client_name),
      redirects: redirects as string[],
      scope,
      method: method as string,
    };
    this.clients.set(client.id, client);
    return {
      status: 201,
      body: {
        client_id: client.id,
        ...(client.secret === null ? {} : { client_secret: client.secret }),
        client_id_issued_at: Math.floor(this.world.clock.now / 1000),
        redirect_uris: client.redirects,
        token_endpoint_auth_method: client.method,
        grant_types: grants,
        response_types: responses,
        scope,
        ...(client.name === null ? {} : { client_name: client.name }),
      },
    };
  }

  /** True when the client may be sent back to this address: one it registered, or on this machine, the same but for the port. */
  #mayGoBack(client: FakeClient, redirect: string): boolean {
    if (client.redirects.includes(redirect)) return true;
    const asked = urlOf(redirect);
    if (!asked || !LOOPBACK.has(asked.hostname)) return false;
    return client.redirects.some((one) => {
      const known = urlOf(one);
      return known !== null && LOOPBACK.has(known.hostname) && known.protocol === asked.protocol && known.pathname === asked.pathname;
    });
  }

  /**
   * Who a call to `/token` is from. The id comes in the form or in a Basic
   * header, and so does the secret, whichever way the client registered.
   */
  #client(call: OAuthCall, form: Record<string, string>): FakeClient | null {
    let id = form.client_id ?? "";
    let secret = form.client_secret ?? "";
    const basic = /^Basic (.+)$/.exec(call.headers.authorization ?? "");
    if (basic) {
      const [name, ...rest] = Buffer.from(basic[1], "base64").toString("utf8").split(":");
      const named = decodeURIComponent(name);
      if (id && named !== id) return null;
      id = named;
      secret = decodeURIComponent(rest.join(":")) || secret;
    }
    const client = this.clients.get(id);
    if (!client) return null;
    return client.secret === null || client.secret === secret ? client : null;
  }

  // ---------------------------------------------------------------- the way to the consent page

  #authorize(query: URLSearchParams, at: string): OAuthAnswer {
    const state = query.get("state");
    const said = (error: string, description: string): OAuthAnswer => ({ status: 400, body: { error, error_description: description, ...(state ? { state } : {}) }, headers: { "cache-control": "no-store" } });
    const client = this.clients.get(query.get("client_id") ?? "");
    // A client or an address Sensei does not know: said here, and the person is sent nowhere.
    if (!client) return said("invalid_request", `Client ID '${query.get("client_id") ?? ""}' not found`);
    const redirect = query.get("redirect_uri") ?? client.redirects[0];
    if (!this.#mayGoBack(client, redirect)) return said("invalid_request", `Redirect URI '${redirect}' not registered for client`);
    const back = (error: string, description: string): OAuthAnswer => {
      const to = new URL(redirect);
      to.searchParams.set("error", error);
      to.searchParams.set("error_description", description);
      if (state) to.searchParams.set("state", state);
      return { status: 302, body: null, headers: { location: to.href, "cache-control": "no-store" } };
    };
    if (query.get("response_type") !== "code") return back("unsupported_response_type", "response_type must be code");
    if (query.get("code_challenge_method") !== "S256" || !query.get("code_challenge")) return back("invalid_request", "code_challenge with S256 is required");
    // A scope the client did not register for is refused before anyone is asked.
    const wanted = query.get("scope")?.split(" ") ?? null;
    const registered = client.scope.split(" ");
    const extra = wanted?.find((one) => !registered.includes(one));
    if (extra !== undefined) return back("invalid_scope", `Client was not registered with scope ${extra}`);
    // Runs is always asked for with a key: a key starts runs.
    const scopes = (wanted ?? LISTED_SCOPES).filter((one) => ASKABLE_SCOPES.includes(one));
    if (!scopes.includes("runs")) scopes.unshift("runs");
    const id = token("req");
    this.#asked.set(id, { client: client.id, redirect, state: state ?? "", challenge: query.get("code_challenge") as string, scopes, resource: query.get("resource"), until: this.world.clock.now + CONSENT_FOR_MS });
    while (this.#asked.size > 200) this.#asked.delete(this.#asked.keys().next().value as string);
    return { status: 302, body: null, headers: { location: `${this.base || at}${CONSENT}?request=${encodeURIComponent(id)}`, "cache-control": "no-store" } };
  }

  #pending(request: string): Asked | null {
    const asked = this.#asked.get(request);
    return asked && asked.until > this.world.clock.now ? asked : null;
  }

  /** The consent page: who asks, what for, and where the browser goes back to. */
  #consent(request: string): OAuthAnswer {
    const asked = this.#pending(request);
    const client = asked ? this.clients.get(asked.client) : undefined;
    if (!asked || !client) return { status: 400, body: null, html: page("This sign-in is over", "<p>This authorization request is invalid or has expired. Start again from Genba.</p>") };
    const to = urlOf(asked.redirect);
    const where = to && LOOPBACK.has(to.hostname) ? "a program on this computer" : (to?.host ?? "an app on this device");
    const link = (rest: string): string => `${this.base}${DECIDE}?request=${encodeURIComponent(request)}&${rest}`;
    const people = this.world.people
      .filter((one) => !one.removed)
      .map((one) => {
        const name = escape(publicName(one.name) ?? "A person with no name");
        const can = WRITER_ROLES.includes(one.role);
        return `<li><a href="${link(`decision=approve&person=${encodeURIComponent(one.id)}`)}" data-person="${escape(one.id)}"><b>${name}</b><span>${escape(one.role)}${one.account ? ", of another account" : ""}${can ? "" : ", cannot connect"}</span></a></li>`;
      })
      .join("");
    return {
      status: 200,
      body: null,
      html: page(
        `Connect ${escape(client.name ?? client.id)} to Sensei?`,
        `<p>It asks to start runs and to create a Sensei key in your name. After you connect, your browser goes back to ${escape(where)}.</p>` +
          `<p>This Sensei is made up, and so are these people. Pick who you are, and that person presses Connect.</p><ul>${people}</ul>` +
          `<p class="foot"><a href="${link("decision=deny")}" data-do="cancel">Cancel</a></p>`,
      ),
    };
  }

  /** What the consent page does with Connect or Cancel. */
  #decide(request: string, decision: string, personId: string): OAuthAnswer {
    const asked = this.#pending(request);
    if (!asked) return { status: 400, body: null, html: page("This sign-in is over", "<p>This authorization request is invalid or has expired. Start again from Genba.</p>") };
    const to = new URL(asked.redirect);
    const away = (): OAuthAnswer => {
      this.#asked.delete(request);
      if (asked.state) to.searchParams.set("state", asked.state);
      return { status: 302, body: null, headers: { location: to.href } };
    };
    if (decision !== "approve") {
      to.searchParams.set("error", "access_denied");
      to.searchParams.set("error_description", "The user declined to connect Sensei.");
      return away();
    }
    const person = this.world.people.find((one) => one.id === personId && !one.removed);
    // A role that only reads stays here: the program is told nothing, and the person is never sent back.
    if (!person || !WRITER_ROLES.includes(person.role)) {
      return { status: 403, body: null, html: page("This cannot be connected", `<p data-cannot-connect>Your role can read runs but not start them. Ask an admin to connect this.</p>`) };
    }
    // One live grant for a person and a client: approving again changes its scopes, and makes no second one.
    const grant = this.#grantOf(asked.client, person.id) ?? this.#newGrant(asked.client, person.id);
    grant.scopes = [...asked.scopes].sort();
    const code = token("amfs_ac");
    this.#codes.set(code, { ...asked, person: person.id, grant: grant.id, until: this.world.clock.now + CODE_FOR_MS, used: false });
    to.searchParams.set("code", code);
    return away();
  }

  #grantOf(client: string, person: string): FakeGrant | undefined {
    return [...this.grants.values()].find((one) => one.client === client && one.person === person && !one.revoked);
  }

  #newGrant(client: string, person: string): FakeGrant {
    const grant: FakeGrant = { id: this.world.id(), client, person, scopes: [], refresh: "", refresh_until: 0, before: null, access: new Map(), revoked: false, key: null, keyCalls: [] };
    this.grants.set(grant.id, grant);
    return grant;
  }

  /** The address `/authorize` sends a browser to, without a browser. For tests. */
  #consentOf(authorize: string): { request: string } | { location: string } {
    const url = new URL(authorize);
    const sent = this.handle({ method: "GET", path: "/authorize", query: url.searchParams, headers: {}, body: undefined, origin: url.origin });
    if (!sent || sent.status !== 302) throw new Error("The fake's sign-in refused the request.");
    const location = sent.headers?.location ?? "";
    const request = new URL(location, "https://sensei.invalid").searchParams.get("request");
    return location.includes(CONSENT) && request ? { request } : { location };
  }

  /**
   * What Sensei answers when a person presses Connect, without a browser:
   * a 302 back to the program, or its own page with a 403 for a person
   * whose role cannot connect, who is never sent back. For tests.
   */
  connect(authorize: string, personId: string): OAuthAnswer {
    const asked = this.#consentOf(authorize);
    if ("location" in asked) return { status: 302, body: null, headers: { location: asked.location } };
    return this.#decide(asked.request, "approve", personId);
  }

  /** The address Sensei sends a person back to after Connect. It throws for one whose role cannot connect: they never come back. For tests. */
  approve(authorize: string, personId: string): string {
    const answer = this.connect(authorize, personId);
    if (answer.status !== 302) throw new Error("This person's role cannot connect: Sensei keeps them on its own page.");
    return answer.headers?.location ?? "";
  }

  /** What happens when a person presses Cancel: the address they are sent back to, with `access_denied`. For tests. */
  cancel(authorize: string): string {
    const asked = this.#consentOf(authorize);
    return "location" in asked ? asked.location : (this.#decide(asked.request, "deny", "").headers?.location ?? "");
  }

  // ---------------------------------------------------------------- tokens

  /** A new access token, and with `rotate` a new refresh token: the one before works a minute more. */
  #issue(grant: FakeGrant, scopes: string[], resource: string | null, rotate: boolean): OAuthAnswer {
    const now = this.world.clock.now;
    const access = token("amfs_at");
    for (const [old, kept] of grant.access) if (kept.until <= now) grant.access.delete(old);
    grant.access.set(access, { until: now + ACCESS_FOR_MS, resource });
    let refresh: string | undefined;
    if (rotate && scopes.includes("offline_access")) {
      refresh = token("amfs_rt");
      if (grant.refresh) grant.before = { refresh: grant.refresh, until: now + GRACE_MS };
      grant.refresh = refresh;
    }
    // Used or replaced, the refresh token's 30 days start again. They never move back.
    grant.refresh_until = Math.max(grant.refresh_until, now + REFRESH_FOR_MS);
    return {
      status: 200,
      body: { access_token: access, token_type: "Bearer", expires_in: ACCESS_FOR_MS / 1000, scope: scopes.join(" "), ...(refresh === undefined ? {} : { refresh_token: refresh }) },
      headers: NO_STORE,
    };
  }

  /** The grant a refresh token is of: the token it holds now, or the one before it within its minute. */
  #byRefresh(given: string | undefined): { grant: FakeGrant; before: boolean } | null {
    if (!given) return null;
    const now = this.world.clock.now;
    for (const grant of this.grants.values()) {
      if (grant.revoked) continue;
      if (grant.refresh === given && grant.refresh_until > now) return { grant, before: false };
      if (grant.before?.refresh === given && grant.before.until > now) return { grant, before: true };
    }
    return null;
  }

  #token(call: OAuthCall): OAuthAnswer {
    const form = (call.body ?? {}) as Record<string, string>;
    const client = this.#client(call, form);
    if (!client) return refusal(401, "invalid_client", "Client authentication failed");
    const now = this.world.clock.now;
    // A grant that is refused is answered 401, as every token that is not good.
    const gone = (why: string): OAuthAnswer => refusal(401, "invalid_grant", why);
    if (form.grant_type === "authorization_code") {
      const code = this.#codes.get(form.code ?? "");
      if (!code || code.client !== client.id) return gone("authorization code does not exist");
      if (code.until <= now) return gone("authorization code has expired");
      if (form.redirect_uri !== code.redirect) return refusal(400, "invalid_request", "redirect_uri did not match the one used when creating auth code");
      const verifier = form.code_verifier ?? "";
      if (!verifier || createHash("sha256").update(verifier).digest("base64url") !== code.challenge) return gone("incorrect code_verifier");
      const grant = this.grants.get(code.grant);
      if (code.used) {
        // A code that comes a second time may have been stolen: the whole sign-in is taken back.
        this.revoke(code.grant);
        return gone("authorization code has already been used");
      }
      code.used = true;
      if (!grant || grant.revoked || !this.#person(grant)) return gone("authorization code does not exist");
      return this.#issue(grant, code.scopes, code.resource, true);
    }
    if (form.grant_type === "refresh_token") {
      const found = this.#byRefresh(form.refresh_token);
      if (!found || found.grant.client !== client.id || !this.#person(found.grant)) return gone("refresh token does not exist");
      // A client with a secret keeps its refresh token: the answer carries none. One with no secret gets a new one each time.
      return this.#issue(found.grant, found.grant.scopes, null, !found.before && client.secret === null);
    }
    return refusal(400, "unsupported_grant_type", "The grant is a code or a refresh token.");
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
    for (const key of this.world.keys.values()) if (key.grant === grant.id) key.off = true;
  }

  /**
   * `POST /revoke`. Who asks is read from `client_id` in the form and
   * nowhere else, and a client that registered for a Basic header must
   * send one. Sensei does not check the secret here.
   */
  #revoke(call: OAuthCall): OAuthAnswer {
    const form = (call.body ?? {}) as Record<string, string>;
    const said = (why: string): OAuthAnswer => ({ status: 401, body: { error: "unauthorized_client", error_description: why } });
    if (!form.client_id) return said("Missing client_id");
    const client = this.clients.get(form.client_id);
    if (!client) return said("Invalid client_id");
    if (client.method === "client_secret_basic" && !/^Basic /.test(call.headers.authorization ?? "")) return said("Missing or invalid Basic authentication in Authorization header");
    if (!form.token) return { status: 400, body: { error: "invalid_request", error_description: "token: Field required" } };
    // An access token is only dropped: the sign-in and its key stay.
    for (const grant of this.grants.values()) {
      if (grant.client === client.id && grant.access.delete(form.token)) return { status: 200, body: undefined, headers: NO_STORE };
    }
    // A refresh token takes the whole sign-in with it. One that is nobody's is answered the same.
    const found = this.#byRefresh(form.token);
    if (found && found.grant.client === client.id) this.revoke(found.grant.id);
    return { status: 200, body: undefined, headers: NO_STORE };
  }

  // ---------------------------------------------------------------- a key for the person

  #key(call: OAuthCall, at: string): OAuthAnswer {
    const now = this.world.clock.now;
    const bearer = /^Bearer\s+(.+)$/i.exec((call.headers.authorization ?? "").trim())?.[1].trim() ?? "";
    const unknown = (why: string): OAuthAnswer => refusal(401, "invalid_token", why, { "www-authenticate": 'Bearer realm="Sensei", error="invalid_token"' });
    if (!bearer.startsWith("amfs_at_")) return unknown("Send the access token of a sign-in as 'Authorization: Bearer <token>'. A Sensei key is not taken here.");
    const grant = [...this.grants.values()].find((one) => !one.revoked && (one.access.get(bearer)?.until ?? 0) > now);
    if (!grant) return unknown("This sign-in has ended. Sign in again.");
    // A token names the server it was asked for. One that names none is judged on its scope alone.
    const resource = grant.access.get(bearer)?.resource?.replace(/\/+$/, "");
    if (resource && resource !== at && !resource.startsWith(`${at}/`)) return unknown("This token was given for another server.");
    const scope = (): OAuthAnswer => refusal(403, "insufficient_scope", "This sign-in does not cover making a key. Sign in again and ask for the scope key.", { "www-authenticate": 'Bearer realm="Sensei", error="insufficient_scope", scope="key"' });
    if (!grant.scopes.includes("key")) return scope();
    // Counted before the body is read: a call that is refused is a call too.
    grant.keyCalls = grant.keyCalls.filter((made) => now - made < MINUTE);
    if (grant.keyCalls.length >= KEYS_A_MINUTE) {
      const wait = Math.max(1, Math.ceil((grant.keyCalls[0] + MINUTE - now) / 1000));
      return refusal(429, "rate_limited", `This sign-in asked for a key ${KEYS_A_MINUTE} times in a minute. Ask again in ${wait}s.`, {
        "retry-after": String(wait),
        "x-ratelimit-limit": String(KEYS_A_MINUTE),
        "x-ratelimit-remaining": "0",
        "x-ratelimit-window": "60",
      });
    }
    grant.keyCalls.push(now);
    if (JSON.stringify(call.body ?? {}).length > KEY_BODY_MAX) return refusal(413, "body_too_large", "Request body too large.");
    if (call.body !== undefined && (typeof call.body !== "object" || call.body === null || Array.isArray(call.body))) return refusal(400, "invalid_json", "Body must be a JSON object.");
    const sent = (call.body ?? {}) as Record<string, unknown>;
    for (const field of Object.keys(sent)) {
      // The key is always for the account's default project: a body may not name one, and the Keys page does not move it either.
      if (field.startsWith("project")) return refusal(400, "project_not_supported", "A key made here is always on the account's default project. Leave the project out.");
      if (field !== "name") return refusal(400, "invalid_request", `Unknown field '${field.slice(0, 40)}'. The body takes name and nothing else.`);
    }
    let name: string | null = null;
    if (sent.name !== undefined && sent.name !== null) {
      if (typeof sent.name !== "string" || !plain(sent.name)) return refusal(400, "invalid_name", `name is one line of plain text, at most ${NAME_MAX} characters.`);
      if (sent.name.trim().length > NAME_MAX) return refusal(400, "invalid_name", `name is at most ${NAME_MAX} characters.`);
      name = sent.name.trim() || null;
    }
    // The role is read now, and not when the person approved.
    const person = this.#person(grant);
    if (!person || !WRITER_ROLES.includes(person.role)) {
      return refusal(403, "role_cannot_connect", "This person's role can read runs but not start them, or they are no longer in the account. An admin or a developer signs a program in.");
    }
    const project = this.world.defaultProject;
    name ??= `${(this.clients.get(grant.client)?.name ?? "").slice(0, NAME_MAX - " (signed in)".length).trimEnd()} (signed in)`.trim();
    // One live key for each sign-in: the one before is switched off, and named.
    const before = grant.key ? this.world.keys.get(grant.key) : undefined;
    if (before) before.off = true;
    const key = `amfs_${randomBytes(32).toString("base64url")}`;
    const kept = { id: this.world.id(), key, person: person.id, kind: "person" as const, name, until: now + KEY_FOR_MS, off: false, grant: grant.id, project };
    this.world.keys.set(key, kept);
    grant.key = key;
    return {
      status: 201,
      body: {
        key,
        id: kept.id,
        prefix: key.slice(0, 12),
        name,
        project: project ? { id: project.id, name: project.name, slug: project.slug } : null,
        // A name that is an address is never answered.
        person: { id: person.id, name: publicName(person.name) },
        expires_at: new Date(kept.until).toISOString(),
        replaces: before?.id ?? null,
      },
      headers: { ...NO_STORE, "x-ratelimit-limit": String(KEYS_A_MINUTE), "x-ratelimit-remaining": String(KEYS_A_MINUTE - grant.keyCalls.length), "x-ratelimit-window": "60" },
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
li a { display: flex; align-items: baseline; gap: 10px; padding: 10px 14px; border: 1px solid #d9d9e4; border-radius: 10px; color: inherit; text-decoration: none; }
li a:hover { border-color: #6d5df6; }
li a span { color: #747889; font-size: 12.5px; margin-left: auto; }
.foot { margin: 16px 0 0; }
.foot a { color: #5c6072; }
</style>
</head>
<body><main data-fake-sensei><small>Made-up Sensei</small><h1>${title}</h1>${body}</main></body>
</html>
`;
}
