/**
 * One issue, as a story someone who was not there can read from the top:
 * where it stands and what is needed now, what was asked, the proof and the
 * change, then what was done step by step.
 */
import { useEffect, useState } from "react";
import type { ChangeText, Done, ItemDetail, ItemDone, ItemStation, PathResponse } from "../../shared/api.js";
import { typingIn } from "../frame.js";
import { Link, useAct, useApp, useLacks, useMay, useRead } from "../ctx.js";
import { C, Glyph } from "../draw.js";
import { asksWord, count, cut, duration, itemTone, moment, money, since, stopTone, storyWord } from "../lib/format.js";
import { needsYouKey } from "../lib/keys.js";
import { to, trailOf, type Route } from "../lib/route.js";
import { mainIsPull, storyPill } from "../lib/work.js";
import { Cannot, Dialog, Loading, PageProblem, ProblemLine, Seg } from "../ui.js";
import { AskButton, AskedLine } from "./Ask.js";
import { ItemMerge } from "./Merge.js";
import { AnswerButtons, ChangeCard, Checked, FateLine, Journey, QuestionWords, type Pressed } from "./parts.js";
import { Clock, Crumbs, NextAction, useSaysNext, useSeconds } from "./path.js";

type ItemRoute = Extract<Route, { page: "item" }>;

const enc = encodeURIComponent;

/** Something said to an item while it works. */
function SayBox({ item }: { item: ItemDetail }) {
  const { say } = useApp();
  const act = useAct();
  const [text, setText] = useState("");
  return (
    <form
      className="says"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!text.trim()) return;
        const done = await act.run<Done>("POST", `/api/items/${enc(item.id)}/say`, { text: text.trim() });
        if (!done) return;
        say(done.sentence);
        setText("");
      }}
    >
      <label className="field">
        <span>Say something to it</span>
        <textarea rows={2} maxLength={4000} value={text} placeholder="It reads this between two steps." onChange={(event) => setText(event.target.value)} />
      </label>
      <div className="row-btns" style={{ justifyContent: "flex-end" }}>
        <button type="submit" className="btn" disabled={act.busy || !text.trim()}>
          <Glyph name="say" s={14} /> Say it
        </button>
      </div>
      <ProblemLine problem={act.problem} />
    </form>
  );
}

/** How the pull request turned out, said by a person when Sensei cannot tell. */
function OutcomeBox({ item }: { item: ItemDetail }) {
  const { say } = useApp();
  const act = useAct();
  const lacks = useLacks("pull_request_fate");
  const tell = async (turned_out: "merged" | "closed"): Promise<void> => {
    const done = await act.run<Done>("POST", `/api/items/${enc(item.id)}/outcome`, { turned_out });
    if (done) say(done.sentence);
  };
  return (
    <div className="outcome">
      <p className="why">{lacks ?? "Sensei does not know what became of this pull request."} How did it turn out?</p>
      <div className="row-btns">
        <button type="button" className="btn" disabled={act.busy} data-outcome="merged" onClick={() => void tell("merged")}>
          <Glyph name="check" s={14} c={C.done} w={2.2} /> It was merged
        </button>
        <button type="button" className="btn" disabled={act.busy} data-outcome="closed" onClick={() => void tell("closed")}>
          <Glyph name="x" s={14} c={C.bad} w={2.2} /> It was closed
        </button>
      </div>
      <ProblemLine problem={act.problem} />
    </div>
  );
}

/**
 * The top of the page: where the issue stands in one sentence, what that
 * means, and what is needed now. When it waits for this person the answers
 * are here, each with what it does, so the decision is the first thing read.
 */
