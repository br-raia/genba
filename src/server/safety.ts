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

/** Sent with every answer: nothing may frame Genba, guess a type, or load from elsewhere. */
export const SAFE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
