/**
 * Settings: this Genba (where it runs, its folder, the sign-in with no
 * secret), the repositories it is connected to, the limits of every line,
 * each line's file with its state, and the usage events with their switch.
 */
import { useMemo, useState, type ReactNode } from "react";
import type { Done, LimitView, SettingsResponse, SignedIn, TelemetryResponse, TelemetryState } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useAct, useApp, useLacks, useMay, useRead } from "../ctx.js";
import { C, Crate } from "../draw.js";
import { count, eventData, eventWords, moment, money } from "../lib/format.js";
import { to, type Route } from "../lib/route.js";
import { filesSay, limitsSay, thisGenbaSay } from "../lib/settings.js";
import { Help, Lacks, Loading, PageProblem, Pager, ProblemLine, Seg, Switch, Unable } from "../ui.js";
import { Head, SetSay } from "./parts.js";
import { SignOut, TeamAndServer } from "./Team.js";

type SettingsRoute = Extract<Route, { page: "settings" }>;

const WINDOW = 30;

/** A long list of lines, a part at a time, with a search. */
function useWindow<T>(all: readonly T[], words: (one: T) => string): { shown: T[]; tools: ReactNode; more: ReactNode } {
  const [typed, setTyped] = useState("");
  const [most, setMost] = useState(WINDOW);
  const fit = useMemo(() => {
    const q = typed.trim().toLowerCase();
    return q ? all.filter((one) => words(one).toLowerCase().includes(q)) : [...all];
    // `words` is the same question on every draw.
  }, [all, typed]);
  return {
    shown: fit.slice(0, most),
    tools:
      all.length > 8 ? <input className="find" type="search" value={typed} placeholder="Find a line" aria-label="Find a line" onChange={(event) => (setTyped(event.target.value), setMost(WINDOW))} /> : null,
    more:
      fit.length > most ? (
        <div className="pager">
          <span className="mute">
            {most} of {fit.length} lines
          </span>
          <button type="button" className="btn small" onClick={() => setMost(most + WINDOW)}>
            Show more
          </button>
        </div>
      ) : fit.length === 0 && all.length > 0 ? (
        // With no line at all nothing was searched for: the page says there is no line, and this stays away.
        <p className="nothing" style={{ padding: 18 }} data-empty="filtered">
          No line fits that.
        </p>
      ) : null,
  };
}

// ------------------------------------------------------------------ this Genba

