/**
 * A placeholder page. It shows that the pages reach the engine: who is
 * signed in, the lines and what each is doing, kept up to date by the
 * engine's stream. The real pages replace it.
 */
import { useEffect, useState } from "react";
import type { FloorResponse, Session } from "../shared/api.js";
import { ApiProblem, listen, read, readSession, write } from "./api.js";

const STATE_WORDS: Record<string, string> = {
  flowing: "Flowing",
  needs_person: "Needs a person",
  stopped: "Stopped",
  quiet: "Quiet",
  off: "Off",
  not_pushed: "Not on Sensei",
};

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [floor, setFloor] = useState<FloorResponse | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const show = (thrown: unknown): void => setProblem(thrown instanceof ApiProblem ? thrown.message : "Genba had a problem of its own. Try again.");
    const load = (): Promise<void> => {
      read<FloorResponse>("/api/floor").then(setFloor).catch(show);
      return readSession().then(setSession).catch(show);
    };
    // The token comes with the session, so the first write waits for it.
    void load().then(() => write("POST", "/api/telemetry/seen", { page: "floor" }).catch(() => undefined));
    return listen((topics) => {
      if (topics.includes("floor") || topics.includes("session")) void load();
    });
  }, []);

  return (
    <main style={{ font: "15px/1.5 system-ui, sans-serif", maxWidth: 760, margin: "40px auto", padding: "0 20px", color: "#1d1d2b" }}>
      <h1 style={{ fontSize: 22 }}>Genba</h1>
      {session?.demo && <p style={{ background: "#fdf3d7", padding: "8px 12px", borderRadius: 6 }}>This is a demo. Everything shown is made up.</p>}
      <p>This page is a placeholder. The engine is running, and the real pages are not built yet.</p>
      {problem && <p style={{ color: "#e5484d" }}>{problem}</p>}
      {session && (
        <p>
          {session.sign_in.sentence} {session.where.sentence}
        </p>
      )}
      {floor && floor.items.length === 0 && <p>There are no lines yet.</p>}
      <ul style={{ listStyle: "none", padding: 0 }}>
        {floor?.items.map((line) => (
          <li key={line.id} style={{ borderTop: "1px solid #e6e6ef", padding: "10px 0" }}>
            <strong>{line.name}</strong> · {STATE_WORDS[line.state]} · {line.out_today} out today
            <br />
            {line.sentence}
          </li>
        ))}
      </ul>
      {floor?.stale && <p>{floor.stale}</p>}
    </main>
  );
}
