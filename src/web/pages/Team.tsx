/**
 * Team and server: on a server, the first page of Settings. At the top the
 * server as a picture: its people, Genba, the Sensei it works for, and where
 * the lines are kept. Under it who is asked: each line that names someone,
 * drawn to that person, and every person once with what they may do.
 */
import { useMemo, useState } from "react";
import type { Done } from "../../shared/api.js";
import { LEVEL_WORDS, type AsksView, type TeamPersonView, type TeamResponse } from "../../shared/team.js";
import { Link, useAct, useApp, useMay, useRead } from "../ctx.js";
import { C, Glyph, Pips } from "../draw.js";
import { count, hostOf, moment } from "../lib/format.js";
import { to } from "../lib/route.js";
import { teamSay } from "../lib/settings.js";
import { Dialog, Help, Loading, PageProblem, ProblemLine } from "../ui.js";
import { SetSay } from "./parts.js";

/** How tall a person's row and a line's card are, so the links between them can be drawn without measuring. */
const ROW = 54;
const CARD = 66;
const GAP = 10;
/** How many people are shown before "Show more", and how many lines are drawn. */
const WINDOW = 30;
const LINES_DRAWN = 12;

function initials(label: string): string {
  const words = label.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? (words[words.length - 1][0] ?? "") : "")).toUpperCase();
}

// ------------------------------------------------------------------ the server, as a picture

function Server({ team }: { team: TeamResponse }) {
  const { say, now } = useApp();
  const may = useMay();
  const act = useAct();
  const { server, counts } = team;
  const git = server.lines.kept === "git";
  return (
    <div className="card server" data-server={git ? "git" : "folder"}>
      {server.notice && (
        <p className="problem" role="status" data-notice>
          <Glyph name="warn" />
          <span>{server.notice}</span>
        </p>
      )}
      <ol className="nodes" aria-label="The server">
        <li className="node" data-node="people">
          <span className="ico">
            <Glyph name="review" s={18} c={C.work} />
          </span>
          <div>
            <b>
              {count(team.total, "person", "people")}
              <em>{counts.signed_in} signed in</em>
            </b>
            <span className="levels">
              <span>
                <Pips level="change" /> {counts.change} change
              </span>
              <span>
                <Pips level="answer" /> {counts.answer} answer
              </span>
              <span>
                <Pips level="see" /> {counts.see} see
              </span>
            </span>
          </div>
        </li>
        <li className="node" data-node="genba">
          <span className="ico logo" aria-hidden="true">
            現
          </span>
          <div>
            <b>
              Genba <em>version {server.version}</em>
            </b>
            <span className="mono cut" title={server.address}>
              {hostOf(server.address)}
            </span>
            {server.behind_proxy && <span className="mute">behind a proxy</span>}
          </div>
        </li>
        <li className="node" data-node="sensei" data-ok={server.key.ok}>
          <span className="ico">
            <i className={`dot${server.key.ok ? "" : " bad"}`} />
          </span>
          <div>
            <b>
              Sensei <em>{server.key.ok ? "the key works" : "the key is refused"}</em>
              <Help label="How Genba works on Sensei">
                {server.key.sentence} Lines run as the project. An answer is sent as the person who answered. When Genba is off, lines keep working on Sensei.
              </Help>
            </b>
            <span>{server.project ? `works for ${server.project}` : "the project is not known"}</span>
            {server.sensei && (
              <span className="mono cut" title={server.sensei}>
                {hostOf(server.sensei)}
              </span>
            )}
          </div>
        </li>
        <li className="node" data-node="lines">
          <span className="ico">
            <Glyph name={git ? "pr" : "read"} s={18} c={server.lines.problem ? C.bad : C.ink} />
          </span>
          <div>
            <b>
              {count(server.lines.count, "line")} <em>{git ? "kept in a repository" : "kept in a folder"}</em>
            </b>
            <span className="mono cut" title={server.lines.where}>
              {server.lines.where}
            </span>
            {git && (
              <span className="mute">
                {server.lines.branch ? `branch ${server.lines.branch} · ` : ""}
                {server.lines.read_at ? `read ${moment(server.lines.read_at, now)}` : "not read yet"}
              </span>
            )}
            {git && may.change && (
              <button
                type="button"
                className="btn small"
                disabled={act.busy}
                data-do="read-lines"
                onClick={async () => {
                  const done = await act.run<Done>("POST", "/api/settings/lines/read");
                  if (done) say(done.sentence);
                }}
              >
                Read them now
              </button>
            )}
          </div>
        </li>
      </ol>
      {server.lines.problem && (
        <p className="problem" role="alert" data-lines-problem>
          <Glyph name="warn" />
          <span>{server.lines.problem} The lines that run keep running.</span>
        </p>
      )}
      <ProblemLine problem={act.problem} />
    </div>
  );
}

// ------------------------------------------------------------------ who is asked, and who may do what

