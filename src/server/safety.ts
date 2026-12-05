/**
 * The rules that keep another site's page, or another machine, from using
 * Genba. Genba holds a Sensei key and can spend money with it, so every
 * request is checked before anything else looks at it.
 *
 * 1. It listens on 127.0.0.1 only.
 * 2. The `Host` header must name this machine. A page on another site that
 *    points its own name at 127.0.0.1 sends its own name there.
 * 3. A request the browser says comes from another site is refused.
 * 4. A write must also carry the token of this start, which only a page
 *    Genba served can read, and must be JSON.
 *
 * On a server, for a team, the same four hold in the form a server needs:
 * it listens where it is told, the `Host` must be its own public one, a
 * request must come from its own origin, and a write carries the token of
 * the person's own session. On top of that every request but the sign-in
 * needs a session (see `team/team.ts`).
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { Refusal } from "../refusal.js";

export const LOOPBACK = "127.0.0.1";

/** Why an address cannot be listened on, or null when it can. */
export function bindProblem(host: string): string | null {
  return host === LOOPBACK ? null : "Genba listens on 127.0.0.1 only in this version. It holds a Sensei key, so it is not put on a network.";
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

const header = (request: IncomingMessage, name: string): string => {
  const value = request.headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? "";
};

/** The host a `Host` header names, without the port. Null when it cannot be read. */
function hostOf(value: string): string | null {
  try {
    return new URL(`http://${value}`).hostname;
  } catch {
    return null;
  }
}

/** Refuses a request that does not name this machine. Every request passes here first. */
export function checkHost(request: IncomingMessage): void {
  const host = hostOf(header(request, "host"));
  if (host !== "localhost" && host !== LOOPBACK) {
    throw new Refusal("wrong_host", "Genba answers only as localhost or 127.0.0.1.", 403);
  }
}

/** True when the browser says the request comes from Genba's own page, or does not say. */
function fromHere(request: IncomingMessage): boolean {
  const site = header(request, "sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = header(request, "origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === header(request, "host");
  } catch {
    return false;
  }
}

/** A read of the API: refused when another site's page asks. */
export function checkRead(request: IncomingMessage): void {
  if (!fromHere(request)) throw new Refusal("other_site", "Genba answers only its own pages.", 403);
}

/** A write: from Genba's own page, with this start's token, as JSON. */
export function checkWrite(request: IncomingMessage, token: string): void {
  checkRead(request);
  // A page of another site cannot send JSON without the browser asking first, and Genba never says yes.
  if (!header(request, "content-type").toLowerCase().startsWith("application/json")) {
    throw new Refusal("not_json", "Send JSON.", 415);
  }
  if (!sameToken(header(request, "x-genba-token"), token)) {
    throw new Refusal("no_token", "This page is from an earlier start of Genba. Load it again.", 403);
  }
}

// ---------------------------------------------------------------- on a server

/** What of a server's own address the checks go by. */
export interface PublicAddress {
  /** As a browser names it in `Origin`: `https://genba.example.com`. */
  origin: string;
  /** As a browser sends it in `Host`: `genba.example.com`, with the port when it is not the usual one. */
  host: string;
  https: boolean;
}

/** Refuses a request that does not name the server's own public host. */
export function checkPublicHost(request: IncomingMessage, address: PublicAddress): void {
  if (header(request, "host").toLowerCase() !== address.host.toLowerCase()) {
    throw new Refusal("wrong_host", "This Genba answers only at its own address.", 403);
  }
}

/** True when the browser says the request comes from this server's own pages, or does not say. */
function fromOwnOrigin(request: IncomingMessage, address: PublicAddress, mustSay: boolean): boolean {
  const site = header(request, "sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = header(request, "origin");
  if (!origin) return !mustSay;
  return origin === address.origin;
}

/** A read of a server's API: refused when another site's page asks. */
export function checkServerRead(request: IncomingMessage, address: PublicAddress): void {
  if (!fromOwnOrigin(request, address, false)) throw new Refusal("other_site", "Genba answers only its own pages.", 403);
}

/**
 * A write to a server: as JSON, and from its own origin, which the browser
 * must name. The session's token is checked once the session is known.
 */
export function checkServerWrite(request: IncomingMessage, address: PublicAddress): void {
  if (!fromOwnOrigin(request, address, true)) throw new Refusal("other_site", "Genba answers only its own pages.", 403);
  if (!header(request, "content-type").toLowerCase().startsWith("application/json")) {
    throw new Refusal("not_json", "Send JSON.", 415);
  }
}

/** The token header of a write. */
export const tokenOf = (request: IncomingMessage): string => header(request, "x-genba-token");

/** The cookies a request came with, by name. A name sent twice counts once: the first. */
export function cookiesOf(request: IncomingMessage): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of header(request, "cookie").slice(0, 16_000).split(";")) {
    const at = part.indexOf("=");
    if (at < 1) continue;
    const name = part.slice(0, at).trim();
    if (!out.has(name)) out.set(name, part.slice(at + 1).trim());
  }
  return out;
}

/** The names of the two cookies. Over https they are bound to this host and cannot be set from another. */
export function cookieNames(address: PublicAddress): { session: string; flow: string } {
  return address.https ? { session: "__Host-genba", flow: "__Host-genba-flow" } : { session: "genba", flow: "genba-flow" };
}

/** A cookie no script can read, sent only to this Genba, and not with another site's requests. Zero seconds takes it away. */
export function cookie(name: string, value: string, seconds: number, address: PublicAddress): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(seconds))}${address.https ? "; Secure" : ""}`;
}

/**
 * The address a request came from, to count sign-ins by. Behind a proxy it
 * is the last one `X-Forwarded-For` names, which the proxy itself wrote;
 * without one the header is not believed at all.
 */
export function clientOf(request: IncomingMessage, behindProxy: boolean): string {
  const direct = request.socket.remoteAddress ?? "";
  if (!behindProxy) return direct;
  const last = header(request, "x-forwarded-for").split(",").at(-1)?.trim() ?? "";
  return last && last.length <= 64 ? last : direct;
}

/** True when a proxy that is believed says the request came to it without TLS. */
export function cameInClear(request: IncomingMessage, behindProxy: boolean): boolean {
  return behindProxy && header(request, "x-forwarded-proto").split(",")[0].trim().toLowerCase() === "http";
}

/** Sent with every answer of a server reached over https: the browser comes back over https only. */
export const HSTS = "max-age=31536000; includeSubDomains";

/** Sent with every answer: nothing may frame Genba, guess a type, or load from elsewhere. */
export const SAFE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
