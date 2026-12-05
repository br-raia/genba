/**
 * The merge of a pull request: a small path of three stops (a person
 * allows it, its checks pass, GitHub merges it), what it is in a few
 * labelled lines, and the one thing to do. A person allows each merge.
 * Nothing here merges by itself.
 */
import { useState, type ReactNode } from "react";
import type { ItemDetail, MergeDone, MergeView, RevertView } from "../../shared/api.js";
import { useAct, useApp } from "../ctx.js";
import { C, Glyph, Icon } from "../draw.js";
import { moment } from "../lib/format.js";
import { endsIn, mergePath, mergeTone } from "../lib/merge.js";
import { Dialog, Lacks, ProblemLine } from "../ui.js";

const enc = encodeURIComponent;

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** The three stops, each with its picture and its word. A stop that has not happened is an outline. */
export function MergePath({ merge }: { merge: MergeView }) {
  const stops = mergePath(merge);
  return (
    <ol className="mpath" aria-label={`The merge: ${stops.map((stop) => stop.word).join(", ")}`} data-path={merge.state}>
      {stops.map((stop) => (
        <li key={stop.id} className={`${stop.tone}${stop.ahead ? " ahead" : ""}`} data-stop={stop.id}>
          <svg className="glyph" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            {stop.ahead ? <circle cx="14" cy="14" r="12.2" fill="#fff" stroke={C[stop.tone]} strokeWidth="1.8" strokeDasharray="4 3" /> : <circle cx="14" cy="14" r="14" fill={C[stop.tone]} />}
            <Icon name={stop.icon} x={6} y={6} s={16} c={stop.ahead ? C[stop.tone] : "#fff"} w={2.1} />
          </svg>
          <b>{stop.word}</b>
        </li>
      ))}
    </ol>
  );
}

/** Other people's words, cut. All of it opens in a dialog: a long text is never printed whole on the page. */
export function LongWords({ label, text, whole }: { label: string; text: string; whole: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="said" data-said>
        {text}
      </span>
      {whole !== null && (
        <>
          {" "}
          <button type="button" className="lnk" data-do="read-all" onClick={() => setOpen(true)}>
            Read it all
          </button>
        </>
      )}
      {open && whole !== null && (
        <Dialog
          title={label}
          name="words"
          wide
          onClose={() => setOpen(false)}
          buttons={
            <button type="button" className="btn" data-first onClick={() => setOpen(false)}>
              Close
            </button>
          }
        >
          <p className="longtext">{whole}</p>
        </Dialog>
      )}
    </>
  );
}

/** What the merge is, as labelled lines. */
export function MergeFacts({ merge }: { merge: MergeView }) {
  const { now } = useApp();
  const ends = endsIn(merge, now);
  const by = merge.by_you ? "You" : merge.allowed_by;
  // An allowance that ended or was taken back is said in the sentence, not as a fact that still holds.
  const allowed = (merge.state === "waiting" || merge.state === "refused" || merge.state === "merged") && merge.allowed_at !== null;
  return (
    <dl className="facts" data-facts>
      <dt>Pull request</dt>
      <dd>
        <a className="lnk" href={merge.pull.url} target="_blank" rel="noreferrer">
          {merge.pull.number !== null ? `#${merge.pull.number}` : "Open it"} on GitHub
        </a>
        {merge.of === "revert" && <span className="mute"> takes the change back</span>}
      </dd>
      <dt>Checks</dt>
      <dd>{merge.pull.checks_words}</dd>
      {merge.pull.branch && (
        <>
          <dt>Branch</dt>
          <dd>
            <code>{merge.pull.branch}</code>
          </dd>
        </>
      )}
      {allowed && (
        <>
          <dt>Allowed by</dt>
          <dd>
            {by ?? "A person"}, {moment(merge.allowed_at, now)}
            {ends && <span className="mute"> · {ends}</span>}
          </dd>
        </>
      )}
      {merge.state === "merged" && merge.merged_at && (
        <>
          <dt>Merged</dt>
          <dd>{moment(merge.merged_at, now)}</dd>
        </>
      )}
      {merge.why && (
        <>
          <dt>{merge.state === "refused" ? "GitHub said" : "Why it ended"}</dt>
          <dd>
            <LongWords label={merge.state === "refused" ? "What GitHub said" : "Why the allowance ended"} text={merge.why} whole={merge.why_whole} />
          </dd>
        </>
      )}
    </dl>
  );
}

/** Allow the merge, or take the allowance back: whichever this person can do now. */
export function MergeDo({ id, merge, big = false }: { id: string; merge: MergeView; big?: boolean }) {
  const { say } = useApp();
  const act = useAct();
  const size = big ? "btn big" : "btn";
  const body = merge.of === "revert" ? { of: "revert" } : {};
  if (!merge.can.allow && !merge.can.take_back) return null;
  return (
    <>
      <div className="act-row across">
        {merge.can.take_back && (
          <button
            type="button"
            className={size}
            disabled={act.busy}
            data-do="take-back-merge"
            title="Take the allowance back. GitHub does not merge it until a person allows it again."
            onClick={async () => {
              const done = await act.run<MergeDone>("DELETE", `/api/items/${enc(id)}/merge`);
              if (done) say(done.sentence);
            }}
          >
            Take it back
          </button>
        )}
        {merge.can.allow && (
          <button
            type="button"
            className={`${size} primary`}
            disabled={act.busy}
            data-do="allow-merge"
            onClick={async () => {
              const done = await act.run<MergeDone>("POST", `/api/items/${enc(id)}/merge`, body);
              if (done) say(done.sentence);
            }}
          >
            <Glyph name="check" s={big ? 15 : 14} c="#fff" w={2.4} /> Allow the merge
          </button>
        )}
      </div>
      <ProblemLine problem={act.problem} />
    </>
  );
}

