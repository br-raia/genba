/**
 * Signing in with Sensei, and nothing else. Everything Genba knows of
 * Sensei's sign-in is in this file: the routes, what is sent to each, what
 * comes back, and the words for what can go wrong. When Sensei's side
 * moves, this is the file that moves with it. The fake's side of the same
 * flow is `src/fake/oauth.ts`, in the same order.
 *
 * Sensei is an OAuth 2.1 authorisation server at the same address as its
 * API. Genba reads Sensei's two discovery documents, registers once as a
 * web client with a secret, sends a person to Sensei's own page with PKCE,
 * changes the code for tokens, and changes the access token for a Sensei
 * key in that person's name.
 *
 * A Sensei has sign-in on only when its deployment turns it on. Where it
 * is off, every address here answers 404, and that is said as what it is.
 *
 * Nothing here logs, and no error it makes carries what Sensei sent back:
 * a code and a sentence of Genba's own, never a token, a secret or a key.
 */
import { createHash, randomBytes } from "node:crypto";
import type { FetchLike } from "@senselab-ai/sensei";

/**
 * What Genba registers for and asks for, word for word: to start runs, a
 * key in the person's name, and to stay signed in. Sensei refuses a scope
 * a client did not register for, and adds `runs` to any request for a key.
 * Its discovery documents never list `key`, so the scopes are not read from them.
 */
export const SCOPES = "runs key offline_access";
/** Where Sensei sends the person back to, under Genba's address. */
export const CALLBACK_PATH = "/auth/callback";
/** Sensei cuts a client's name at this many characters, and takes a key's name of at most as many. */
export const NAME_MAX = 60;
const NAME_START = "Genba at ";
/** What is kept of a host's first label when that label alone is too long. */
const FIRST_LABEL_MIN = 8;

/**
 * The name Genba gives itself on Sensei, where a person reads it on the
 * consent page and on their Keys page: "Genba at" and its host, in the 60
 * characters Sensei keeps of a name. Sensei cuts a longer name where the
 * 60 end, in the middle of the host, so Genba cuts its own.
 *
 * The whole host when it fits; an IPv6 address always does. A longer one is
 * cut as a person would cut it: the port stays, the labels at the end stay
 * (they say whose it is), the first one stays (it says what it is), and
 * what is between them is "…". A label is whole or gone, unless the first
 * one alone is too long.
 */
export function genbaName(host: string): string {
  const whole = `${NAME_START}${host}`;
  if (whole.length <= NAME_MAX) return whole;
  // The port is after the last colon, and an IPv6 address ends at its bracket.
  const colon = host.startsWith("[") ? host.indexOf("]") + 1 : host.lastIndexOf(":");
  const at = colon > 0 ? colon : host.length;
  const port = host.slice(at);
  return `${NAME_START}${shortHost(host.slice(0, at), NAME_MAX - NAME_START.length - port.length)}${port}`;
}

/** A host name in `room` characters: its first label, "…", and as many of its last labels as fit. */
function shortHost(name: string, room: number): string {
  const labels = name.split(".");
  const first = labels[0] ?? "";
  // From the end, leaving room for the first label (or the start of a long one) and the "…".
  let tail = "";
  let from = labels.length;
  while (from > 1) {
    const next = labels.slice(from - 1).join(".");
    if (Math.min(first.length, FIRST_LABEL_MIN) + 1 + next.length > room) break;
    tail = next;
    from -= 1;
  }
  // From the start, whole labels while they fit.
  let head = "";
  for (let to = 1; to < from; to += 1) {
    const next = labels.slice(0, to).join(".");
    if (next.length + 1 + tail.length > room) break;
    head = next;
  }
  if (!head) head = first.slice(0, Math.max(0, room - 1 - tail.length));
  return `${head}…${tail}`;
}
/** Where Sensei says which addresses its sign-in has, under its own address. */
export const SERVER_DOCUMENT = "/.well-known/oauth-authorization-server";
/** Where Sensei says which server a token is asked for. */
export const RESOURCE_DOCUMENT = "/.well-known/oauth-protected-resource/mcp";
/** Where a token is changed for a key: beside the sign-in, under Sensei's own address. */
export const KEY_PATH = "/oauth/key";
/** How long to wait after Sensei says "too often" without saying for how long, in seconds. */
export const WAIT_S = 60;
/** The longest wait Genba takes from Sensei, in seconds. */
const WAIT_MOST_S = 3600;