function NowCard({ item, pressed, onCancel }: { item: ItemDetail; pressed: Pressed | null; onCancel(): void }) {
  const { now } = useApp();
  const may = useMay();
  const tone = itemTone(item.state);
  const asked = item.question !== null && item.can.answer;
  // An issue that is still on its way could be answered, told something or cancelled by someone who may.
  const live = item.state === "needs_person" || item.state === "working" || item.state === "waiting_to_start";
  const waited = since(item.question?.since ?? item.since, now);
  const at = item.stations.find((station) => station.id === item.station);
  const seconds = useSeconds(item.state === "working");
  // For an issue of a try, the next step of the line's path: the way on from a rehearsal.
  const path = useRead<PathResponse>(item.try ? `/api/path?line=${enc(item.line)}` : null, ["floor", `line:${item.line}`]);
  const next = path.data?.path;
  const onward = next && next.action && (next.at === "tried" || next.at === "made" || next.at === "on" || next.at === "tried_none") ? next.action : null;
  // The next step is this page's own button then, so the strip under the top bar stays away.
  useSaysNext(item.try_id !== null && onward !== null && !live);
  // Opening the pull request is the main thing only while reading and merging it on GitHub is what is left.
  // Where a merge is allowed here the card below has the main button, and once it is merged or closed nothing is.
  const mainPull = mainIsPull(item);
  const pill = storyPill(item, tone, storyWord(item.state, item.try, item.pull_request !== null, item.pull_request?.draft === true));
  return (
    <section className={`card story${asked ? " ask" : item.state === "failed" || item.state === "sent_back" ? " badc" : ""}`} data-now={item.state} aria-label="Where this issue stands">
      <div className="sw">
        <h4>
          {/* The headline says who it waits for. Above it stands only what the headline does not say: since when. */}
          {item.state === "needs_person" ? (
            <em data-waited>{waited && waited !== "now" ? `Asked ${waited} ago` : "Asked just now"}</em>
          ) : (
            <span className={`pill ${pill.tone}`}>{pill.words}</span>
          )}
        </h4>
        <h1 className="qq" data-headline>
          {item.headline}
        </h1>
        <p className="why">{item.means}</p>
        {item.state === "working" && (
          <p className="pdoing" data-doing>
            <span className="pill work">{at?.name ?? "A step"}</span>
            <span className="cutline">{at?.doing ? cut(at.doing, 140) : at?.state === "working" ? "working" : "starting"}</span>
            <Clock since={at?.started_at ?? item.since} now={seconds} />
          </p>
        )}
        {item.question && (
          <div className="sq" data-question>
            <QuestionWords question={item.question} />
            <AskedLine waits={item.waits_for} />
          </div>
        )}
        {item.pull_request && <FateLine pull={item.pull_request} />}
        {item.after && (
          <p className="safter" data-after>
            {item.after}
          </p>
        )}
        {item.outcome && (
          <p className="why">
            A person said it turned out {item.outcome.said}
            {item.outcome.at ? `, ${moment(item.outcome.at, now)}` : ""}.
          </p>
        )}
      </div>
      <div className="sdo">
        {asked && item.question && <AnswerButtons id={item.id} question={item.question} pressed={pressed} wide says />}
        {item.try_id && (
          <div className="stry" data-try-of={item.try_id}>
            {onward && !live && (
              <>
                <NextAction action={onward} line={item.line} name={item.line_name} />
                <p className="does">{onward.does}</p>
              </>
            )}
            <Link className={onward && !live ? "lnk" : "btn"} to={to.try(item.try_id)} data-do="back-to-try">
              Back to its try
            </Link>
          </div>
        )}
        {item.pull_request && !item.try && (
          <a className={mainPull ? "btn primary" : "btn"} href={item.pull_request.url} target="_blank" rel="noreferrer" data-do="open-pr">
            Open the pull request on GitHub
          </a>
        )}
        {item.can.say && <SayBox item={item} />}
        {item.can.say_outcome && <OutcomeBox item={item} />}
        {!may.answer && live && <Cannot words={may.cannot("answer")} needs="answer" />}
        {(item.can.cancel || (asked && item.can.ask)) && (
          <div className="row-btns under">
            {asked && item.can.ask && <AskButton id={item.id} name={item.ref} />}
            {item.can.cancel && (
              <button type="button" className="lnk danger" onClick={onCancel}>
                Cancel this issue
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** What was asked: the issue as it came in, and the way to it on GitHub. */
function Asked({ item }: { item: ItemDetail }) {
  const { now } = useApp();
  return (
    <>
      <h4>What was asked</h4>
      <p className="wasked">
        <b>{item.ref}</b> {item.title ?? item.source.text}
      </p>
      <p className="mute small">
        {item.try ? "Tried" : "Started"} {moment(item.started_at, now)} on {item.line_name}.
      </p>
      {item.source.url && (
        <a className="lnk" href={item.source.url} target="_blank" rel="noreferrer">
          Read the issue on GitHub
        </a>
      )}
    </>
  );
}

/** Each step of the story in words: what it did, what it checked, what it was not sure of. */
function Stops({ item }: { item: ItemDetail }) {
  const shown = item.stations.filter((station) => station.state !== "ahead" && station.state !== "skipped");
  if (shown.length === 0) return null;
  return (
    <div className="card stops">
      <h4>What was done, step by step</h4>
      <ol>
        {shown.map((station: ItemStation) => {
          const look = stopTone(station.state);
          return (
            <li key={station.id} data-station={station.id}>
              <div className="st">
                <i className="dot" style={{ background: C[look.tone] }} />
                <b>{station.name}</b>
                <span className={`pill ${look.tone}`}>{station.state === "asks" ? asksWord(item.waits_for, 40) : (look.word ?? (station.state === "passed" ? "passed" : station.state))}</span>
                <span className="grow" />
                {station.tries > 1 && <span className="mute">{count(station.tries, "try", "tries")}</span>}
                {station.seconds !== null && station.seconds > 0 && <span className="mute">{duration(station.seconds)}</span>}
                {station.cost_usd !== null && station.cost_usd > 0 && <span className="mute">{money(station.cost_usd)}</span>}
                {station.on_sensei && (
                  <a className="lnk" href={station.on_sensei} target="_blank" rel="noreferrer">
                    The run on Sensei
                  </a>
                )}
              </div>
              {(station.summary || station.doing) && <p>{station.summary ?? station.doing}</p>}
              {station.why && <p className="bad">{station.why}</p>}
              {station.evidence.map((text, at) => (
                <div className="ev" key={`e${at}`}>
                  <Glyph name="check" c={C.done} w={2.2} />
                  <span>{text}</span>
                </div>
              ))}
              {station.not_sure.map((text, at) => (
                <div className="ev" key={`u${at}`}>
                  <Glyph name="q" c={C.ask} w={2} />
                  <span>{text}</span>
                </div>
              ))}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function patchClass(row: string): string {
  if (row.startsWith("+++") || row.startsWith("---") || row.startsWith("diff ") || row.startsWith("index ")) return "meta";
  if (row.startsWith("@@")) return "hunk";
  if (row.startsWith("+")) return "add";
  if (row.startsWith("-")) return "del";
  return "";
}

/** The change, as its text. Long changes are shown a part at a time. */
function ChangeTab({ item }: { item: ItemDetail }) {
  const change = useRead<ChangeText>(`/api/items/${enc(item.id)}/change`, [`item:${item.id}`]);
  const [most, setMost] = useState(600);
  if (!change.data) return change.problem ? <PageProblem problem={change.problem} retry={change.reload} /> : <Loading what="Reading the change" />;
  const rows = change.data.patch?.split("\n") ?? [];
  return (
    <div className="card">
      <h4>
        The change
        {item.change && (
          <em>
            {count(item.change.total_files, "file")}, {item.change.added} added, {item.change.removed} removed
          </em>
        )}
      </h4>
      <p className="why">{change.data.sentence}</p>
      {rows.length > 0 && (
        <pre className="patch" tabIndex={0} aria-label="The change as text">
          {rows.slice(0, most).map((row, at) => (
            <span key={at} className={patchClass(row)}>
              {row || " "}
              {"\n"}
            </span>
          ))}
        </pre>
      )}
      {rows.length > most && (
        <div className="row-btns">
          <button type="button" className="btn small" onClick={() => setMost(most + 2000)}>
            Show more of it ({rows.length - most} lines left)
          </button>
        </div>
      )}
    </div>
  );
}

/** Where to read this item on Sensei: the whole of it, and each station's own run. */
function SenseiTab({ item }: { item: ItemDetail }) {
  const runs = item.stations.filter((station) => station.on_sensei);
  return (
    <div className="card">
      <h4>On Sensei</h4>
      {!item.on_sensei && runs.length === 0 && <p className="nothing">Sensei has nothing to open for this issue yet.</p>}
      <ul className="rows plain">
        {item.on_sensei && (
          <li>
            <span>The whole issue</span>
            <a className="lnk" href={item.on_sensei} target="_blank" rel="noreferrer">
              Open it on Sensei
            </a>
          </li>
        )}
        {runs.map((station) => (
          <li key={station.id}>
            <span>
              {station.name} <span className="mute mono">{station.run_id}</span>
            </span>
            <a className="lnk" href={station.on_sensei ?? "#"} target="_blank" rel="noreferrer">
              Open the run
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ItemPage({ route }: { route: ItemRoute }) {
  const { say, now } = useApp();
  // What Sensei can do decides which actions an item has, so the item is read again when that changes.
  const item = useRead<ItemDetail>(`/api/items/${enc(route.id)}`, [`item:${route.id}`, "abilities"]);
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const cancel = useAct();
  const found = item.data;
  const choices = found?.question && found.can.answer ? found.question.choices.map((choice) => choice.key) : [];
  const keyed = choices.join(" ");

  // A, C and R answer the question this page shows.
  useEffect(() => {
    if (!keyed || route.tab !== "journey") return;
    const onKey = (event: KeyboardEvent): void => {
      if (document.querySelector("[data-dialog]")) return;
      const act = needsYouKey({ key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, typing: typingIn(event) }, { count: 1, at: 0, choices: keyed.split(" ") });
      if (act?.do !== "answer") return;
      event.preventDefault();
      setPressed((before) => ({ decision: act.decision, n: (before?.n ?? 0) + 1 }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyed, route.tab]);

  if (!found) return item.problem ? <PageProblem problem={item.problem} retry={item.reload} back={{ label: "See the work", to: to.work() }} /> : <Loading what="Reading the issue" />;
  
  // Home, then the line, then the try when it is an issue of one: each a way up.
  const trail = trailOf({ line: found.line, line_name: found.line_name, try_id: found.try_id });

  return (
    <>
      <Crumbs trail={trail} here={`${found.ref} ${found.title ?? ""}`}>
        <Seg
          label="What to show of this issue"
          on={route.tab}
          tabs={[
            { id: "journey", name: "The story", to: to.item(found.id) },
            { id: "change", name: "The change", to: to.item(found.id, "change") },
            { id: "sensei", name: "On Sensei", to: to.item(found.id, "sensei") },
          ]}
        />
      </Crumbs>
      {route.tab === "journey" && (
        <>
          <NowCard item={found} pressed={pressed} onCancel={() => setCancelling(true)} />
          <div className="three">
            <div className="card">
              <Asked item={found} />
            </div>
            <div className="card">
              <Checked item={found} most={4} />
            </div>
            <div className="card">
              <ChangeCard item={found} />
            </div>
          </div>
          <div className="card route">
            <h4>What was done</h4>
            <Journey item={found} />
            <div className="route-foot">
              <span>
                <Glyph name="coin" s={14} c={C.mute} /> {money(found.cost_usd)}
              </span>
              <span>
                <Glyph name="clock" s={14} c={C.mute} /> worked {duration(found.worked_s)}
                {found.waited_s !== null && found.waited_s > 0 ? `, waited ${duration(found.waited_s)} for a person` : ""}
              </span>
              {found.on_sensei && (
                <a className="lnk" href={found.on_sensei} target="_blank" rel="noreferrer">
                  On Sensei
                </a>
              )}
              {found.read_at === null && <span className="mute">Only the outline is known yet.</span>}
              {found.read_at !== null && <span className="mute end">read {moment(found.read_at, now)}</span>}
            </div>
          </div>
          <ItemMerge item={found} />
          <Stops item={found} />
        </>
      )}
      {route.tab === "change" && <ChangeTab item={found} />}
      {route.tab === "sensei" && <SenseiTab item={found} />}
      {cancelling && (
        <Dialog
          title={`Cancel ${found.ref}?`}
          name="cancel"
          onClose={() => setCancelling(false)}
          buttons={
            <>
              <button type="button" className="btn" data-first onClick={() => setCancelling(false)}>
                Keep it going
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={cancel.busy}
                onClick={async () => {
                  const done = await cancel.run<ItemDone>("POST", `/api/items/${enc(found.id)}/cancel`);
                  if (!done) return;
                  say(done.sentence);
                  setCancelling(false);
                }}
              >
                Cancel it
              </button>
            </>
          }
        >
          <p className="say">Sensei stops working on it. What it spent stays spent.</p>
          <ProblemLine problem={cancel.problem} />
        </Dialog>
      )}
    </>
  );
}
