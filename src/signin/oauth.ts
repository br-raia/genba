/**
 * Signing in with Sensei, and nothing else. Everything Genba knows of
 * Sensei's sign-in is in this file: the routes, what is sent to each, what
 * comes back, and the words for what can go wrong. When Sensei's side
 * moves, this is the file that moves with it.
 *
 * Sensei is an OAuth 2.1 authorisation server at the same address as its
 * API. Genba registers once as a confidential client, sends a person to
 * Sensei's own page with PKCE, changes the code for tokens, and changes the
 * access token for a Sensei key in that person's name.
 *
 * Nothing here logs, and no error it makes carries what Sensei sent back:
 * a code and a sentence of Genba's own, never a token, a secret or a key.
 */
import { createHash, randomBytes } from "node:crypto";
import type { FetchLike } from "@senselab-ai/sensei";

/** What Genba asks for: a key in the person's name, and to stay signed in. */
export const SCOPES = "key offline_access";
/** Where Sensei sends the person back to, under Genba's address. */
export const CALLBACK_PATH = "/auth/callback";
/** Sensei takes a name of at most this many characters, for a client and for a key. */
export const NAME_MAX = 60;

const CALL_TIMEOUT_MS = 20_000;

export interface OAuthServer {
  /** Sensei's base address, without a slash at the end. */
  url: string;
  /** For tests and the demo: a `fetch` that reaches a fake Sensei. */
  fetch?: FetchLike;
}

export interface OAuthClient {
  id: string;
  secret: string;
}

export interface Tokens {
  access: string;
  /** The refresh token to keep. Sensei may give a new one each time. */
  refresh: string;
}

export interface MintedKey {
  key: string;
  id: string | null;
  /** When the key ends. Null: Sensei did not say. */
  expires_at: string | null;
  person: { id: string | null; name: string | null };
}

/** The codes of what can go wrong, each with the sentence a person reads. */
export const SIGN_IN_SENTENCES = {
  unreachable: "Genba cannot reach Sensei. Check the connection, then sign in again.",
  sensei_problem: "Sensei had a problem. Try again in a moment.",
  busy: "Sensei is asked too often. Wait a minute, then sign in again.",
  denied: "Sensei did not let you in. Only an admin or a developer of the project can sign in to Genba.",
  role_cannot_connect: "Your role on Sensei cannot sign in to Genba. Ask an admin of the project for the developer role.",
  no_longer: "Your sign-in is over. Sign in again.",
  not_known: "Sensei does not know this Genba any more. Sign in again.",
  not_expected: "Sensei answered something Genba does not know. Update Genba, then sign in again.",
} as const;

export type SignInCode = keyof typeof SIGN_IN_SENTENCES;

export class SignInProblem extends Error {
  readonly code: SignInCode;
  /** The HTTP status, or 0 when Sensei was not reached. */
  readonly status: number;

  constructor(code: SignInCode, status: number) {
    super(SIGN_IN_SENTENCES[code]);
    this.name = "SignInProblem";
    this.code = code;
    this.status = status;
  }

  /** True when it may work on a later try: the network, a busy or broken Sensei. */
  get passing(): boolean {
    return this.code === "unreachable" || this.code === "sensei_problem" || this.code === "busy";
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

// ---------------------------------------------------------------- the calls

interface Got {
  status: number;
  body: Record<string, unknown>;
}

/** The code of a refusal, as OAuth writes it (`error`) or as Sensei's API does (`error.code`). */
function codeOf(body: Record<string, unknown>): string {
  const error = body.error;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null && typeof (error as { code?: unknown }).code === "string") return (error as { code: string }).code;
  return "";
}

async function send(server: OAuthServer, path: string, headers: Record<string, string>, body: string): Promise<Got> {
  const reach: FetchLike = server.fetch ?? ((url, init) => fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) }));
  let status: number;
  let text: string;
  try {
    const answer = await reach(`${server.url.replace(/\/+$/, "")}${path}`, { method: "POST", headers: { accept: "application/json", ...headers }, body });
    status = answer.status;
    text = await answer.text();
  } catch {
    // What was thrown may name the address or the body: none of it is passed on.
    throw new SignInProblem("unreachable", 0);
  }
  const parsed = parse(text);
  const read = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  if (status === 429) throw new SignInProblem("busy", status);
  if (status >= 500) throw new SignInProblem("sensei_problem", status);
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