const CALL_TIMEOUT_MS = 20_000;

export interface OAuthServer {
  /** Sensei's base address, without a slash at the end. */
  url: string;
  /** For tests and the demo: a `fetch` that reaches a fake Sensei. */
  fetch?: FetchLike;
}

/** What Sensei's discovery documents say: the addresses of its sign-in, and the server a token is for. */
export interface Found {
  authorize: string;
  token: string;
  register: string;
  revoke: string;
  /** Sent with the person to Sensei's page. Sensei gives a key only for a token of its own address or under it. */
  resource: string;
}

export interface OAuthClient {
  id: string;
  secret: string;
}

export interface Tokens {
  access: string;
  /** The refresh token to keep. A web client keeps the one it has: Sensei sends a new one only with the code. */
  refresh: string;
}

export interface MintedKey {
  key: string;
  id: string | null;
  /** When the key ends: 90 days on. Null: Sensei did not say. */
  expires_at: string | null;
  person: { id: string | null; name: string | null };
  /** The project the key is for: always the account's default. Null: the account has none. Left out: Sensei did not say. */
  project?: { id: string; name: string | null } | null;
  /** The id of the key of the same sign-in that this one switched off. */
  replaces: string | null;
}

/** The codes of what can go wrong, each with the sentence a person reads. */
export const SIGN_IN_SENTENCES = {
  unreachable: "Genba cannot reach Sensei. Check the connection, then sign in again.",
  sensei_problem: "Sensei had a problem. Try again in a moment.",
  busy: "Sensei is asked too often. Wait a minute, then sign in again.",
  off: "Sign-in is not turned on on this Sensei yet, so nobody can sign in to this Genba until whoever runs Sensei turns it on.",
  denied: "You cancelled on Sensei's page, so you are not signed in.",
  role_cannot_connect: "Your role on Sensei cannot sign in to Genba. Ask an admin of the project for the developer role.",
  role_changed: "Your role on Sensei changed and cannot sign in to Genba any more. Ask an admin of the project for the developer role.",
  no_longer: "Your sign-in is over. Sign in again.",
  not_known: "Sensei does not know this Genba any more. Sign in again.",
  not_expected: "Sensei answered something Genba does not know. Update Genba, then sign in again.",
} as const;

export type SignInCode = keyof typeof SIGN_IN_SENTENCES;

export class SignInProblem extends Error {
  readonly code: SignInCode;
  /** The HTTP status, or 0 when Sensei was not reached. */
  readonly status: number;
  /** For `busy`: how many seconds Sensei said to wait. */
  readonly wait: number;

  constructor(code: SignInCode, status: number, wait = 0) {
    super(SIGN_IN_SENTENCES[code]);
    this.name = "SignInProblem";
    this.code = code;
    this.status = status;
    this.wait = wait;
  }

  /** True when it may work on a later try: the network, a busy or broken Sensei, or one whose sign-in is off for now. */
  get passing(): boolean {
    return this.code === "unreachable" || this.code === "sensei_problem" || this.code === "busy" || this.code === "off";
  }
}

// ---------------------------------------------------------------- PKCE and state

export interface Pkce {
  verifier: string;
  challenge: string;
}

