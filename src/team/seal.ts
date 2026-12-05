/**
 * What `GENBA_SECRET` is used for, and nothing else: encrypting what Genba
 * keeps of a person, signing the session cookie, and making the token a
 * page sends with a write. One key for each use, all made from the secret,
 * so none of them can stand in for another.
 *
 * Encryption is AES-256-GCM. What is sealed says what it is for (`about`):
 * a key sealed for one person does not open as another's.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export const SECRET_LEAST = 32;

/** Why a secret cannot be used, in one sentence. Null: it can. */
export function secretProblem(secret: string | undefined): string | null {
  const given = (secret ?? "").trim();
  const make = "Make one with: openssl rand -base64 32";
  if (!given) return `A server needs GENBA_SECRET to sign sessions and encrypt what it keeps. ${make}`;
  if (given.length < SECRET_LEAST) return `GENBA_SECRET is too short. It needs ${SECRET_LEAST} characters or more. ${make}`;
  if (new Set(given).size < 8) return `GENBA_SECRET is one sign over and over. ${make}`;
  return null;
}

/** The word sealed in the data folder to learn whether the secret is still the one it was sealed with. */
const CHECK_WORD = "genba";
const VERSION = "v1";

const derive = (secret: string, use: string): Buffer => Buffer.from(hkdfSync("sha256", secret, "genba", use, 32));

export class Sealer {
  readonly #seal: Buffer;
  readonly #cookie: Buffer;
  readonly #token: Buffer;

  constructor(secret: string) {
    const problem = secretProblem(secret);
    if (problem) throw new Error(problem);
    this.#seal = derive(secret.trim(), "seal");
    this.#cookie = derive(secret.trim(), "cookie");
    this.#token = derive(secret.trim(), "token");
  }

  /** Encrypts `text`. `about` says what it is, and must be given again to open it. */
  seal(text: string, about: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#seal, iv);
    cipher.setAAD(Buffer.from(about, "utf8"));
    const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return [VERSION, iv.toString("base64url"), sealed.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
  }

  /** What was sealed, or null: another secret, another `about`, or something that was changed. */
  open(sealed: unknown, about: string): string | null {
    if (typeof sealed !== "string" || sealed.length > 20_000) return null;
    const [version, iv, body, tag] = sealed.split(".");
    if (version !== VERSION || !iv || body === undefined || !tag) return null;
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.#seal, Buffer.from(iv, "base64url"));
      decipher.setAAD(Buffer.from(about, "utf8"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }

  /** The word kept in the data folder, sealed with this secret. */
  check(): string {
    return this.seal(CHECK_WORD, "check");
  }

  /** True when `kept` was sealed with this secret. */
  checks(kept: unknown): boolean {
    return this.open(kept, "check") === CHECK_WORD;
  }

  #mac(key: Buffer, value: string): string {
    return createHmac("sha256", key).update(value).digest("base64url");
  }

  /** A value with its signature, for a cookie. */
  sign(value: string): string {
    return `${value}.${this.#mac(this.#cookie, value)}`;
  }

  /** The value of a signed cookie, or null when the signature is not this secret's. */
  unsign(signed: string): string | null {
    const dot = signed.lastIndexOf(".");
    if (dot < 1) return null;
    const value = signed.slice(0, dot);
    return same(signed.slice(dot + 1), this.#mac(this.#cookie, value)) ? value : null;
  }

  /** The token a page of this session sends with every write. */
  token(session: string): string {
    return this.#mac(this.#token, session);
  }

  tokenFits(session: string, given: string): boolean {
    return same(given, this.token(session));
  }
}

/** Compares in the same time whatever the two are. */
export function same(one: string, other: string): boolean {
  const left = createHash("sha256").update(one).digest();
  const right = createHash("sha256").update(other).digest();
  return timingSafeEqual(left, right);
}

/** What is kept of a session id: enough to find it, not enough to make its cookie. */
export const hashOf = (session: string): string => createHash("sha256").update(session).digest("base64url");

export const newSessionId = (): string => randomBytes(32).toString("base64url");