function ThisGenba({ settings }: { settings: SettingsResponse }) {
  const { session, say } = useApp();
  const noWho = useLacks("whoami");
  const look = useAct();
  const save = useAct();
  const [key, setKey] = useState("");
  const signIn = settings.sign_in;
  const tone = signIn.state === "ok" || signIn.state === "demo" ? "done" : signIn.state === "unreachable" ? "ask" : "bad";
  const word = { ok: "signed in", demo: "a demo", no_key: "no key", refused: "key refused", unreachable: "cannot be reached" }[signIn.state];
  const from = signIn.key_from === "environment" ? "The key comes from SENSEI_API_KEY." : signIn.key_from === "sensei_command" ? "The key is the one the sensei command saved." : null;
  return (
    <div className="sets">
      <SetSay part="genba" say={thisGenbaSay(signIn.state)} />
      <div className="card">
        <h3>This Genba</h3>
        <dl className="facts">
          <dt>Where it runs</dt>
          <dd>{settings.where.sentence}</dd>
          <dt>Its address</dt>
          <dd className="mono">{settings.where.address}</dd>
          <dt>Its folder</dt>
          <dd className="mono">{session.dir}</dd>
          <dt>Its own notes</dt>
          <dd>
            <span className="mono">{settings.data.folder}</span>
            {settings.data.newer ? (
              <span className="newer" data-newer>
                {settings.data.sentence}
              </span>
            ) : (
              <Help label="What Genba keeps there">{settings.data.sentence}</Help>
            )}
          </dd>
          <dt>Version</dt>
          <dd>{session.version}</dd>
        </dl>
      </div>
      <div className="card" data-sign-in={signIn.state}>
        <h3>
          Sign-in to Sensei <span className={`pill ${tone}`}>{word}</span>
        </h3>
        <p className="say">{signIn.sentence}</p>
        <dl className="facts">
          {session.person?.name && (
            <>
              <dt>Signed in as</dt>
              <dd>{session.person.name}</dd>
            </>
          )}
          {session.project?.name && (
            <>
              <dt>Project</dt>
              <dd>{session.project.name}</dd>
            </>
          )}
          {signIn.sensei_url && (
            <>
              <dt>Sensei</dt>
              <dd className="mono">{signIn.sensei_url}</dd>
            </>
          )}
          {from && (
            <>
              <dt>The key</dt>
              <dd>{from} It is never shown here.</dd>
            </>
          )}
        </dl>
        <Lacks sentence={noWho} />
        {signIn.state !== "demo" && (
          <form
            className="keyform"
            onSubmit={async (event) => {
              event.preventDefault();
              const done = await save.run<SignedIn>("POST", "/api/session/key", { key: key.trim() });
              if (!done) return;
              setKey("");
              say(done.sentence);
            }}
          >
            <label className="field">
              <span>Use another key</span>
              <input className="input" type="password" autoComplete="off" value={key} placeholder="amfs_..." onChange={(event) => setKey(event.target.value)} />
            </label>
            <div className="row-btns" style={{ justifyContent: "flex-start" }}>
              <button type="submit" className="btn" disabled={save.busy || key.trim() === ""}>
                Save the key
              </button>
              <button
                type="button"
                className="btn"
                disabled={look.busy}
                onClick={async () => {
                  const done = await look.run<SignedIn>("POST", "/api/session/look");
                  if (done) say(done.sentence);
                }}
              >
                Look for the sign-in again
              </button>
            </div>
            <ProblemLine problem={save.problem ?? look.problem} />
          </form>
        )}
      </div>
      <div className="card">
        <h3>For a team</h3>
        <p className="mute">{settings.team.sentence}</p>
        <p className="mute">{settings.server.sentence}</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ limits

function Limit({ limit, moneyOf = true }: { limit: LimitView & { spent_usd?: number | null; reached?: boolean }; moneyOf?: boolean }) {
  const spent = limit.spent_usd ?? null;
  const share = limit.value && spent !== null ? Math.min(1, spent / limit.value) : null;
  return (
    <span title={limit.sentence}>
      <span className="v">{limit.value === null ? "none" : moneyOf ? money(limit.value) : limit.value}</span>
      {spent !== null && <small>{money(spent)} spent</small>}
      {share !== null && (
        <span className={`meter${limit.reached ? " full" : ""}`} role="img" aria-label={`${Math.round(share * 100)}% of the limit is spent`}>
          <i style={{ width: `${Math.round(share * 100)}%` }} />
        </span>
      )}
      {limit.value !== null && limit.kept_by === "genba" && <small>kept by Genba</small>}
    </span>
  );
}

/** The two rules Genba goes by, each with its number. The second one's number can be changed. */
function Rules({ settings }: { settings: SettingsResponse }) {
  const { say } = useApp();
  const may = useMay();
  const act = useAct();
  const { stop, offer } = settings.rules;
  const change = async (after: number): Promise<void> => {
    const done = await act.run<Done>("PATCH", "/api/settings/rules", { offer_after: after });
    if (done) say(done.sentence);
  };
  return (
    <div className="card rules" data-rules>
      <div className="rule" data-rule="stop">
        <svg className="glyph" width="54" height="16" viewBox="0 0 54 16" aria-hidden="true">
          {Array.from({ length: stop.after }, (_, at) => (
            <Crate key={at} x={at * 19} y={1} c={C.bad} />
          ))}
        </svg>
        <span>
          <b>A line stops itself</b> after {stop.after} issues in a row fail the same way.
        </span>
        <Help label="When a line stops itself">{stop.sentence}</Help>
      </div>
      <div className="rule" data-rule="offer">
        <svg className="glyph" width="54" height="16" viewBox="0 0 54 16" aria-hidden="true">
          <path d="M1 15h12v-4h12V7h12V3h12" fill="none" stroke={C.work} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span>
          <b>A line is offered to do more by itself</b> after
        </span>
        {may.change ? (
          <span className="step">
            <button type="button" aria-label="Five fewer issues in a row" disabled={act.busy || offer.after <= offer.least} onClick={() => void change(Math.max(offer.least, offer.after - 5))}>
              −
            </button>
            <b aria-label={`${offer.after} issues in a row`}>{offer.after}</b>
            <button type="button" aria-label="Five more issues in a row" disabled={act.busy || offer.after >= offer.most} onClick={() => void change(Math.min(offer.most, offer.after + 5))}>
              +
            </button>
          </span>
        ) : (
          <b aria-label={`${offer.after} issues in a row`}>{offer.after}</b>
        )}
        <span>issues in a row finished without a correction.</span>
        <Help label="How a line gets to do more">
          Genba only offers. A person says yes or no, and can lower a line at any time. Genba keeps both rules, so they hold only while it runs.
        </Help>
      </div>
      <ProblemLine problem={act.problem} />
    </div>
  );
}

function Limits({ settings }: { settings: SettingsResponse }) {
  const lacks = useLacks("step_policy");
  const list = useWindow(settings.limits, (one) => one.name);
  const may = useMay();
  return (
    <>
      <SetSay part="limits" say={limitsSay(settings.limits.length, may.change)} />
      <Rules settings={settings} />
      <div className="list" data-list="limits">
        <div className="list-tools">
          <b>The limits of each line</b>
          <Help label="Who keeps a limit">
            Sensei keeps most limits, so they hold while Genba is closed. A limit kept by Genba holds only while Genba runs. Open a line to change its limits.
          </Help>
          <span className="grow" />
          {list.tools}
        </div>
        <div className="limits-row hd">
          <span>Line</span>
          <span>At once</span>
          <span>An issue</span>
          <span>A day</span>
          <span>A month</span>
        </div>
        {list.shown.map((one) => (
          <div className="limits-row" key={one.line} data-line={one.line}>
            <Link className="lnk" to={to.line(one.line)}>
              {one.name}
            </Link>
            <Limit limit={one.limits.at_once} moneyOf={false} />
            <Limit limit={one.limits.an_item} />
            <Limit limit={one.limits.a_day} />
            <Limit limit={one.limits.a_month} />
          </div>
        ))}
        {settings.limits.length === 0 && <NoLine what="A line's limits are listed here once there is one." />}
        {list.more}
      </div>
      <Lacks sentence={lacks} />
    </>
  );
}

// ------------------------------------------------------------------ lines

const SYNC_TONE: Record<string, { tone: string; word: string }> = {
  in_sync: { tone: "done", word: "on Sensei as written" },
  not_pushed: { tone: "idle", word: "not on Sensei yet" },
  file_changed: { tone: "ask", word: "changed here" },
  sensei_changed: { tone: "ask", word: "changed on Sensei" },
  both_changed: { tone: "ask", word: "changed in both" },
  missing_on_sensei: { tone: "bad", word: "missing on Sensei" },
  not_known: { tone: "idle", word: "not known" },
};

function Lines({ settings }: { settings: SettingsResponse }) {
  const list = useWindow(settings.line_files, (one) => `${one.name ?? ""} ${one.file}`);
  const kept = settings.lines_kept_in;
  const files = settings.line_files;
  const bad = files.filter((one) => one.problems.length > 0).length;
  const notSent = files.filter((one) => one.problems.length === 0 && one.sync.state === "not_pushed").length;
  const changed = files.filter((one) => one.problems.length === 0 && one.sync.state !== "in_sync" && one.sync.state !== "not_pushed" && one.sync.state !== "not_known").length;
  return (
    <>
    <SetSay part="lines" say={filesSay(files.length, bad, changed, notSent)} />
    <div className="list" data-list="lines">
      <div className="list-tools">
        <b>Each line and its file</b>
        <Help label="Where lines are kept">
          {kept ? `${kept.sentence} Genba reads them every minute, and a line that is on follows its file by itself.` : "A line is a file in the folder lines, beside where Genba runs. Open a line's file to read or change it."}
        </Help>
        {kept && (
          <span className="mute" data-kept-in>
            kept in {kept.where}
          </span>
        )}
        <span className="grow" />
        {list.tools}
      </div>
      {kept?.problem && (
        <p className="problem" role="alert" style={{ margin: "0 16px 10px" }}>
          <span>{kept.problem} The lines that run keep running.</span>
        </p>
      )}
      <ul className="rows">
        {list.shown.map((one) => {
          const look = one.problems.length > 0 ? { tone: "bad", word: count(one.problems.length, "problem") } : (SYNC_TONE[one.sync.state] ?? SYNC_TONE.not_known);
          return (
            <li key={one.id} style={{ gridTemplateColumns: "minmax(0, 1fr) 270px minmax(0, 1.1fr) auto" }} data-line={one.id}>
              <Link className="ref ttl" to={to.line(one.id)}>
                {one.name ?? one.id}
              </Link>
              <span className="mono" style={{ overflowWrap: "anywhere" }}>
                {one.file}
              </span>
              <span className="state-said">
                <span className={`pill ${look.tone}`}>{look.word}</span>
                {(one.problems.length > 0 || one.sync.state !== "in_sync") && <span className="mute">{one.problems[0]?.sentence ?? one.sync.sentence}</span>}
              </span>
              <Link className="btn small" to={to.line(one.id, "rules")}>
                Open its file
              </Link>
            </li>
          );
        })}
      </ul>
      {settings.line_files.length === 0 && <NoLine what="A line's file is listed here once there is one." />}
      {list.more}
    </div>
    </>
  );
}
/** A list of lines with no line in it: why, and where a line is made. */
function NoLine({ what }: { what: string }) {
  const may = useMay();
  return (
    <p className="nothing" style={{ padding: 18 }} data-empty="no-line">
      There is no line yet. {what}{" "}
      {may.writes && (
        <Link className="lnk" to={to.newLine()}>
          Set up a line
        </Link>
      )}
    </p>
  );
}

// ------------------------------------------------------------------ usage events

const PAGE = 25;
const SENT_WORD: Record<string, string> = { sent: "sent", waiting: "waits to be sent", dropped: "not sent", kept_here: "kept here" };

function Usage() {
  const { say, now } = useApp();
  const may = useMay();
  const lacks = useLacks("usage_events");
  const [cursors, setCursors] = useState<string[]>([]);
  const events = useRead<TelemetryResponse>(withQuery("/api/telemetry", { limit: PAGE, cursor: cursors[cursors.length - 1] }), ["telemetry"]);
  const act = useAct();
  const state = events.data?.state;
  if (!events.data || !state) return events.problem ? <PageProblem problem={events.problem} retry={events.reload} /> : <Loading what="Reading the usage events" />;
  const offBy = state.off_by === "GENBA_TELEMETRY" ? "GENBA_TELEMETRY turned them off when Genba started." : state.off_by === "DO_NOT_TRACK" ? "DO_NOT_TRACK turned them off when Genba started." : null;
  return (
    <div className="sets">
      <div className="card" data-usage={state.on ? "on" : "off"}>
        <div className="usage-top">
          <div>
            <h3>
              Usage events <span className={`pill ${state.on ? "done" : "idle"}`}>{state.on ? "on" : "off"}</span>
            </h3>
            <p className="say">{state.sentence}</p>
          </div>
          <Switch
            on={state.on}
            label="Record usage events"
            disabled={!state.can_switch || act.busy || !may.change}
            change={async (on) => {
              const done = await act.run<TelemetryState>("PUT", "/api/telemetry", { on });
              if (done) say(done.sentence);
            }}
          />
        </div>
        {offBy && <p className="mute">{offBy} The switch cannot turn them on while it is set.</p>}
        <ul className="collect">
          <li>An event says what was done: a line was turned on, a question was answered, a page was opened.</li>
          <li>It never holds the text of an issue, code, what you typed, a name, an email address or the Sensei key.</li>
          <li>It holds the id of the line and of the step. If a line's name should stay private, turn them off.</li>
        </ul>
        <p style={{ marginTop: 10 }}>
          <a className="lnk" href="/docs/telemetry.md" target="_blank" rel="noreferrer">
            Read exactly what is in them (docs/telemetry.md)
          </a>
        </p>
        <Lacks sentence={lacks} />
        {may.server && may.change && <p className="mute">On a server the events are sent with the project's key, and an admin turns them on or off for everyone.</p>}
        <Unable needs="change" />
        <ProblemLine problem={act.problem} />
      </div>
      <div className="list" data-list="events">
        <div className="list-tools">
          <b>What was recorded</b>
          <span className="mute">
            {state.recorded} recorded, {state.sent} sent{state.waiting > 0 ? `, ${state.waiting} wait` : ""}
            {state.dropped > 0 ? `, ${state.dropped} not sent` : ""}
          </span>
          <span className="grow" />
          {state.last_sent_at && <span className="mute">last sent {moment(state.last_sent_at, now)}</span>}
        </div>
        {events.data.items.length === 0 && (
          <p className="nothing" style={{ padding: 18 }}>
            {state.on ? "Nothing was recorded yet." : "Nothing is recorded while they are off."}
          </p>
        )}
        <ul className="rows">
          {events.data.items.map((event) => (
            <li key={event.id} style={{ gridTemplateColumns: "96px 150px minmax(0, 1fr) 124px" }} data-event={event.kind}>
              <span className="mute">{moment(event.at, now)}</span>
              <b className="ttl">{eventWords(event.kind)}</b>
              <span className="ttl mute" title={[event.line ? `line ${event.line}` : "", eventData(event.data)].filter(Boolean).join(", ")}>
                {[event.line ? `line ${event.line}` : "", event.station ? `step ${event.station}` : "", eventData(event.data)].filter(Boolean).join(", ")}
              </span>
              <span className={`sent ${event.sent}`}>{SENT_WORD[event.sent] ?? event.sent}</span>
            </li>
          ))}
        </ul>
        <Pager
          from={cursors.length * PAGE}
          shown={events.data.items.length}
          total={events.data.total}
          unit="events"
          back={cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : null}
          next={events.data.next ? () => setCursors([...cursors, events.data?.next as string]) : null}
        />
      </div>
    </div>
  );
}

/** The top of every page of Settings: its name and its parts. The repositories are one of the parts. */
export function SettingsHead({ on }: { on: SettingsRoute["tab"] | "repositories" }) {
  // On a server the first tab is the team and the server, and the page's one action is to sign out.
  const { server } = useMay();
  return (
    <Head title="Settings">
      <Seg
        label="Which settings to show"
        on={on}
        tabs={[
          { id: "genba", name: server ? "Team and server" : "This Genba", to: to.settings("genba") },
          { id: "repositories", name: "Repositories", to: to.sources() },
          { id: "limits", name: "Limits", to: to.settings("limits") },
          { id: "lines", name: "Files of the lines", to: to.settings("lines") },
          { id: "usage", name: "Usage events", to: to.settings("usage") },
        ]}
      />
      {server && (
        <div className="end">
          <SignOut />
        </div>
      )}
    </Head>
  );
}

export function SettingsPage({ route }: { route: SettingsRoute }) {
  const settings = useRead<SettingsResponse>("/api/settings", ["settings", "session"]);
  const { server } = useMay();
  return (
    <>
      <SettingsHead on={route.tab} />
      {server && route.tab === "genba" ? (
        <TeamAndServer />
      ) : route.tab === "usage" ? (
        <Usage />
      ) : !settings.data ? (
        settings.problem ? (
          <PageProblem problem={settings.problem} retry={settings.reload} />
        ) : (
          <Loading what="Reading the settings" />
        )
      ) : route.tab === "genba" ? (
        <ThisGenba settings={settings.data} />
      ) : route.tab === "limits" ? (
        <Limits settings={settings.data} />
      ) : (
        <Lines settings={settings.data} />
      )}
    </>
  );
}