/** Asks before a developer is set to see only. */
function LowerDialog({ person, onClose }: { person: TeamPersonView; onClose(): void }) {
  const { say } = useApp();
  const act = useAct();
  return (
    <Dialog
      title={`Set ${person.label} to see only?`}
      name="lower"
      onClose={onClose}
      buttons={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Keep as it is
          </button>
          <button
            type="button"
            className="btn primary"
            data-first
            data-do="lower-yes"
            disabled={act.busy}
            onClick={async () => {
              const done = await act.run<Done>("POST", `/api/team/people/${encodeURIComponent(person.id)}/level`, { level: "see" });
              if (!done) return;
              say(done.sentence);
              onClose();
            }}
          >
            Set to see only
          </button>
        </>
      }
    >
      <div className="lowering" aria-hidden="true">
        <Pips level="answer" label />
        <Glyph name="next" c="var(--mute)" />
        <Pips level="see" label lowered />
      </div>
      <p className="say">{person.label} will see every page here and change nothing.</p>
      <p className="mute">Nothing changes on Sensei. You can put it back at any time.</p>
      <ProblemLine problem={act.problem} />
    </Dialog>
  );
}

const SIGNED: Record<TeamPersonView["signed"], string> = {
  in: "signed in",
  before: "signed in before their role changed",
  again: "asked to sign in again",
  never: "has not signed in here",
  cannot: "cannot sign in here",
};

function Person({ person, admin, onLower }: { person: TeamPersonView; admin: boolean; onLower(): void }) {
  const { say } = useApp();
  const act = useAct();
  const role = person.lowered ? "set to see only here" : person.on_sensei === "change" ? "admin on Sensei" : person.on_sensei === "answer" ? "developer on Sensei" : "no role that answers on Sensei";
  return (
    <li className="person" data-person={person.label} data-level={person.level} data-signed={person.signed} data-lowered={person.lowered || undefined}>
      <span className={`face ${person.signed}${person.you ? " you" : ""}`} aria-hidden="true">
        {initials(person.label)}
      </span>
      <span className="pn">
        <b>
          <span className="cut">{person.label}</span>
          {person.you && <span className="pill work">you</span>}
        </b>
        <em>
          {role} · {SIGNED[person.signed]}
        </em>
      </span>
      <span title={LEVEL_WORDS[person.level].allows}>
        <Pips level={person.level} label lowered={person.lowered} />
      </span>
      <span className="pc">
        {admin && person.can_lower && !person.lowered && (
          <button type="button" className="btn small" data-do="lower" onClick={onLower}>
            See only
          </button>
        )}
        {admin && person.can_lower && person.lowered && (
          <button
            type="button"
            className="btn small"
            data-do="put-back"
            disabled={act.busy}
            onClick={async () => {
              const done = await act.run<Done>("POST", `/api/team/people/${encodeURIComponent(person.id)}/level`, { level: "answer" });
              if (done) say(done.sentence);
            }}
          >
            Put back
          </button>
        )}
        {admin && !person.can_lower && person.why_not && (
          <span className="help left">
            <Help label={`Why ${person.label} cannot be lowered here`}>{person.why_not}</Help>
          </span>
        )}
      </span>
      {act.problem && <ProblemLine problem={act.problem} />}
    </li>
  );
}

function AskCard({ line }: { line: AsksView }) {
  const problem = line.asks.find((ask) => ask.problem)?.problem ?? null;
  return (
    <li className={`asker${problem ? " bad" : ""}`} data-asker={line.line}>
      <Link className="ttl" to={to.line(line.line)} title={line.name}>
        {line.name}
      </Link>
      <span className="at-st">
        {line.asks.map((ask, at) => (
          <span key={at} className={`pill ${ask.problem ? "bad" : "ask"}`} title={ask.problem ?? `${ask.label ?? ask.said} is asked`}>
            {ask.station ?? "every step"}
            {ask.problem ? `: ${ask.said}?` : ""}
          </span>
        ))}
      </span>
    </li>
  );
}

