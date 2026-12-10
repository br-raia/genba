/**
 * Needs you: on the left each thing that waits, as a small picture of its
 * line with the asking step lit. On the right the one that is open, with
 * the answer. A, C and R answer; J and K move. A merge that waits to be
 * allowed is here too: a person allows each one.
 */
import { useEffect, useRef, useState } from "react";
import type { ItemDetail, LineDetail, Need, NeedsYouResponse } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useApp, useMay, useRead } from "../ctx.js";
import { C, Glyph, Tiny } from "../draw.js";
import { typingIn } from "../frame.js";
import { needsSub, since } from "../lib/format.js";
import { needsYouKey } from "../lib/keys.js";
import { to, type Route } from "../lib/route.js";
import { askOf } from "../lib/work.js";
import { Loading, PageProblem, Pager, ProblemLine, Unable } from "../ui.js";
import { AskButton, AskedLine } from "./Ask.js";
import { Ladder, NumberChips, OfferButtons, ResumeButton } from "./May.js";
import { MergeBody } from "./Merge.js";
import { AnswerButtons, ChangeCard, Checked, Head, Journey, QuestionWords, Strip, type Pressed } from "./parts.js";

type NeedsRoute = Extract<Route, { page: "needs_you" }>;

const PAGE = 50;
const enc = encodeURIComponent;

/** An issue that waits for an answer. */
function ItemNeed({ need, pressed }: { need: Extract<Need, { kind: "item" }>; pressed: Pressed | null }) {
  const item = useRead<ItemDetail>(`/api/items/${enc(need.item.id)}`, [`item:${need.item.id}`]);
  const may = useMay();
  // Just after an answer the issue is read before the list is. It is not asked about a second time.
  const asked = askOf(need.question, item.data);
  if (asked.ask === null) {
    return (
      <div className="card nqd" data-need={need.id} data-answered>
        <div className="rh">
          <b>{need.item.ref}</b>
          <span>{need.item.title}</span>
          <Link className="lnk" to={to.item(need.item.id)}>
            Open its story
          </Link>
        </div>
        <div className="nqa">
          <div className="words">
            <p className="qq">{asked.says}</p>
            <p className="why">It does not wait for an answer any more. It leaves this list in a moment.</p>
          </div>
        </div>
      </div>
    );
  }
  const question = asked.ask;
  return (
    <div className="card nqd" data-need={need.id}>
      <div className="rh">
        <b>{need.item.ref}</b>
        <span>{need.item.title}</span>
        <Link className="lnk" to={to.item(need.item.id)}>
          Open its story
        </Link>
      </div>
      {item.data ? (
        <>
          <div className="nqr">
            <Journey item={item.data} small />
          </div>
          <div className="nq2">
            <div>
              <Checked item={item.data} most={3} />
            </div>
            <div>
              <ChangeCard item={item.data} />
            </div>
          </div>
        </>
      ) : item.problem ? (
        <ProblemLine problem={item.problem} retry={item.reload} />
      ) : (
        <Loading what="Reading the issue" />
      )}
      <div className="nqa">
        <div className="words">
          <QuestionWords question={question} />
          <AskedLine waits={item.data?.waits_for ?? need.waits_for} />
        </div>
        {may.answer ? (
          <div className="act-row across">
            <AnswerButtons key={need.id} id={need.item.id} question={question} pressed={pressed} big extra={need.can_ask ? <AskButton id={need.item.id} name={need.item.ref} /> : null} />
          </div>
        ) : (
          <Unable needs="answer" />
        )}
      </div>
    </div>
  );
}