/** Why there is no button here: nobody can allow it yet, or it is someone else's to allow. */
function NotYours({ merge }: { merge: MergeView }) {
  if (merge.not_possible) return <Lacks sentence={merge.not_possible} />;
  if (!merge.for_other) return null;
  return (
    <p className="lacks cannot" data-cannot="merge">
      <Glyph name="lock" c="var(--mute)" />
      <span>
        {capital(merge.for_other)} can {merge.state === "waiting" ? "take it back" : "allow this"}.
      </span>
    </p>
  );
}

/**
 * The inside of a merge's card: the path, what it is, what will happen,
 * and the button. The same on Needs you and on the item's page.
 */
export function MergeBody({ id, merge, big = false, under }: { id: string; merge: MergeView; big?: boolean; under?: ReactNode }) {
  return (
    <>
      <div className="nqr">
        <MergePath merge={merge} />
      </div>
      <div className="nq2 mq2">
        <div>
          <h4>What it is</h4>
          <MergeFacts merge={merge} />
        </div>
        {merge.will.length > 0 && (
          <div>
            <h4>When you allow it</h4>
            <ul className="will" data-will>
              {merge.will.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="nqa">
        <div className="words">
          <p className="qq">{merge.sentence}</p>
          {under}
        </div>
        <MergeDo id={id} merge={merge} big={big} />
        <NotYours merge={merge} />
      </div>
    </>
  );
}

/** The confirm before a merged change is taken back: what it is, and what happens. */
function TakeBackDialog({ item, onClose }: { item: ItemDetail; onClose(): void }) {
  const { say, now } = useApp();
  const act = useAct();
  const pull = item.pull_request;
  return (
    <Dialog
      title={`Take ${item.ref} back?`}
      name="revert"
      onClose={onClose}
      buttons={
        <>
          <span className="note">Nothing is taken back until a person allows that merge.</span>
          <button type="button" className="btn" data-first onClick={onClose}>
            Keep the change
          </button>
          <button
            type="button"
            className="btn danger"
            disabled={act.busy}
            data-do="revert-yes"
            onClick={async () => {
              const done = await act.run<MergeDone>("POST", `/api/items/${enc(item.id)}/revert`);
              if (!done) return;
              say(done.sentence);
              onClose();
            }}
          >
            Take it back
          </button>
        </>
      }
    >
      <dl className="facts" data-facts>
        <dt>The change</dt>
        <dd>
          {item.ref} {item.title}
        </dd>
        {pull && (
          <>
            <dt>Merged</dt>
            <dd>
              {pull.number !== null ? `Pull request #${pull.number}` : "Its pull request"}
              {pull.merged_at ? `, ${moment(pull.merged_at, now)}` : ""}
            </dd>
          </>
        )}
        <dt>What happens</dt>
        <dd>Sensei opens a pull request that takes this change back.</dd>
        <dt>Then</dt>
        <dd>It shows in Needs you. A person allows its merge, and GitHub merges it once its checks pass.</dd>
        <dt>Asked by</dt>
        <dd>You. Sensei keeps your name with it.</dd>
      </dl>
      <ProblemLine problem={act.problem} />
    </Dialog>
  );
}

const REVERT_TONE: Record<RevertView["state"], "done" | "ask" | "bad" | "idle"> = { none: "done", proposed: "ask", done: "bad", not_known: "idle" };

/** Whether a merged change was taken back, and the way to take it back. */
function RevertCard({ item, back }: { item: ItemDetail; back: RevertView }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="card nqd mergec" data-revert={back.state}>
      <div className="rh">
        <b>Taking it back</b>
        <span className={`pill ${REVERT_TONE[back.state]}`}>{back.word}</span>
        {back.pull && back.merge === null && (
          <a className="lnk" href={back.pull.url} target="_blank" rel="noreferrer">
            {back.pull.number !== null ? `Pull request #${back.pull.number}` : "The pull request"}
          </a>
        )}
      </div>
      {back.merge ? (
        <MergeBody id={item.id} merge={back.merge} under={<p className="why">{back.sentence}</p>} />
      ) : (
        <div className="nqa flat">
          <div className="words">
            <p className="qq">{back.sentence}</p>
          </div>
          {back.can.ask && (
            <div className="act-row across">
              <button type="button" className="btn" data-do="revert" onClick={() => setAsking(true)}>
                Take it back
              </button>
            </div>
          )}
          {back.state === "none" && back.not_possible && <Lacks sentence={back.not_possible} />}
          {back.state === "none" && !back.not_possible && back.for_other && (
            <p className="lacks cannot" data-cannot="revert">
              <Glyph name="lock" c="var(--mute)" />
              <span>{capital(back.for_other)} can take it back.</span>
            </p>
          )}
        </div>
      )}
      {asking && <TakeBackDialog item={item} onClose={() => setAsking(false)} />}
    </div>
  );
}

/** What an item's page shows of merging: the merge of its pull request, and whether its change was taken back. */
export function ItemMerge({ item }: { item: ItemDetail }) {
  const { merge, taken_back: back } = item;
  if (!merge && !back) return null;
  return (
    <div className="merges">
      {merge && (
        <div className="card nqd mergec" data-merge={merge.state}>
          <div className="rh">
            <b>The merge</b>
            <span className={`pill ${mergeTone(merge)}`}>{merge.word}</span>
          </div>
          <MergeBody id={item.id} merge={merge} />
        </div>
      )}
      {back && <RevertCard item={item} back={back} />}
    </div>
  );
}
