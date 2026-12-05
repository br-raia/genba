/**
 * The merge of a pull request: a small path of three stops (a person
 * allows it, its checks pass, GitHub merges it), what it is in a few
 * labelled lines, and the one thing to do. A person allows each merge.
 * Nothing here merges by itself.
 *
 * Two words, for two things. "Take it back" is for an allowance that
 * still waits. "Revert this change" is for a change that was merged.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { ItemDetail, MergeDone, MergeLooked, MergeView, RevertView } from "../../shared/api.js";
import type { ApiProblem } from "../api.js";
import { useAct, useApp, useRead } from "../ctx.js";
import { C, Glyph, Icon } from "../draw.js";
import { cut, moment } from "../lib/format.js";
import { endsIn, mergePath, mergeTone } from "../lib/merge.js";
import { Dialog, Lacks, ProblemLine } from "../ui.js";

const enc = encodeURIComponent;

const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** How much of what Sensei said shows under a refusal. The rest is one press away. */
const SAID_SHOWN = 160;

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

/** A card is read a moment after it opens, so moving down a list with the keys asks Sensei for none on the way. */
const LOOK_AFTER_MS = 250;

/** The codes after which what the card read of the pull request is old. */
const READ_AGAIN = new Set(["head_moved", "not_open", "no_pull_request", "conflicts", "invalid_sha"]);

interface Look {
  /** The merge as listed, or with what Sensei read of it now. */
  merge: MergeView;
  /** True while Sensei is asked. Nothing can be allowed meanwhile: no commit was shown yet. */
  reading: boolean;
  problem: ApiProblem | null;
  again(): void;
}

/**
 * Reads from Sensei what allowing would allow at this moment: the commit,
 * the branch it goes into, whether it is a draft, and whether it can be
 * allowed. Only for the card that is open, and only where this person
 * could allow it: Sensei asks GitHub each time.
 */
function useLook(id: string, merge: MergeView): Look {
  const wanted = merge.can.allow;
  const token = `${id}:${merge.of}`;
  const [readyFor, setReadyFor] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) return undefined;
    const timer = window.setTimeout(() => setReadyFor(token), LOOK_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [token, wanted]);
  const path = wanted && readyFor === token ? `/api/items/${enc(id)}/merge${merge.of === "revert" ? "?of=revert" : ""}` : null;
  const read = useRead<MergeLooked>(path, [`item:${id}`]);
  const looked = wanted ? read.data?.merge : undefined;
  // What was read is about this pull request as it stands in the list. Anything else is old.
  const about = looked && looked.of === merge.of && looked.pull.number === merge.pull.number && looked.state === merge.state ? looked : null;
  const fresh = about !== null && about.now !== null ? about : null;
  // Answered without asking Sensei: as the engine has it now, this person cannot allow it. That is newer than the list.
  const settled = looked === null || (looked !== undefined && looked.now === null);
  return { merge: fresh ?? (settled && about ? about : merge), reading: wanted && fresh === null && !settled && read.problem === null, problem: wanted ? read.problem : null, again: read.reload };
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
        {merge.of === "revert" && <span className="mute"> reverts the change</span>}
        {merge.pull.draft === true && <span className="mute" data-draft> · a draft</span>}
      </dd>
      <dt>Checks</dt>
      <dd>{merge.pull.checks_words}</dd>
      {(merge.pull.branch || merge.pull.base) && (
        <>
          <dt>{merge.pull.branch ? "Branch" : "Goes into"}</dt>
          <dd data-branch>
            {merge.pull.branch && <code>{merge.pull.branch}</code>}
            {merge.pull.branch && merge.pull.base && <span className="mute"> into </span>}
            {merge.pull.base && <code data-base>{merge.pull.base}</code>}
          </dd>
        </>
      )}
      {merge.commit && (
        <>
          <dt>{merge.state === "waiting" || merge.state === "merged" ? "Allowed commit" : "Commit"}</dt>
          <dd>
            <code data-commit>{merge.commit}</code>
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
          <dt>{whyLabel(merge)}</dt>
          <dd>
            <LongWords label={merge.state === "refused" ? "What GitHub said" : "What Sensei says of this merge"} text={merge.why} whole={merge.why_whole} />
          </dd>
        </>
      )}
    </dl>
  );
}

