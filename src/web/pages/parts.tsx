/**
 * Parts more than one page shows: the plan before anything changes on
 * Sensei, the steps of an issue, what they checked, its change, and the
 * answer a person gives.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Done, FloorStation, ItemDetail, ItemDone, ItemStation, Plan, PullRequestView, Question, SourceKind } from "../../shared/api.js";
import type { Level } from "../../shared/rules.js";
import { Link, useAct, useApp, useRead, useWidth } from "../ctx.js";
import { C, FileBars, Glyph, Icon, Mark, stationIcon, type IconName } from "../draw.js";
import { asksWord, count, cut, duration, moment, money, since, stopTone, type Tone } from "../lib/format.js";
import type { Decision } from "../lib/keys.js";
import { lettersIn, miniLayout } from "../lib/layout.js";
import { to } from "../lib/route.js";
import { Dialog, Loading, ProblemLine } from "../ui.js";

// ------------------------------------------------------------------ the plan

const ACT_WORD: Record<Plan["steps"][number]["action"], string> = { create: "Make", change: "Change", keep: "Keep", remove: "Remove" };

/** A change to what a line may do, asked through the plan: the level, and the offer it accepts if it does. */
export interface LevelAsk {
  to: Level;
  offer?: string;
  title: string;
  button: string;
  /** What the line does on that level, said first. */
  lead: string;
}

/**
 * What turning a line on would make or change on Sensei, shown before
 * anything is done. The button sends exactly the plan that was shown. With
 * `level` it is the plan of a change to what the line may do.
 */
