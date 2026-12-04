/**
 * The first page when Genba has no Sensei key: the two ways to sign in.
 * A key that is pasted is saved where the sensei command keeps it, and is
 * never shown again.
 */
import { useState } from "react";
import type { SignedIn } from "../../shared/api.js";
import { useAct, useApp } from "../ctx.js";
import { ProblemLine } from "../ui.js";

export function SignInPage() {
  const { session, say } = useApp();
  const look = useAct();
  const save = useAct();
  const [key, setKey] = useState("");
  const [looked, setLooked] = useState<string | null>(null);
  const refused = session.sign_in.state === "refused";
  return (
    <div className="signin" data-page="sign-in">
      <h1>Sign in to Sensei</h1>
      <p className="sub">{session.sign_in.sentence}</p>
      <div className="ways">
        <section className="card" aria-label="Sign in with the sensei command">
          <h3>With the sensei command</h3>
          <p className="mute">Run this where you started Genba. It opens Sensei in your browser.</p>
          <code className="cmd">sensei login</code>
          {looked && (
            <p className="mute" role="status">
              {looked}
            </p>
          )}
          <ProblemLine problem={look.problem} />
          <button
            type="button"
            className="btn"
            disabled={look.busy}
            data-do="look"
            onClick={async () => {
              setLooked(null);
              const done = await look.run<SignedIn>("POST", "/api/session/look");
              if (done) setLooked(done.sign_in.sentence);
            }}
          >
            I did. Look again
          </button>
        </section>
        <form
          className="card"
          aria-label="Sign in by pasting a key"
          onSubmit={async (event) => {
            event.preventDefault();
            const done = await save.run<SignedIn>("POST", "/api/session/key", { key: key.trim() });
            if (!done) return;
            setKey("");
            say(done.sentence);
          }}
        >
          <h3>With a key</h3>
          <label className="field">
            <span>A Sensei key</span>
            <input className="input" type="password" name="key" autoComplete="off" spellCheck={false} value={key} placeholder="amfs_..." onChange={(event) => setKey(event.target.value)} />
          </label>
          <p className="mute">{session.demo ? "In this demo the key is not saved." : "It is saved where the sensei command keeps it, and never shown again."}</p>
          <ProblemLine problem={save.problem} />
          <button type="submit" className="btn primary" disabled={save.busy || key.trim() === ""} data-do="save-key">
            Save the key
          </button>
        </form>
      </div>
      {refused && <p className="mute" style={{ marginTop: 14 }}>Sensei refused the key it was given. Sign in again with either way.</p>}
    </div>
  );
}