function WhoIsAsked({ team }: { team: TeamResponse }) {
  const may = useMay();
  const admin = may.change;
  const [typed, setTyped] = useState("");
  const [most, setMost] = useState(WINDOW);
  const [lowering, setLowering] = useState<TeamPersonView | null>(null);
  const lines = team.asks.slice(0, LINES_DRAWN);

  // People a line asks come first, so the links stay short and none points below the fold.
  const people = useMemo(() => {
    const asked = new Set(lines.flatMap((line) => line.asks.flatMap((ask) => (ask.person ? [ask.person] : []))));
    const q = typed.trim().toLowerCase();
    const fit = q ? team.people.filter((one) => one.label.toLowerCase().includes(q)) : team.people;
    return [...fit.filter((one) => asked.has(one.id)), ...fit.filter((one) => !asked.has(one.id))];
  }, [team.people, lines, typed]);
  const shown = people.slice(0, most);
  const place = new Map(shown.map((one, at) => [one.id, at]));

  const links = lines.flatMap((line, at) =>
    line.asks.flatMap((ask, nth) => {
      const row = ask.person ? place.get(ask.person) : undefined;
      return row === undefined ? [] : [{ key: `${line.line}/${nth}`, from: at * (CARD + GAP) + CARD / 2, to: row * ROW + ROW / 2, whole: ask.station === null }];
    }),
  );
  const height = Math.max(lines.length * (CARD + GAP) - GAP, shown.length * ROW, ROW);

  return (
    <div className="card team" data-team>
      <div className="team-top">
        <h3>
          Who is asked, and who may do what
          <Help label="How a level is set">
            What a person may do follows their role on Sensei: an admin changes lines and limits, a developer answers and gives a line an issue, anyone else sees. An admin can set a developer to see only here. Nobody gets more here than Sensei gives.
          </Help>
        </h3>
        <span className="legend">
          <span>
            <svg className="glyph" width="22" height="8" aria-hidden="true">
              <path d="M1 4h20" stroke={C.ask} strokeWidth="2" strokeLinecap="round" />
            </svg>{" "}
            a step asks
          </span>
          <span>
            <svg className="glyph" width="22" height="8" aria-hidden="true">
              <path d="M1 4h20" stroke={C.ask} strokeWidth="2" strokeLinecap="round" strokeDasharray="4 4" />
            </svg>{" "}
            the whole line asks
          </span>
        </span>
        {team.people.length > 8 && <input className="find" type="search" value={typed} placeholder="Find a person" aria-label="Find a person" onChange={(event) => (setTyped(event.target.value), setMost(WINDOW))} />}
      </div>
      <div className="who-asks" style={{ minHeight: height }}>
        <ol className="askers" aria-label="Lines that name who is asked">
          {lines.map((line) => (
            <AskCard key={line.line} line={line} />
          ))}
          {lines.length === 0 && (
            <li className="asker none" data-no-asks>
              <b>No line names who is asked.</b>
              <span className="mute">
                Write <code>asks: a name</code> in a line's file, and its questions go to that person.
              </span>
            </li>
          )}
          {team.asks.length > lines.length && (
            <li className="mute more">
              and {team.asks.length - lines.length} more. <Link className="lnk" to={to.settings("lines")}>See every line</Link>
            </li>
          )}
        </ol>
        <svg className="wires" height={height} aria-hidden="true" preserveAspectRatio="none" viewBox={`0 0 100 ${height}`}>
          {links.map((link) => (
            <path
              key={link.key}
              d={`M0 ${link.from} C 55 ${link.from}, 45 ${link.to}, 100 ${link.to}`}
              fill="none"
              stroke={C.ask}
              strokeWidth="2"
              strokeDasharray={link.whole ? "5 5" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <ul className="persons" aria-label="The people of the project">
          {shown.map((person) => (
            <Person key={person.id} person={person} admin={admin} onLower={() => setLowering(person)} />
          ))}
          {shown.length === 0 && <li className="nothing">Nobody fits that.</li>}
        </ul>
      </div>
      <div className="team-foot">
        <span className="levels">
          <span>
            <Pips level="see" /> sees
          </span>
          <span>
            <Pips level="answer" /> answers, and gives a line an issue
          </span>
          <span>
            <Pips level="change" /> changes lines and limits
          </span>
        </span>
        <span className="mute">
          {people.length > most ? `${most} of ${people.length} people` : team.total > team.people.length ? `${team.people.length} of ${team.total} people` : ""}
        </span>
        {people.length > most && (
          <button type="button" className="btn small" onClick={() => setMost(most + WINDOW)}>
            Show more
          </button>
        )}
      </div>
      {lowering && <LowerDialog person={lowering} onClose={() => setLowering(null)} />}
    </div>
  );
}

/** The button that signs the person out, here and on Sensei. */
export function SignOut() {
  const act = useAct();
  return (
    <>
      <button
        type="button"
        className="btn"
        disabled={act.busy}
        data-do="sign-out"
        onClick={async () => {
          const done = await act.run<Done>("POST", "/api/session/sign-out");
          // The page starts again from the sign-in, with nothing of the person left in it.
          if (done) window.location.assign("/");
        }}
      >
        <Glyph name="out" s={14} /> Sign out
      </button>
      {act.problem && <ProblemLine problem={act.problem} />}
    </>
  );
}

export function TeamAndServer() {
  const may = useMay();
  const team = useRead<TeamResponse>("/api/team", ["team", "settings", "session", "floor"]);
  if (!team.data) return team.problem ? <PageProblem problem={team.problem} retry={team.reload} /> : <Loading what="Reading the team" />;
  return (
    <div className="sets" data-page="team">
      <SetSay part="team" say={teamSay(may.level)} />
      <Server team={team.data} />
      <WhoIsAsked team={team.data} />
    </div>
  );
}