export function PlanDialog({ line, name, onClose, onDone, level }: { line: string; name: string; onClose(): void; onDone?(): void; level?: LevelAsk }) {
  const { say } = useApp();
  const at = `/api/lines/${encodeURIComponent(line)}`;
  // The top step has its own routes: a developer may take it, and Sensei is told nothing.
  const levelAt = level?.to === "merge" ? `${at}/merge-level` : `${at}/level`;
  const plan = useRead<Plan>(level ? (level.to === "merge" ? `${levelAt}/plan` : `${levelAt}/plan?to=${level.to}`) : `${at}/plan`, [`line:${line}`]);
  const act = useAct();
  const found = plan.data;
  const nothing = found !== undefined && found.steps.every((step) => step.action === "keep");
  return (
    <Dialog
      title={level ? level.title : `Turn on ${name}`}
      name={level ? "level" : "plan"}
      wide
      onClose={onClose}
      buttons={
        <>
          <span className="note">{level?.to === "merge" ? "Nothing changes until you press the button." : "Nothing changes on Sensei until you press the button."}</span>
          <button type="button" className="btn" onClick={onClose}>
            Not now
          </button>
          <button
            type="button"
            className="btn primary"
            data-first
            data-do="plan-yes"
            disabled={!found || !found.can_turn_on || act.busy}
            onClick={async () => {
              if (!found) return;
              const done = level
                ? await act.run<Done>("POST", levelAt, level.offer === undefined ? { to: level.to, digest: found.digest } : { to: level.to, digest: found.digest, offer: level.offer })
                : await act.run<Done>("POST", `${at}/on`, { digest: found.digest });
              if (!done) return plan.reload();
              say(done.sentence);
              onDone?.();
              onClose();
            }}
          >
            {level ? level.button : nothing ? "Turn it on" : "Do this and turn it on"}
          </button>
        </>
      }
    >
      {!found && plan.loading && <Loading what="Asking Sensei what it has" />}
      <ProblemLine problem={plan.problem} retry={plan.reload} />
      {found && (
        <>
          {level && <p className="say">{level.lead}</p>}
          <p className={level ? "why" : "say"} style={level ? { margin: "0 0 12px" } : undefined}>
            {found.summary}
          </p>
          {found.blockers.length > 0 && (
            <ul className="notes block">
              {found.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          )}
          {/* The top step lives in Genba: when Sensei keeps all it has, the list of what it keeps says nothing more. */}
          {!(level?.to === "merge" && nothing) && (
            <ol className="plan-steps">
              {found.steps.map((step) => (
                <li key={`${step.on}:${step.name}`}>
                  <span className={`act ${step.action}`}>{ACT_WORD[step.action]}</span>
                  <div>
                    <p>{step.sentence}</p>
                    <code>{step.name}</code>
                    {step.changes.length > 0 && (
                      <dl>
                        {step.changes.slice(0, 6).map((change) => (
                          <FromTo key={change.what} what={change.what} from={change.from} to={change.to} />
                        ))}
                      </dl>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {found.notes.length > 0 && (
            <ul className="notes">
              {found.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <ProblemLine problem={act.problem} />
    </Dialog>
  );
}

function FromTo({ what, from, to: next }: { what: string; from: string | null; to: string | null }) {
  return (
    <>
      <dt>{what}</dt>
      <dd>
        {from !== null && <s className="mute">{cut(from, 80)}</s>} {next !== null ? cut(next, 80) : "taken away"}
      </dd>
    </>
  );
}

// ------------------------------------------------------------------ an item's route

interface Stop {
  key: string;
  name: string;
  icon: IconName;
  tone: Tone;
  /** Reached: drawn full. Not reached: a dashed ring. */
  reached: boolean;
  done: boolean;
  under: string | null;
  underTone: "mute" | "ask" | "bad" | "work";
  above: string | null;
  tries: number;
}

function stops(item: ItemDetail, now: number): Stop[] {
  const out: Stop[] = item.stations.map((station: ItemStation) => {
    const look = stopTone(station.state);
    const waited = station.state === "asks" ? since(item.question?.since ?? station.started_at, now) : null;
    return {
      key: station.id,
      name: station.name,
      icon: stationIcon(station.kind, station.name),
      tone: look.tone,
      reached: look.reached,
      done: station.state === "passed",
      under: (station.state === "asks" ? asksWord(item.waits_for) : look.word) ?? (station.cost_usd !== null && station.cost_usd > 0 ? money(station.cost_usd) : null),
      underTone: look.tone === "ask" ? "ask" : look.tone === "bad" ? "bad" : look.tone === "work" ? "work" : "mute",
      above: waited ? `waiting ${waited}` : station.seconds !== null && station.seconds > 0 ? duration(station.seconds) : null,
      tries: station.tries,
    };
  });
  // A line that changes the repository ends in a pull request, and Sensei may say what became of it.
  if (item.stations.some((station) => station.kind === "repo")) {
    const pull = item.pull_request;
    const closed = pull?.state === "closed" || pull?.state === "missing";
    const failing = pull?.fate === "checks_failing";
    out.push({
      key: "pull-request",
      name: "Pull request",
      icon: "pr",
      tone: !pull ? "idle" : closed ? "bad" : failing ? "ask" : "done",
      reached: pull !== null,
      done: pull !== null && !closed && !failing,
      under: !pull ? null : failing ? "checks failing" : pull.number !== null ? `#${pull.number}` : null,
      underTone: failing ? "ask" : "mute",
      above: null,
      tries: 0,
    });
    out.push({
      key: "merged",
      name: closed ? "Closed" : "Merged",
      icon: closed ? "x" : "check",
      tone: pull?.state === "merged" ? "done" : closed ? "bad" : "idle",
      reached: pull?.state === "merged" || closed,
      done: pull?.state === "merged",
      under: pull?.state === "not_known" ? "not known" : closed && pull?.state === "closed" ? "without merging" : null,
      underTone: closed ? "bad" : "mute",
      above: null,
      tries: 0,
    });
  }
  return out;
}

/** The route of one item: where it came from, each station with how it went, and where it ends. */
export function Journey({ item, small = false }: { item: ItemDetail; small?: boolean }) {
  const { now } = useApp();
  const [ref, width] = useWidth<HTMLDivElement>();
  const all = stops(item, now);
  const r = small ? 15 : 22;
  const y = small ? 34 : 72;
  const height = small ? 84 : 150;
  const pad = small ? 34 : 64;
  const gap = all.length > 0 ? (width - pad * 2) / all.length : 0;
  const xs = all.map((_, at) => Math.round(pad + gap * (at + 1)));
  const lastReached = all.reduce((last, stop, at) => (stop.reached ? at : last), -1);
  const reachedX = lastReached >= 0 ? xs[lastReached] : pad;
  const endX = xs.length > 0 ? xs[xs.length - 1] : pad;
  const letters = lettersIn(Math.max(40, gap - 8), small ? 6.4 : 6.8);
  const underClass = { mute: "t11", ask: "t11a", bad: "t11r", work: "t11p" } as const;
  return (
    <div ref={ref} className="journey">
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`The steps of ${item.ref}: ${all.map((stop) => `${stop.name} ${stop.done ? "passed" : (stop.under ?? (stop.reached ? "" : "ahead"))}`).join(", ")}`}>
          <path d={`M${pad} ${y}H${reachedX}`} stroke={C.done} strokeWidth={small ? 5 : 6} strokeLinecap="round" />
          {reachedX < endX && <path d={`M${reachedX} ${y}H${endX}`} stroke={C.idle} strokeWidth={small ? 5 : 6} strokeLinecap="round" strokeDasharray={small ? "2 10" : "2 12"} />}
          <SourceMark kind={item.source.kind} x={pad} y={y} s={small ? 30 : 44} />
          {!small && (
            <>
              <text x={pad} y={y + 46} textAnchor="middle" className="t12b">
                {item.ref}
              </text>
              <text x={pad} y={y + 62} textAnchor="middle" className="t11">
                {cut(item.source.kind === "github" ? "GitHub" : item.source.text, 14)}
              </text>
            </>
          )}
          {all.map((stop, at) => {
            const x = xs[at];
            const c = C[stop.tone];
            const hot = stop.reached && (stop.tone === "ask" || stop.tone === "bad");
            return (
              <g key={stop.key}>
                {hot && <circle cx={x} cy={y} r={r + (small ? 9 : 12)} fill={c} opacity=".16" />}
                {!small && stop.tries > 1 && (
                  <>
                    <path d={`M${x - 40} ${y - 22}c0-34 80-34 80 0`} fill="none" stroke={C.work} strokeWidth="2" strokeDasharray="4 4" />
                    <text x={x} y={y - 54} textAnchor="middle" className="t11p">
                      {count(stop.tries, "try", "tries")}
                    </text>
                  </>
                )}
                <circle cx={x} cy={y} r={r} fill={stop.reached ? c : "#fff"} stroke={c} strokeWidth={small ? 2.5 : 3} strokeDasharray={stop.reached ? undefined : "3 4"} />
                {stop.tone === "work" && stop.reached ? (
                  <g className="spin" style={{ transformOrigin: `${x}px ${y}px` }}>
                    <Icon name={stop.icon} x={x - (small ? 8 : 10)} y={y - (small ? 8 : 10)} s={small ? 16 : 20} c="#fff" w={2} />
                  </g>
                ) : (
                  <Icon name={stop.done ? "check" : stop.icon} x={x - (small ? 8 : 10)} y={y - (small ? 8 : 10)} s={small ? 16 : 20} c={stop.reached ? "#fff" : "#a9abba"} w={2} />
                )}
                {!small && stop.above && !(stop.tries > 1) && (
                  <text x={x} y={y - 32} textAnchor="middle" className="t11">
                    {stop.above}
                  </text>
                )}
                <text x={x} y={y + (small ? 36 : 46)} textAnchor="middle" className={stop.reached ? "t12b" : small ? "t11" : "t12m"}>
                  {cut(stop.name, letters)}
                </text>
                {!small && stop.under && (
                  <text x={x} y={y + 62} textAnchor="middle" className={underClass[stop.underTone]}>
                    {stop.under}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

const FATE_LOOK: Record<PullRequestView["fate"], { tone: Tone; icon: IconName }> = {
  open: { tone: "work", icon: "pr" },
  checks_failing: { tone: "ask", icon: "warn" },
  merged: { tone: "done", icon: "check" },
  closed: { tone: "bad", icon: "x" },
  missing: { tone: "idle", icon: "q" },
  not_known: { tone: "idle", icon: "q" },
};

/** What became of an item's pull request, in one line: its picture, the word, and when. */
export function FateLine({ pull }: { pull: PullRequestView }) {
  const { now } = useApp();
  const look = FATE_LOOK[pull.fate] ?? FATE_LOOK.not_known;
  const when = pull.fate === "merged" && pull.merged_at ? since(pull.merged_at, now) : pull.fate === "closed" && pull.closed_at ? since(pull.closed_at, now) : null;
  return (
    <p className={`fate ${look.tone}`} data-fate={pull.fate} title={pull.sentence}>
      <svg className="glyph" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="12" fill={C[look.tone]} />
        <Icon name={look.icon} x={5} y={5} s={14} c="#fff" w={2.2} />
      </svg>
      <b>{pull.word}</b>
      <a className="lnk" href={pull.url} target="_blank" rel="noreferrer">
        The pull request{pull.number !== null ? ` #${pull.number}` : ""}
      </a>
      {when && <em>{when === "now" ? "just now" : `${when} ago`}</em>}
      {pull.read_at && <em className="end">Sensei last read it {moment(pull.read_at, now)}</em>}
    </p>
  );
}

function SourceMark({ kind, x, y, s }: { kind: SourceKind; x: number; y: number; s: number }) {
  return <Mark kind={kind} x={x - s / 2} y={y - s / 2} s={s} />;
}

// ------------------------------------------------------------------ what was checked, and the change

/** What the stations checked, and what they were not sure of. Other people's text, shown as text. */
export function Checked({ item, most = 5 }: { item: ItemDetail; most?: number }) {
  const evidence = item.stations.flatMap((station) => station.evidence);
  const unsure = item.stations.flatMap((station) => station.not_sure);
  const failed = item.stations.filter((station) => station.why).map((station) => `${station.name}: ${station.why}`);
  return (
    <>
      <h4>Checked</h4>
      {evidence.length === 0 && <p className="nothing">Nothing yet.</p>}
      {evidence.slice(0, most).map((text, at) => (
        <div className="ev" key={`e${at}`}>
          <Glyph name="check" c={C.done} w={2.2} />
          <span>{text}</span>
        </div>
      ))}
      {evidence.length > most && <p className="mute small">and {evidence.length - most} more in the story below</p>}
      {failed.map((text, at) => (
        <div className="ev" key={`f${at}`}>
          <Glyph name="warn" c={C.bad} />
          <span>{text}</span>
        </div>
      ))}
      {unsure.length > 0 && (
        <>
          <h4 style={{ marginTop: 14 }}>Not sure of</h4>
          {unsure.slice(0, most).map((text, at) => (
            <div className="ev" key={`u${at}`}>
              <Glyph name="q" c={C.ask} w={2} />
              <span>{text}</span>
            </div>
          ))}
        </>
      )}
    </>
  );
}

/** The size of the change, file by file, with the way to read it. */
export function ChangeCard({ item }: { item: ItemDetail }) {
  const change = item.change;
  return (
    <>
      <h4>
        The change {change && <em>{count(change.total_files, "file")}</em>}
      </h4>
      {change ? (
        <>
          <FileBars files={change.files.slice(0, 4)} more={Math.max(0, change.total_files - Math.min(4, change.files.length))} />
          <p className="mute small" style={{ margin: "4px 0 8px" }}>
            {change.added} added, {change.removed} removed
          </p>
          <Link className="lnk" to={to.item(item.id, "change")}>
            Read it
          </Link>
        </>
      ) : (
        <p className="nothing">No change was made yet.</p>
      )}
    </>
  );
}

// ------------------------------------------------------------------ the answer

export interface Pressed {
  decision: Decision;
  n: number;
}

/**
 * The buttons that answer a question: approve, say what to change, reject.
 * `pressed` lets the page's keys press them.
 */
export function AnswerButtons({
  id,
  question,
  pressed = null,
  big = false,
  wide = false,
  says = false,
  extra = null,
}: {
  id: string;
  question: Question;
  pressed?: Pressed | null;
  big?: boolean;
  wide?: boolean;
  /** True: each answer has what it does written beside it. */
  says?: boolean;
  /** A second action shown after the answers, such as asking someone else. */
  extra?: ReactNode;
}) {
  const { say } = useApp();
  const act = useAct();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement | null>(null);
  const seen = useRef(pressed?.n ?? 0);

  const send = async (decision: Decision, what?: string): Promise<void> => {
    const done = await act.run<ItemDone>("POST", `/api/items/${encodeURIComponent(id)}/answer`, what === undefined ? { decision } : { decision, text: what });
    if (!done) return;
    say(done.sentence);
    setWriting(false);
    setText("");
  };
  const choose = (decision: Decision): void => {
    if (act.busy) return;
    const choice = question.choices.find((one) => one.decision === decision);
    if (!choice) return;
    if (choice.needs_text) setWriting(true);
    else void send(decision);
  };

  useEffect(() => {
    if (!pressed || pressed.n === seen.current) return;
    seen.current = pressed.n;
    choose(pressed.decision);
    // The press is acted on once, when its number changes.
  }, [pressed]);

  useEffect(() => {
    if (writing) field.current?.focus();
  }, [writing]);

  const size = `btn${big ? " big" : ""}${wide ? " wide" : ""}`;
  const correct = question.choices.find((one) => one.needs_text);
  if (writing && correct) {
    return (
      <form
        className="answer-text"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) void send(correct.decision, text.trim());
        }}
      >
        <label className="field">
          <span>{correct.label}</span>
          <textarea
            ref={field}
            rows={3}
            value={text}
            maxLength={4000}
            placeholder="Say it as you would to a colleague."
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setWriting(false);
              }
            }}
          />
        </label>
        <div className="row-btns" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={() => setWriting(false)}>
            Back
          </button>
          <button type="submit" className="btn primary" disabled={act.busy || !text.trim()}>
            Send it
          </button>
        </div>
        <ProblemLine problem={act.problem} seen />
      </form>
    );
  }
  const buttons = question.choices.map((choice) => (
    <button key={choice.decision} type="button" className={`${size}${choice.decision === "approve" ? " primary" : ""}`} disabled={act.busy} data-answer={choice.decision} onClick={() => choose(choice.decision)}>
      {choice.label} <kbd>{choice.key}</kbd>
    </button>
  ));
  if (says) {
    // Each answer with what it does beside it, so nobody presses one to find out.
    return (
      <>
        <ul className="answers" aria-label="The answers, and what each does">
          {question.choices.map((choice, at) => (
            <li key={choice.decision}>
              {buttons[at]}
              {choice.does && <span data-does={choice.decision}>{choice.does}</span>}
            </li>
          ))}
        </ul>
        {extra}
        <ProblemLine problem={act.problem} seen />
      </>
    );
  }
  return (
    <>
      {buttons}
      {extra}
      <ProblemLine problem={act.problem} seen />
    </>
  );
}

/** What a question says, in words: the question, and why the station asks. */
export function QuestionWords({ question }: { question: Question }) {
  return (
    <>
      <p className="qq">{question.text}</p>
      {question.why && <p className="why">{question.why}</p>}
      {question.action && (
        <p className="why">
          It wants to do this: <code className="mono">{question.action}</code>
        </p>
      )}
    </>
  );
}

// ------------------------------------------------------------------ a line as a strip of boxes

/** The stations of a line as named boxes on a bar, the one that asks or stopped lit. */
export function Strip({ stations, height = 52 }: { stations: readonly FloorStation[]; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const places = miniLayout(width, stations.length, 6);
  const hotAt = stations.findIndex((station) => station.lamp === "asks" || station.lamp === "stopped");
  const mid = height / 2;
  return (
    <div className="strip" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Steps: ${stations.map((station) => `${station.name} ${station.lamp === "asks" ? "asks" : station.lamp === "stopped" ? "stopped" : station.lamp === "working" ? "working" : ""}`).join(", ")}`}>
          <path d={`M10 ${mid}H${width - 10}`} stroke="#dcdce6" strokeWidth="6" strokeLinecap="round" />
          {stations.map((station, at) => {
            const place = places[at];
            const hot = station.lamp === "asks" || station.lamp === "stopped";
            const c = station.lamp === "asks" ? C.ask : station.lamp === "stopped" ? C.bad : station.lamp === "working" ? C.work : "#d9d9e4";
            const passed = hotAt > at;
            const letters = lettersIn(place.w - (passed ? 30 : 12), 6.8);
            return (
              <g key={station.id}>
                <rect
                  x={place.cx - place.w / 2}
                  y={mid - 20}
                  width={place.w}
                  height="40"
                  rx="11"
                  fill={hot ? (station.lamp === "asks" ? "#fff6e0" : "#fdecec") : "#fff"}
                  stroke={hot ? c : passed ? "#bfe5d0" : c}
                  strokeWidth={hot ? 2 : 1.5}
                />
                {passed && place.w > 70 && <Icon name="check" x={place.cx - place.w / 2 + 8} y={mid - 8} s={15} c={C.done} w={2.4} />}
                <text x={place.cx + (passed && place.w > 70 ? 8 : 0)} y={mid + 5} textAnchor="middle" className={hot ? "t13b" : "t12"}>
                  {cut(station.name, letters)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** A heading with something on its right. */
export function Head({ title, sub, children }: { title: string; sub?: string | null; children?: ReactNode }) {
  return (
    <div className="head">
      <h1>{title}</h1>
      {sub && <span className="sub">{sub}</span>}
      {children}
    </div>
  );
}

/** What a part of Settings is, said before anything else on it: a headline, what it means, and whether anything needs doing. */
export function SetSay({ part, say, children }: { part: string; say: { head: string; means: string }; children?: ReactNode }) {
  return (
    <div className="reposay" data-says={part}>
      <p>
        <b data-headline>{say.head}</b> {say.means}
      </p>
      {children}
    </div>
  );
}