/** How a confidential client says who it is: its id and secret, in the header. */
function basic(client: OAuthClient): Record<string, string> {
  const pair = `${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`;
  return { authorization: `Basic ${Buffer.from(pair, "utf8").toString("base64")}` };
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** `POST /register`: Genba registers itself, once. */
export async function register(server: OAuthServer, name: string, redirect: string): Promise<OAuthClient> {
  const body = {
    client_name: name.slice(0, NAME_MAX),
    redirect_uris: [redirect],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "client_secret_basic",
    scope: SCOPES,
  };
  const got = await send(server, "/register", JSON_TYPE, JSON.stringify(body));
  const id = text(got.body.client_id);
  const secret = text(got.body.client_secret);
  if (got.status >= 300 || !id || !secret) throw new SignInProblem("not_expected", got.status);
  return { id, secret };
}

/** `GET /authorize`: the address of Sensei's own page, where the person says yes. */
export function authorizeUrl(server: OAuthServer, client: Pick<OAuthClient, "id">, redirect: string, state: string, challenge: string): string {
  const url = new URL(`${server.url.replace(/\/+$/, "")}/authorize`);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client.id,
    redirect_uri: redirect,
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: server.url.replace(/\/+$/, ""),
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
  // A Sensei that does not rotate may leave the refresh token out: the one sent stays.
  const refresh = text(got.body.refresh_token) || (before ?? "");
  if (!access || !refresh) throw new SignInProblem("not_expected", got.status);
  return { access, refresh };
}

/** `POST /token` with the code Sensei sent the person back with, and the verifier only Genba has. */
export async function exchange(server: OAuthServer, client: OAuthClient, code: string, verifier: string, redirect: string): Promise<Tokens> {
  const body = form({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect, client_id: client.id });
  return tokensOf(await send(server, "/token", { ...FORM, ...basic(client) }, body));
}

/** `POST /token` with the refresh token: a new access token, an hour long. */
export async function refresh(server: OAuthServer, client: OAuthClient, refreshToken: string): Promise<Tokens> {
  const body = form({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: client.id });
  return tokensOf(await send(server, "/token", { ...FORM, ...basic(client) }, body), refreshToken);
}

/** `POST /oauth/key`: a Sensei key in the person's name. The key made before for the same sign-in is switched off. */
export async function mintKey(server: OAuthServer, access: string, name: string): Promise<MintedKey> {
  const got = await send(server, "/oauth/key", { ...JSON_TYPE, authorization: `Bearer ${access}` }, JSON.stringify({ name: name.slice(0, NAME_MAX) }));
  if (got.status >= 300) {
    const code = codeOf(got.body);
    if (code === "role_cannot_connect") throw new SignInProblem("role_cannot_connect", got.status);
    if (code === "insufficient_scope" || got.status === 403) throw new SignInProblem("denied", got.status);
    if (got.status === 401) throw new SignInProblem("no_longer", got.status);
    throw new SignInProblem("not_expected", got.status);
  }
  const key = text(got.body.key);
  if (!key) throw new SignInProblem("not_expected", got.status);
  const person = (typeof got.body.person === "object" && got.body.person !== null ? got.body.person : {}) as { id?: unknown; name?: unknown };
  return {
    key,
    id: text(got.body.id) || null,
    expires_at: text(got.body.expires_at) || null,
    person: { id: text(person.id) || null, name: text(person.name) || null },
  };
}

/** `POST /revoke` with the refresh token: the sign-in is over on Sensei, and its key is switched off. */
export async function revoke(server: OAuthServer, client: OAuthClient, refreshToken: string): Promise<void> {
  const body = form({ token: refreshToken, token_type_hint: "refresh_token", client_id: client.id });
  const got = await send(server, "/revoke", { ...FORM, ...basic(client) }, body);
  if (got.status >= 300) throw new SignInProblem(codeOf(got.body) === "invalid_client" ? "not_known" : "not_expected", got.status);
}

/** What Sensei says in the callback's address when the person, or Sensei, said no. */
export function callbackProblem(error: string): SignInProblem {
  return new SignInProblem(error === "access_denied" ? "denied" : "not_expected", 0);
}