/** The label beside other people's words: GitHub's when it refused, else Sensei's. */
function whyLabel(merge: MergeView): string {
  return merge.state === "refused" ? "GitHub said" : "Sensei says";
}

/**
 * Allow the merge, or take the allowance back: whichever this person can
 * do now. The merge is allowed for the commit the card shows, so there is
 * no button until Sensei has read it, and none when Sensei says it cannot
 * be allowed now.
 */
export function MergeDo({ id, look, big = false }: { id: string; look: Look; big?: boolean }) {
  const { say } = useApp();
  const act = useAct();
  const { merge, reading } = look;
  const now = merge.now;
  const size = big ? "btn big" : "btn";
  const body = { ...(merge.of === "revert" ? { of: "revert" } : {}), ...(now?.sha ? { sha: now.sha } : {}) };
  // A refusal that says the pull request moved: the card reads it again, so the next press is for what is there now.
  const stale = act.problem !== null && READ_AGAIN.has(act.problem.code);
  const again = look.again;
  useEffect(() => {
    if (stale) again();
  }, [stale, again]);
  const cannot = now !== null && now.can !== "yes" ? now : null;
  if (!merge.can.allow && !merge.can.take_back && !reading && !cannot && !look.problem) return null;
  return (
    <>
      <div className="act-row across">
        {reading && (
          <span className="mute small" data-reading>
            Reading the pull request…
          </span>
        )}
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
        {(merge.can.allow || reading) && (
          <button
            type="button"
            className={`${size} primary`}
            disabled={act.busy || reading || now?.can !== "yes"}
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
      {cannot && (
        <p className={cannot.can === "no" ? "lacks" : "problem"} data-now={cannot.can} data-code={cannot.code ?? undefined} role={cannot.can === "no" ? undefined : "alert"}>
          <Glyph name={cannot.can === "no" ? "q" : "warn"} c={cannot.can === "no" ? "var(--mute)" : undefined} />
          <span>{cannot.why}</span>
          <button type="button" className="lnk" data-do="read-again" onClick={again}>
            Read it again
          </button>
        </p>
      )}
      <ProblemLine problem={look.problem} retry={again} />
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
 * and the button. The same on Needs you and on the item's page, where it
 * is `side` by side so the button stays in view.
 */
export function MergeBody({ id, merge: listed, big = false, side = false, under, also }: { id: string; merge: MergeView; big?: boolean; side?: boolean; under?: ReactNode; also?: ReactNode }) {
  const look = useLook(id, listed);
  const merge = look.merge;
  const path = (
    <div className="nqr">
      <MergePath merge={merge} />
    </div>
  );
  const facts = (
    <div>
      <h4>What it is</h4>
      <MergeFacts merge={merge} />
    </div>
  );
  const will = merge.will.length > 0 && (
    <div>
      <h4>When you allow it</h4>
      <ul className="will" data-will>
        {merge.will.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
  return (
    <>
      {side ? (
        <div className="mside">
          <div>
            {path}
            {will}
          </div>
          {facts}
        </div>
      ) : (
        <>
          {path}
          <div className="nq2 mq2">
            {facts}
            {will}
          </div>
        </>
      )}
      <div className="nqa">
        <div className="words">
          <p className="qq">{merge.sentence}</p>
          {under}
        </div>
        <MergeDo id={id} look={look} big={big} />
        {also}
        <NotYours merge={merge} />
      </div>
    </>
  );
}

/** The confirm before a merged change is reverted: what it is, and what happens. */
function RevertDialog({ item, onClose }: { item: ItemDetail; onClose(): void }) {
  const { say, now } = useApp();
  const act = useAct();
  const pull = item.pull_request;
  return (
    <Dialog
      title={`Revert ${item.ref}?`}
      name="revert"
      onClose={onClose}
      buttons={
        <>
          <span className="note">Nothing is reverted until a person allows that merge.</span>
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
            Revert this change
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
        <dd>Sensei opens a pull request that reverts this change.</dd>
        <dt>Then</dt>
        <dd>It shows in Needs you. A person allows its merge, and GitHub merges it once its checks pass.</dd>
        <dt>Asked by</dt>
        <dd>You. Sensei keeps your name with it.</dd>
      </dl>
      <ProblemLine problem={act.problem} />
      {act.problem?.said && (
        <p className="why" data-sensei-said>
          <span className="mute">Sensei said: </span>
          <LongWords label="What Sensei said" text={cut(act.problem.said, SAID_SHOWN)} whole={act.problem.said.length > SAID_SHOWN ? act.problem.said : null} />
        </p>
      )}
    </Dialog>
  );
}

const REVERT_TONE: Record<RevertView["state"], "done" | "ask" | "bad" | "idle"> = { none: "done", proposed: "ask", done: "bad", not_known: "idle" };

/** The way to revert a merged change, for the person who can, and who can for the one who cannot. */
function RevertDo({ item, back }: { item: ItemDetail; back: RevertView }) {
  const [asking, setAsking] = useState(false);
  if (back.state !== "none") return null;
  return (
    <>
      {back.can.ask && (
        <div className="act-row across">
          <button type="button" className="btn" data-do="revert" onClick={() => setAsking(true)}>
            Revert this change
          </button>
        </div>
      )}
      {back.not_possible && <Lacks sentence={back.not_possible} />}
      {!back.not_possible && back.for_other && (
        <p className="lacks cannot" data-cannot="revert">
          <Glyph name="lock" c="var(--mute)" />
          <span>{capital(back.for_other)} can revert it.</span>
        </p>
      )}
      {asking && <RevertDialog item={item} onClose={() => setAsking(false)} />}
    </>
  );
}

/** Whether a merged change stands or was reverted, in one line with its word. */
function RevertWords({ back, bare = false }: { back: RevertView; bare?: boolean }) {
  return (
    <p className="why revertw" data-revert-words>
      {!bare && <span className={`pill ${REVERT_TONE[back.state]}`}>{back.word}</span>} {back.sentence}
      {back.pull && (
        <>
          {" "}
          <a className="lnk" href={back.pull.url} target="_blank" rel="noreferrer">
            {back.pull.number !== null ? `Pull request #${back.pull.number}` : "The pull request"}
          </a>
        </>
      )}
    </p>
  );
}

/**
 * What an item's page shows of merging: the merge of its pull request,
 * and whether its change was reverted. While a pull request that reverts
 * it is open, that one has a card of its own, with its own merge.
 */
export function ItemMerge({ item }: { item: ItemDetail }) {
  const { merge, revert: back } = item;
  if (!merge && !back) return null;
  // A change that stands, or is gone, is said in the card of its merge. One that is being reverted has its own.
  const apart = back !== null && back.merge !== null;
  const within = back !== null && !apart;
  return (
    <div className="merges">
      {merge && (
        <div className="card nqd mergec" data-merge={merge.state} data-revert={within ? back.state : undefined}>
          <div className="rh">
            <b>The merge</b>
            <span className={`pill ${mergeTone(merge)}`}>{merge.word}</span>
          </div>
          <MergeBody id={item.id} merge={merge} side under={within ? <RevertWords back={back} /> : undefined} also={within ? <RevertDo item={item} back={back} /> : undefined} />
        </div>
      )}
      {!merge && within && (
        <div className="card nqd mergec" data-revert={back.state}>
          <div className="rh">
            <b>The change</b>
            <span className={`pill ${REVERT_TONE[back.state]}`}>{back.word}</span>
          </div>
          <div className="nqa flat">
            <div className="words">
              <RevertWords back={back} bare />
            </div>
            <RevertDo item={item} back={back} />
          </div>
        </div>
      )}
      {apart && back.merge && (
        <div className="card nqd mergec" data-revert={back.state}>
          <div className="rh">
            <b>The revert</b>
            <span className={`pill ${REVERT_TONE[back.state]}`}>{back.word}</span>
          </div>
          <MergeBody id={item.id} merge={back.merge} side under={<p className="why">{back.sentence}</p>} />
        </div>
      )}
    </div>
  );
}
