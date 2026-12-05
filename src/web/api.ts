/**
 * How the pages talk to the engine. Every write carries the token the
 * engine gave this page, which a page of another site cannot read.
 */
import type { ApiError, Session, StreamEvent } from "../shared/api.js";
import type { Problem } from "../shared/lines.js";

/** What the engine said when it said no: a sentence to show as it is. */
export class ApiProblem extends Error {
  constructor(
    readonly code: string,
    sentence: string,
    /** For a line's text that could not be saved: what is wrong, and on which line. */
    readonly problems: Problem[] = [],
    /** What Sensei said itself, with GitHub's words in it. Other people's text. */
    readonly said: string | null = null,
  ) {
    super(sentence);
  }
}

/** The code of the one problem the engine cannot be told about: it is the engine that is gone. */
export const UNREACHABLE = "genba_unreachable";

let token = "";

/** The codes that mean the sign-in on a server ended, or the page is from an earlier one. */
const SIGNED_OUT = ["signed_out", "sign_in_again", "no_token"];
/** The name of the event the page hears when Genba says so, so it reads who is signed in again. */
export const SESSION_ENDED = "genba:session-ended";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json", "x-genba-token": token },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiProblem(UNREACHABLE, "Genba is not answering. Is it still running?");
  }
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (answer as ApiError | null)?.error;
    if (error && SIGNED_OUT.includes(error.code) && path !== "/api/session") window.dispatchEvent(new Event(SESSION_ENDED));
    throw new ApiProblem(error?.code ?? "genba_problem", error?.sentence ?? "Genba had a problem of its own. Try again.", error?.problems ?? [], error?.said ?? null);
  }
  return answer as T;
}

export const read = <T>(path: string): Promise<T> => call<T>("GET", path);
export const write = <T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body: unknown = {}): Promise<T> => call<T>(method, path, body);

/** Reads the session, and keeps its token for the writes that follow. */
export async function readSession(signIn?: string | null, note?: string | null): Promise<Session> {
  // After a sign-in that was refused, the address holds a code, and Genba answers with the sentence for it.
  // With some codes comes a note Genba sealed for this person: it goes back as it came, and is never shown.
  const session = await read<Session>(signIn ? `/api/session?sign_in=${encodeURIComponent(signIn)}${note ? `&note=${encodeURIComponent(note)}` : ""}` : "/api/session");
  token = session.token;
  return session;
}

export interface Listener {
  /** The stream is open: at the start, and again each time it comes back. */
  hello(): void;
  change(topics: string[]): void;
  /** The stream broke. The browser tries again by itself. */
  broke(): void;
}

/** Listens to the one stream of changes for as long as the page is open. Returns how to stop. */
export function listen(listener: Listener): () => void {
  const stream = new EventSource("/api/events");
  stream.addEventListener("hello", () => listener.hello());
  stream.addEventListener("change", (message) => {
    const event = JSON.parse((message as MessageEvent<string>).data) as StreamEvent;
    if (event.type === "change") listener.change(event.topics);
  });
  stream.addEventListener("error", () => listener.broke());
  return () => stream.close();
}

/** A path with its query. Empty and null values are left out. */
export function withQuery(path: string, query: Record<string, string | number | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== "") params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}