/** A line that stopped: why, and what to do. */
function LineNeed({ need }: { need: Extract<Need, { kind: "line" }> }) {
  const line = useRead<LineDetail>(`/api/lines/${enc(need.line)}`, [`line:${need.line}`]);
  // The issue that failed last is the one to look at before the line starts again.
  const last = need.stopped?.items[0] ?? null;
  const may = useMay();
  return (
    <div className="card nqd" data-need={need.id}>
      <div className="rh">
        <b>{need.line_name}</b>
        <span className="pill bad">stopped</span>
        <Link className="lnk" to={to.line(need.line)}>
          Open the line
        </Link>
      </div>
      <div className="nqr">{line.data ? <Strip stations={line.data.stations} /> : <Loading what="Reading the line" />}</div>
      <div className="nqa">
        <div className="words">
          <p className="qq">{need.sentence}</p>
          {need.stopped?.told && (
            <p className="why asked" data-told>
              {need.for_other ? `The line's file names ${need.stopped.told}, so the stop is theirs to look at first.` : "The line's file names you, so the stop is yours to look at first."}
            </p>
          )}
        </div>
        <div className="act-row across">
          {/* The sentence says to look first, then resume: the first is the main button, as on the line's own page. */}
          {last && (
            <Link className="btn primary big" to={to.item(last.id)} data-do="look">
              Look at {last.ref}
            </Link>
          )}
          {may.change && <ResumeButton line={need.line} size="big" words="Resume the line" quiet={Boolean(last)} />}
        </div>
        <Unable needs="change" />
      </div>
    </div>
  );
}

/** An offer to let a line do more: its numbers, and yes or no. */
function OfferNeed({ need }: { need: Extract<Need, { kind: "offer" }> }) {
  const may = useMay();
  // The top level is one a developer may accept too. The levels below it are for whoever changes the line's file.
  const top = need.offer.to === "merge";
  return (
    <div className="card nqd" data-need={need.id}>
      <div className="rh">
        <b>{need.line_name}</b>
        <span className="pill ask">an offer</span>
        <Link className="lnk" to={to.line(need.line, "may")}>
          See what it may do
        </Link>
      </div>
      <div className="nqr">
        <Ladder now={need.offer.from} offered={need.offer.to} small />
      </div>
      <NumberChips numbers={need.offer.numbers} />
      <div className="nqa">
        <div className="words">
          <p className="qq">{need.offer.sentence}</p>
          <p className="why">
            {need.offer.rule} {need.for_other ? `Nothing changes until ${need.for_other} accepts.` : "Nothing changes until you accept."}
          </p>
        </div>
        {(top ? may.answer : may.writes) ? (
          <div className="act-row across">
            <OfferButtons offer={need.offer} name={need.line_name} big />
          </div>
        ) : top ? (
          <Unable needs="answer" />
        ) : (
          <Unable needs="change" text />
        )}
      </div>
    </div>
  );
}

/** A merge that waits for a person to allow it: what it is, what will happen, and the one button. */
function MergeNeed({ need }: { need: Extract<Need, { kind: "merge" }> }) {
  const revert = need.merge.of === "revert";
  return (
    <div className="card nqd" data-need={need.id} data-merge={need.merge.state}>
      <div className="rh">
        <b>{need.item.ref}</b>
        <span>{need.item.title}</span>
        <span className={`pill ${need.merge.state === "refused" ? "bad" : "ask"}`}>{revert ? "Reverts a change" : need.merge.word}</span>
        <Link className="lnk" to={to.item(need.item.id)}>
          Open its story
        </Link>
      </div>
      <MergeBody id={need.item.id} merge={need.merge} big under={<p className="why">{need.sentence}</p>} />
    </div>
  );
}

