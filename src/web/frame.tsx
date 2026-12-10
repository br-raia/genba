/**
 * The frame of every page: the tabs along the top, where Genba runs and who
 * is signed in, Sensei's state, Stop all lines, the banner when Sensei cannot
 * be reached, the palette, and the mark that says a demo is a demo.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { FloorResponse, SignInState, StopAllResult, TelemetryResponse, TelemetryState, TriesResponse, WorkResponse } from "../shared/api.js";
import { withQuery } from "./api.js";
import { Link, useAct, useApp, useMay, useRead } from "./ctx.js";
import { C, Glyph, Pips } from "./draw.js";
import { hostOf, moneyShort } from "./lib/format.js";
import { isTyping, listKey, opensPalette, paletteKeyName } from "./lib/keys.js";
import { commands, results, workAsk, workCommands, type Command } from "./lib/palette.js";
import { to, topTab, type TopTab } from "./lib/route.js";
import { NextStrip } from "./pages/path.js";
import { Dialog, ProblemLine } from "./ui.js";

export interface Toast {
  id: number;
  text: string;
  tone: "ok" | "bad";
}

const SENSEI_WORD: Record<SignInState, string> = {
  ok: "signed in",
  demo: "demo",
  no_key: "not signed in",
  refused: "key refused",
  unreachable: "not reached",
};

function Bar({ signedOut, unreached, onStop }: { signedOut: boolean; unreached: boolean; onStop(): void }) {
  const { session, route } = useApp();
  const on = topTab(route);
  const tab = (id: TopTab, name: string, where: string, extra?: ReactNode) => (
    <Link to={where} className={on === id && !signedOut ? "on" : undefined} aria-current={on === id && !signedOut ? "page" : undefined}>
      {name}
      {extra}
    </Link>
  );
  // A Sensei that stopped answering is said here too, whatever the sign-in was when Genba started.
  const state: SignInState = unreached ? "unreachable" : session.sign_in.state;
  const good = state === "ok" || state === "demo";
  const who = session.person?.name ?? (signedOut ? "nobody signed in" : "only you");
  const may = useMay();
  const viewer = session.server?.viewer ?? null;
  // On a server the bar says where Genba is and who looks at it, with what they may do as a small picture.
  const host = hostOf(session.where.address);
  return (
    <header className="bar">
      <Link className="brand" to="/" aria-label="Genba, home">
        <span className="logo" aria-hidden="true">
          現
        </span>
        Genba
      </Link>
      {!signedOut && (
        <nav className="tabs" aria-label="Pages">
          {tab("floor", "Home", to.floor())}
          {tab(
            "needs_you",
            "Needs you",
            to.needsYou(),
            session.needs_you > 0 ? (
              <i data-needs={session.needs_you}>
                {session.needs_you}
                <span className="sr"> waiting</span>
              </i>
            ) : null,
          )}
          {tab("work", "Work", to.work())}
          {tab("lines", "Lines", to.lines())}
          {tab("numbers", "Numbers", to.numbers())}
          {tab("settings", "Settings", to.settings())}
        </nav>
      )}
      <div className="right">
        {!may.server ? (
          <span className="chip" title={session.where.sentence}>
            <b className="dot" />
            This machine · {who}
          </span>
        ) : viewer ? (
          <Link className="chip you" to={to.settings()} title={`${session.where.sentence} Open the team and the server.`} data-you={viewer.level}>
            <b className="dot" />
            <span className="host">
              <span className="cut">{host}</span> ·
            </span>
            <span className="cut">{viewer.name ?? "You"}</span>
            <Pips level={viewer.level} label />
          </Link>
        ) : (
          <span className="chip" data-you="">
            <b className="dot off" />
            <span className="cut">{host}</span> · not signed in
          </span>
        )}
        {!(may.server && signedOut) && (
          <span className="chip" title={session.sign_in.sentence} data-sensei={state}>
            <b className={`dot${good ? "" : state === "unreachable" || state === "refused" ? " bad" : " off"}`} />
            Sensei · {good && session.credits_usd !== null ? `${moneyShort(session.credits_usd)} left` : SENSEI_WORD[state]}
          </span>
        )}
        {!signedOut && may.change && (
          <button type="button" className="stop" onClick={onStop}>
            <Glyph name="stop" s={13} c={C.bad} w={2.6} />
            Stop all lines
          </button>
        )}
      </div>
    </header>
  );
}

/** Asks once, pauses every line, then says which it paused and which it could not. */
function StopAll({ onClose }: { onClose(): void }) {
  const act = useAct();
  const [result, setResult] = useState<StopAllResult | null>(null);
  if (result) {
    return (
      <Dialog title="Stop all lines" name="stop-all-done" onClose={onClose} buttons={<button type="button" className="btn primary" data-first onClick={onClose}>Done</button>}>
        <p className="say">{result.sentence}</p>
        <ul className="results">
          {result.paused.map((line) => (
            <li key={line.line}>
              <Glyph name="pause" c={C.bad} w={2.2} />
              <span>
                <b>{line.name}</b> is paused.
              </span>
            </li>
          ))}
          {result.could_not.map((line) => (
            <li key={line.line}>
              <Glyph name="warn" c={C.bad} />
              <span>
                <b>{line.name}</b> could not be paused. {line.sentence}
              </span>
            </li>
          ))}
        </ul>
        {/* The sentence above already says how many issues that are being worked on finish. It is said once. */}
        <p className="mute">Resume each line on its page when you are ready.</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      title="Stop all lines?"
      name="stop-all"
      onClose={onClose}
      buttons={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Keep them running
          </button>
          <button
            type="button"
            className="btn danger"
            data-first
            disabled={act.busy}
            onClick={async () => {
              const done = await act.run<StopAllResult>("POST", "/api/stop-all");
              if (done) setResult(done);
            }}
          >
            <Glyph name="stop" s={13} c={C.bad} w={2.6} />
            Stop all lines
          </button>
        </>
      }
    >
      <p className="say">Every line is paused on Sensei, so nothing new starts.</p>
      <p className="mute">Issues that are being worked on finish. Resume each line on its page when you are ready.</p>
      <ProblemLine problem={act.problem} />
    </Dialog>
  );
}

/** Go anywhere, do the main things: type a few letters, press Enter. */
function Palette({ onClose, onStop }: { onClose(): void; onStop(): void }) {
  const { session, go, say } = useApp();
  const may = useMay();
  const lines = useRead<FloorResponse>(withQuery("/api/floor", { limit: 200 }), []);
  const usage = useRead<TelemetryResponse>("/api/telemetry?limit=1", []);
  const tries = useRead<TriesResponse>("/api/tries", []);
  const act = useAct();
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement | null>(null);
  // Work is thousands of rows, so the server searches it: by the number of an issue, or by words of its title.
  const asked = workAsk(typed);
  const work = useRead<WorkResponse>(asked === null ? null : withQuery("/api/work", { q: asked, limit: 4 }), []);
  const all = useMemo(
    () =>
      commands({
        lines: (lines.data?.items ?? []).map((line) => ({ id: line.id, name: line.name, repo: line.repo })),
        tries: tries.data?.tries ?? [],
        needsYou: session.needs_you,
        usageOn: usage.data?.state.on ?? session.telemetry.on,
        usageCanSwitch: usage.data?.state.can_switch ?? false,
        ...(may.server ? { mayChange: may.change, mayWrite: may.writes, server: true } : {}),
      }),
    [lines.data, tries.data, usage.data, session.needs_you, session.telemetry.on, may],
  );
  const found = useMemo(() => results(all, asked === null ? [] : workCommands(work.data?.items ?? []), typed), [all, work.data, asked, typed]);
  const here = Math.min(at, Math.max(0, found.length - 1));
  useEffect(() => input.current?.focus(), []);

  const pick = async (command: Command | undefined): Promise<void> => {
    if (!command) return;
    if (command.to) go(command.to);
    else if (command.act === "new_line") go(to.newLine());
    else if (command.act === "stop_all") return onStop();
    else if (command.act === "usage_on" || command.act === "usage_off") {
      const state = await act.run<TelemetryState>("PUT", "/api/telemetry", { on: command.act === "usage_on" });
      if (state) say(state.sentence);
      else say("Usage events could not be changed.", "bad");
    }
    onClose();
  };

  return (
    <div className="veil" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Go anywhere" data-dialog="palette">
        <input
          ref={input}
          value={typed}
          placeholder="A page, a line, a try, or the number of an issue"
          aria-label="Go to a page, a line, a try or an issue, or do something"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={found[here] ? `palette-${found[here].id}` : undefined}
          onChange={(event) => {
            setTyped(event.target.value);
            setAt(0);
          }}
          onKeyDown={(event) => {
            const act = listKey(event, { count: found.length, at: here });
            if (!act) return;
            event.preventDefault();
            if (act.do === "close") onClose();
            else if (act.do === "move") setAt(act.to);
            else void pick(found[here]);
          }}
        />
        {found.length > 0 ? (
          <ul id="palette-list" role="listbox" aria-label="What fits">
            {found.map((command, index) => (
              <li key={command.id} id={`palette-${command.id}`} role="option" aria-selected={index === here} onMouseEnter={() => setAt(index)} onClick={() => void pick(command)}>
                {command.label}
                <em>{command.kind}</em>
              </li>
            ))}
          </ul>
        ) : (
          <p className="none">Nothing fits that. Try the name of a page or a line, or the number of an issue.</p>
        )}
      </div>
    </div>
  );
}

/** The banner under the bar: Genba is gone, or Sensei cannot be reached. One sentence, nothing else. */
function Banner({ lost, stale }: { lost: boolean; stale: string | null }) {
  const sentence = lost ? "Genba is not answering. Is it still running?" : stale;
  if (!sentence) return null;
  return (
    <div className="banner" role="status" data-banner={lost ? "genba" : "sensei"}>
      <Glyph name="warn" />
      <span>{sentence}</span>
    </div>
  );
}

export function Frame({
  signedOut,
  lost,
  toasts,
  asked,
  children,
}: {
  signedOut: boolean;
  lost: boolean;
  toasts: Toast[];
  asked: { what: "stop_all" | "palette"; n: number } | null;
  children: ReactNode;
}) {
  const { session } = useApp();
  const [open, setOpen] = useState<"palette" | "stop" | null>(null);
  // The floor says when what it shows is old because Sensei stopped answering.
  const floor = useRead<FloorResponse>(signedOut ? null : "/api/floor?limit=1", ["floor"]);
  // On a server, a key of the project that Sensei does not take is said here too: nothing works until an admin sets another.
  const keyless = session.server?.viewer && (session.sign_in.state === "no_key" || session.sign_in.state === "refused") ? session.sign_in.sentence : null;
  const stale = floor.data?.stale ?? (session.sign_in.state === "unreachable" ? session.sign_in.sentence : keyless);

  useEffect(() => {
    if (!asked || signedOut) return;
    setOpen(asked.what === "stop_all" ? "stop" : "palette");
  }, [asked, signedOut]);

  useEffect(() => {
    if (signedOut) return;
    const key = (event: KeyboardEvent): void => {
      if (!opensPalette(event)) return;
      event.preventDefault();
      setOpen((before) => (before === "palette" ? null : "palette"));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [signedOut]);

  const keyName = useMemo(() => paletteKeyName(typeof navigator === "undefined" ? "" : navigator.platform), []);

  return (
    <div className="app">
      <Bar signedOut={signedOut} unreached={stale !== null} onStop={() => setOpen("stop")} />
      <Banner lost={lost} stale={stale} />
      {!signedOut && <NextStrip />}
      <main>{children}</main>
      <footer className="foot">
        {session.demo && (
          <span className="mock" data-demo>
            Demo: made-up data
          </span>
        )}
        {!signedOut && (
          <button type="button" className="keys" onClick={() => setOpen("palette")}>
            <kbd>{keyName}</kbd> Go anywhere
          </button>
        )}
      </footer>
      {open === "palette" && <Palette onClose={() => setOpen(null)} onStop={() => setOpen("stop")} />}
      {open === "stop" && <StopAll onClose={() => setOpen(null)} />}
      <div className="toasts" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast${toast.tone === "bad" ? " bad" : ""}`}>
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}

/** True when a key press should be left alone because a person is typing. Pages use it for their own keys. */
export function typingIn(event: KeyboardEvent): boolean {
  return isTyping(event.target as HTMLElement | null);
}
