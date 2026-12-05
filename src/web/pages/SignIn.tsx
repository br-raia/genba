/**
 * The first page when Genba has no Sensei key: the two ways to sign in.
 * A key that is pasted is saved where the sensei command keeps it, and is
 * never shown again.
 */
import { useState } from "react";
import type { SignedIn } from "../../shared/api.js";
import { useAct, useApp } from "../ctx.js";
import { C, Glyph, Icon } from "../draw.js";
import { hostOf } from "../lib/format.js";
import { Help, ProblemLine } from "../ui.js";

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

/** One step of the sign-in, as a box with its word under it. */
function Step({ x, icon, name, says, lit = false }: { x: number; icon: "review" | "lock" | "check"; name: string; says: string; lit?: boolean }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <rect x="0.75" y="0.75" width="148.5" height="50.5" rx="12" fill="#fff" stroke={lit ? C.work : "var(--field)"} strokeWidth={lit ? 2 : 1.5} />
      <Icon name={icon} x={14} y={16} c={lit ? C.work : C.ink} />
      <text x="44" y="31" className="t13b">
        {name}
      </text>
      <text x="75" y="72" textAnchor="middle" className="t11">
        {says}
      </text>
    </g>
  );
}

/**
 * The first page on a server when nobody is signed in on this browser: one
 * way in, through Sensei. Genba has no password of its own to ask for.
 */
export function TeamSignInPage() {
  const { session } = useApp();
  const problem = session.server?.problem ?? null;
  const off = session.server?.sign_in_off ?? null;
  const host = hostOf(session.where.address);
  // After the sign-in the person lands on the page they asked for.
  const next = `${window.location.pathname}${window.location.search}`;
  return (
    <div className="signin team" data-page="team-sign-in">
      <h1>Sign in to Genba</h1>
      <p className="sub">{host} is for a team. Each person signs in with Sensei.</p>
      <div className="card signcard">
        <svg viewBox="0 0 530 80" width="530" height="80" role="img" aria-label="You sign in on Sensei, and Sensei lets Genba work in your name">
          <path d="M150 26h40M340 26h40" stroke="var(--idle)" strokeWidth="2" strokeDasharray="2 5" strokeLinecap="round" />
          <Step x={0} icon="review" name="You" says="go to Sensei" />
          <Step x={190} icon="lock" name="Sensei" says="asks if Genba may work for you" lit />
          <Step x={380} icon="check" name="Genba" says="opens, in your name" />
        </svg>
        {off ? (
          // Sign-in is off on this Sensei: nobody did anything wrong, so it is not said as a problem, and there is nothing to press but to look again.
          <p className="lacks" role="status" data-sign-in-off>
            <Glyph name="lock" c="var(--mute)" />
            <span>{off}</span>
          </p>
        ) : (
          problem && (
            <p className="problem" role="alert" data-sign-in-problem>
              <Glyph name="warn" />
              <span>{problem}</span>
            </p>
          )
        )}
        <div className="signdo">
          {off ? (
            <a className="btn big" href={next} data-do="look-again">
              Look again
            </a>
          ) : (
            <a className="btn primary big" href={`/auth/sign-in?next=${encodeURIComponent(next)}`} data-do="sign-in">
              Sign in with Sensei
            </a>
          )}
          <Help label="What signing in does">
            Sensei asks whether Genba may work for you, and gives it a key in your name. Genba has no password of its own. An admin or a developer of the project can sign in, and what you may do here follows your role there.
          </Help>
        </div>
        {session.demo && !off && <p className="mute">This is a demo, and its Sensei is made up. Pick who you are on the next page.</p>}
      </div>
    </div>
  );
}