export function NeedsYouPage({ route }: { route: NeedsRoute }) {
  const { go, now } = useApp();
  const [cursors, setCursors] = useState<string[]>([]);
  const needs = useRead<NeedsYouResponse>(withQuery("/api/needs-you", { limit: PAGE, cursor: cursors[cursors.length - 1] }), ["needs_you"]);
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const list = needs.data?.items ?? [];
  // Where the open one was, so the next takes its place when it is answered.
  const was = useRef(0);
  const foundAt = list.findIndex((need) => need.id === route.at);
  const at = list.length === 0 ? -1 : foundAt >= 0 ? foundAt : Math.min(was.current, list.length - 1);
  if (at >= 0) was.current = at;
  const open = at >= 0 ? list[at] : null;
  const may = useMay();
  // Someone who can only see has no keys that answer.
  const keys = may.answer && open?.kind === "item" ? open.question.choices.map((choice) => choice.key).join(" ") : "";
  const ids = list.map((need) => need.id).join(" ");

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (document.querySelector("[data-dialog]")) return;
      const all = ids ? ids.split(" ") : [];
      const act = needsYouKey(
        { key: event.key, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, typing: typingIn(event) },
        { count: all.length, at, choices: keys ? keys.split(" ") : [] },
      );
      if (!act) return;
      event.preventDefault();
      if (act.do === "move") go(to.needsYou(all[act.to]), { replace: true });
      else if (act.do === "answer") setPressed((before) => ({ decision: act.decision, n: (before?.n ?? 0) + 1 }));
      else if (open?.kind === "item" || open?.kind === "merge") go(to.item(open.item.id));
      else if (open) go(to.line(open.line, open.kind === "offer" ? "may" : "about"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // `open` follows `ids` and `at`.
  }, [ids, at, keys, go]);

  if (!needs.data) return needs.problem ? <PageProblem problem={needs.problem} retry={needs.reload} /> : <Loading what="Reading what needs you" />;

  if (list.length === 0 && cursors.length === 0) {
    return (
      <>
        <Head title="Needs you" />
        <div className="card empty" data-empty>
          <Glyph name="check" s={30} c={C.done} w={2.4} />
          <p className="qq">Nothing needs you.</p>
          <p className="mute">There is nothing to do here. When a step asks you something, a line stops, a line can be allowed to do more, or a merge waits to be allowed, it is listed here.</p>
          <div className="row-btns">
            <Link className="btn" to={to.floor()}>
              Go home
            </Link>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <Head title="Needs you" sub={needsSub(needs.data.total, needs.data.for_others)}>
        <div className="hint end">
          <span>
            <kbd>J</kbd>
            <kbd>K</kbd>move
          </span>
          {may.answer && (
            <span>
              <kbd>A</kbd>
              <kbd>C</kbd>
              <kbd>R</kbd>answer
            </span>
          )}
          <span>
            <kbd>Enter</kbd>open
          </span>
        </div>
      </Head>
      <div className="nyg">
        <div>
          <ol className="nql" aria-label="What waits for someone">
            {list.map((need, index) => {
              const waited = since(need.since, now);
              // What waits for someone else comes last, under its own few words.
              const isOther = (one: Need | undefined): boolean =>
                one === undefined ? false : one.kind === "item" ? !one.waits_for.you : one.for_other !== undefined || (one.kind === "merge" && one.merge.not_possible !== null);
              const other = isOther(need);
              const first = other && !isOther(list[index - 1]);
              return (
                <li key={need.id}>
                  {first && (
                    <p className="nqh" data-others>
                      Waiting for someone else
                    </p>
                  )}
                  <Link
                    className={`nq ${other ? "other" : need.kind === "line" ? "bad" : "ask"}${open?.id === need.id ? " on" : ""}`}
                    data-for={need.kind === "item" || need.for_other !== undefined ? (other ? "other" : "you") : undefined}
                    to={to.needsYou(need.id)}
                    aria-current={open?.id === need.id ? "true" : undefined}
                    data-need={need.id}
                    data-kind={need.kind}
                  >
                    <span className="nt">
                      <Tiny dots={need.dots} />
                      <em>{waited}</em>
                    </span>
                    <b>{need.kind === "item" || need.kind === "merge" ? `${need.item.ref} ${need.item.title ?? ""}` : need.line_name}</b>
                    <span title={need.sentence}>
                      {need.kind === "item"
                        ? other
                          ? `Waits for ${need.waits_for.name} · ${need.line_name}`
                          : need.line_name
                        : need.kind === "merge"
                          ? `${need.line_name} · ${need.merge.of === "revert" ? "Reverts a change" : need.merge.word}`
                          : need.for_other
                            ? `For ${need.for_other} · ${need.sentence}`
                            : need.sentence}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
          {(cursors.length > 0 || needs.data.next) && (
            <Pager
              from={cursors.length * PAGE}
              shown={list.length}
              total={needs.data.total}
              unit="things"
              back={cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : null}
              next={needs.data.next ? () => setCursors([...cursors, needs.data?.next as string]) : null}
            />
          )}
        </div>
        {open?.kind === "item" && <ItemNeed key={open.id} need={open} pressed={pressed} />}
        {open?.kind === "line" && <LineNeed key={open.id} need={open} />}
        {open?.kind === "offer" && <OfferNeed key={open.id} need={open} />}
        {open?.kind === "merge" && <MergeNeed key={open.id} need={open} />}
      </div>
    </>
  );
}
