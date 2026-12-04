/**
 * How the pages talk to the engine. Every write carries the token the
 * engine gave this page, which a page of another site cannot read.
 */
import type { ApiError, Session, StreamEvent } from "../shared/api.js";

/** What the engine said when it said no: a sentence to show as it is. */
export class ApiProblem extends Error {
  constructor(
    readonly code: string,
    sentence: string,
  ) {
    super(sentence);
  }
}

let token = "";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json", "x-genba-token": token },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiProblem("genba_unreachable", "Genba is not answering. Is it still running?");
  }
  const answer: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (answer as ApiError | null)?.error;
    throw new ApiProblem(error?.code ?? "genba_problem", error?.sentence ?? "Genba had a problem of its own. Try again.");
  }
  return answer as T;
}

export const read = <T>(path: string): Promise<T> => call<T>("GET", path);
export const write = <T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body: unknown = {}): Promise<T> => call<T>(method, path, body);

/** Reads the session, and keeps its token for the writes that follow. */
export async function readSession(): Promise<Session> {
  const session = await read<Session>("/api/session");
  token = session.token;
  return session;
}

/** Calls `onChange` with what changed, for as long as the page is open. Returns how to stop. */
export function listen(onChange: (topics: string[]) => void): () => void {
  const stream = new EventSource("/api/events");
  stream.addEventListener("change", (message) => {
    const event = JSON.parse((message as MessageEvent<string>).data) as StreamEvent;
    if (event.type === "change") onChange(event.topics);
  });
  return () => stream.close();
}