/** A verifier only Genba knows, and the S256 challenge Sensei is given. */
export function newPkce(): Pkce {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export const newState = (): string => randomBytes(24).toString("base64url");

/** Where Sensei sends a person back to, for a Genba at `genbaUrl`. Sensei matches it exactly. */
export const redirectOf = (genbaUrl: string): string => `${genbaUrl.replace(/\/+$/, "")}${CALLBACK_PATH}`;

const THIS_MACHINE = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** True for an address Genba sends a secret, a token or a person to: https, or http on this machine only. */
export function usable(address: unknown): address is string {
  if (typeof address !== "string") return false;
  try {
    const url = new URL(address);
    if (url.username || url.password) return false;
    return url.protocol === "https:" || (url.protocol === "http:" && THIS_MACHINE.has(url.hostname));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- the calls

/** An answer as `send` reads it: the status, the text, and the headers when the one who fetched has them. */
type Answered = Awaited<ReturnType<FetchLike>> & { headers?: { get(name: string): string | null } };

interface Got {
  status: number;
  body: Record<string, unknown>;
}

/** The code of a refusal. Sensei's sign-in writes `{"error", "error_description"}`; its API writes `{"error": {"code"}}`. */
function codeOf(body: Record<string, unknown>): string {
  const error = body.error;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string") return (error as { code: string }).code;
  return "";
}

/** The seconds of a `Retry-After`, within what Genba takes. A date, or nothing, is a minute. */
function waitOf(answer: Answered): number {
  const said = Number(answer.headers?.get("retry-after") ?? "");
  return Number.isFinite(said) && said >= 1 ? Math.min(Math.ceil(said), WAIT_MOST_S) : WAIT_S;
}

/**
 * One call to Sensei's sign-in, made once: nothing here tries again.
 * 404 is a Sensei with sign-in off, 429 says how long to wait, and 5xx
 * (`temporarily_unavailable` among them) is for a later try.
 */
async function send(server: OAuthServer, method: "GET" | "POST", address: string, headers: Record<string, string>, body?: string): Promise<Got> {
  const reach: FetchLike = server.fetch ?? ((url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) }));
  let answer: Answered;
  let text: string;
  try {
    answer = await reach(address, { method, headers: { accept: "application/json", ...headers }, ...(body === undefined ? {} : { body }) });
    text = await answer.text();
  } catch {
    // What was thrown may name the address or the body: none of it is passed on.
    throw new SignInProblem("unreachable", 0);
  }
  const { status } = answer;
  if (status === 404) throw new SignInProblem("off", status);
  if (status === 429) throw new SignInProblem("busy", status, waitOf(answer));
  if (status >= 500) throw new SignInProblem("sensei_problem", status);
  const parsed = parse(text);
  const read = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  return { status, body: read };
}

/** What Sensei answered, as data. Anything that is not JSON reads as nothing. */
function parse(text: string): unknown {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString();
const FORM = { "content-type": "application/x-www-form-urlencoded" };
const JSON_TYPE = { "content-type": "application/json" };
const base = (server: OAuthServer): string => server.url.replace(/\/+$/, "");

/** How a web client says who it is at `/token` and `/revoke`: its id and its secret, in the form. Sensei's `/revoke` reads the id nowhere else. */
const asClient = (client: OAuthClient): Record<string, string> => ({ client_id: client.id, client_secret: client.secret });

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * `GET /.well-known/oauth-authorization-server` and
 * `GET /.well-known/oauth-protected-resource/mcp`: where Sensei's sign-in
 * is, and which server a token is asked for. Genba guesses neither.
 */
export async function discover(server: OAuthServer): Promise<Found> {
  const [about, resource] = await Promise.all([send(server, "GET", `${base(server)}${SERVER_DOCUMENT}`, {}), send(server, "GET", `${base(server)}${RESOURCE_DOCUMENT}`, {})]);
  if (about.status >= 300 || resource.status >= 300) throw new SignInProblem("not_expected", about.status >= 300 ? about.status : resource.status);
  const found: Found = {
    authorize: text(about.body.authorization_endpoint),
    token: text(about.body.token_endpoint),
    register: text(about.body.registration_endpoint),
    revoke: text(about.body.revocation_endpoint),
    resource: text(resource.body.resource),
  };
  // A secret, a token and a person go to these: each is https, or on this machine.
  if (![found.authorize, found.token, found.register, found.revoke, found.resource].every(usable)) throw new SignInProblem("not_expected", about.status);
  const methods = about.body.code_challenge_methods_supported;
  if (Array.isArray(methods) && !methods.includes("S256")) throw new SignInProblem("not_expected", about.status);
  return found;
}

/** `POST /register`: Genba registers itself, once. A web client that names no way to say who it is gets a secret. */
export async function register(server: OAuthServer, found: Found, name: string, redirect: string): Promise<OAuthClient> {
  const body = {
    client_name: name.slice(0, NAME_MAX),
    redirect_uris: [redirect],
    scope: SCOPES,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
  const got = await send(server, "POST", found.register, JSON_TYPE, JSON.stringify(body));
  const id = text(got.body.client_id);
  const secret = text(got.body.client_secret);
  if (got.status >= 300 || !id || !secret) throw new SignInProblem("not_expected", got.status);
  return { id, secret };
}

/** `GET /authorize`: the address the person is sent to. Sensei sends them on to its own page, where they say yes. */
export function authorizeUrl(found: Pick<Found, "authorize" | "resource">, client: Pick<OAuthClient, "id">, redirect: string, state: string, challenge: string): string {
  const url = new URL(found.authorize);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client.id,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: SCOPES,
    state,
    resource: found.resource,
  }).toString();
  return url.href;
}

function tokensOf(got: Got, before?: string): Tokens {
  if (got.status >= 300) {
    const code = codeOf(got.body);
    if (code === "invalid_client") throw new SignInProblem("not_known", got.status);
    if (code === "invalid_grant" || code === "access_denied" || got.status === 401) throw new SignInProblem("no_longer", got.status);
    throw new SignInProblem("not_expected", got.status);
  }
  const access = text(got.body.access_token);
  // A refresh answers a web client with no refresh token: the one sent stays, and Sensei moves its 30 days on.
  const refresh = text(got.body.refresh_token) || (before ?? "");
  if (!access || !refresh) throw new SignInProblem("not_expected", got.status);
  return { access, refresh };
}

/** `POST /token` with the code Sensei sent the person back with, and the verifier only Genba has. The code is good for two minutes, once. */
export async function exchange(server: OAuthServer, found: Found, client: OAuthClient, code: string, verifier: string, redirect: string): Promise<Tokens> {
  const body = form({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect, ...asClient(client) });
  return tokensOf(await send(server, "POST", found.token, FORM, body));
}

/** `POST /token` with the refresh token: a new access token, an hour long. */
export async function refresh(server: OAuthServer, found: Found, client: OAuthClient, refreshToken: string): Promise<Tokens> {
  const body = form({ grant_type: "refresh_token", refresh_token: refreshToken, ...asClient(client) });
  return tokensOf(await send(server, "POST", found.token, FORM, body), refreshToken);
}

/**
 * `POST /oauth/key`: a Sensei key in the person's name, on the account's
 * default project. The key made before for the same sign-in is switched
 * off. Sensei takes five of these a minute for one sign-in, and counts the
 * ones it refuses too.
 */
export async function mintKey(server: OAuthServer, access: string, name: string): Promise<MintedKey> {
  const got = await send(server, "POST", `${base(server)}${KEY_PATH}`, { ...JSON_TYPE, authorization: `Bearer ${access}` }, JSON.stringify({ name: name.slice(0, NAME_MAX) }));
  if (got.status >= 300) {
    const code = codeOf(got.body);
    if (code === "role_cannot_connect") throw new SignInProblem("role_cannot_connect", got.status);
    if (got.status === 401) throw new SignInProblem("no_longer", got.status);
    throw new SignInProblem("not_expected", got.status);
  }
  const key = text(got.body.key);
  if (!key) throw new SignInProblem("not_expected", got.status);
  const person = (typeof got.body.person === "object" && got.body.person !== null ? got.body.person : {}) as { id?: unknown; name?: unknown };
  const project = got.body.project as { id?: unknown; name?: unknown } | null | undefined;
  return {
    key,
    id: text(got.body.id) || null,
    expires_at: text(got.body.expires_at) || null,
    person: { id: text(person.id) || null, name: text(person.name) || null },
    ...(project === null ? { project: null } : typeof project === "object" && text(project.id) ? { project: { id: text(project.id), name: text(project.name) || null } } : {}),
    replaces: text(got.body.replaces) || null,
  };
}

/** `POST /revoke` with the refresh token: the sign-in is over on Sensei, and its key is switched off at once. */
export async function revoke(server: OAuthServer, found: Found, client: OAuthClient, refreshToken: string): Promise<void> {
  const body = form({ token: refreshToken, token_type_hint: "refresh_token", ...asClient(client) });
  const got = await send(server, "POST", found.revoke, FORM, body);
  if (got.status < 300) return;
  const code = codeOf(got.body);
  throw new SignInProblem(code === "invalid_client" || code === "unauthorized_client" ? "not_known" : "not_expected", got.status);
}

/**
 * What Sensei says in the callback's address when no code came. A person
 * who pressed Cancel comes back with `access_denied`. A person whose role
 * cannot connect never comes back: Sensei keeps them on its own page.
 */
export function callbackProblem(error: string): SignInProblem {
  return new SignInProblem(error === "access_denied" ? "denied" : "not_expected", 0);
}
