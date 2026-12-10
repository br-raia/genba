/**
 * What a line may do by itself: the steps as a small stair with the line
 * on its step, how far it is from an offer of the next, the offer with the
 * line's own numbers, and what was allowed and stopped before. Genba never
 * raises a line. A person accepts, declines, or lowers.
 */
import { useState, type CSSProperties } from "react";
import type { Done, LevelNumbers, LevelView, LineDetail, OfferView } from "../../shared/api.js";
import { LEVEL_WORDS, LEVELS, STOP_RULE, type Level } from "../../shared/rules.js";
import { Link, useAct, useApp, useMay } from "../ctx.js";
import { C, CrateSvg, Glyph } from "../draw.js";
import { moment } from "../lib/format.js";
import { to } from "../lib/route.js";
import { Help, Lacks, ProblemLine, Unable } from "../ui.js";
import { PlanDialog, type LevelAsk } from "./parts.js";

const enc = encodeURIComponent;

/** The steps, lowest on the left: a box stands on the one the line is on, and a dashed one on the step that is offered. */
export function Ladder({ now, offered = null, small = false }: { now: Level; offered?: Level | null; small?: boolean }) {
  const at = LEVELS.indexOf(now);
  return (
    <ol className={`ladder${small ? " small" : ""}`} aria-label={`What this line may do, least first. It is on: ${LEVEL_WORDS[now].name}.`}>
      {LEVELS.map((id, index) => {
        const where = index < at ? "below" : index === at ? "now" : "above";
        const words = LEVEL_WORDS[id];
        const height = (small ? 32 : 50) + index * (small ? 12 : 26);
        return (
          <li key={id} className={`rung ${where}${offered === id ? " offered" : ""}`} data-level={id} data-at={where} style={{ "--h": `${height}px` } as CSSProperties}>
            <span className="mark">
              {where === "now" && (
                <>
                  <CrateSvg c={C.work} s={small ? 14 : 16} /> {small ? "here" : "The line is here"}
                </>
              )}
              {offered === id && (
                <>
                  <svg className="glyph" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <rect x="1" y="1" width="14" height="14" rx="4" fill="#fff" stroke={C.ask} strokeWidth="1.6" strokeDasharray="3 2.4" />
                  </svg>{" "}
                  Offered
                </>
              )}
            </span>
            <div className="block">
              <b>{words.name}</b>
              {!small && (
                <span className={`help${index > 1 ? " left" : ""}`}>
                  <Help label={`What "${words.name}" means`}>{words.sentence}</Help>
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The line's own numbers, each with its colour and its word. */
export function NumberChips({ numbers, about }: { numbers: LevelNumbers; about?: string }) {
  const fates = numbers.merged !== null && numbers.closed !== null && numbers.open !== null;
  return (
    <p className="nums" data-numbers={about ? "then" : ""}>
      {about && <b className="about">{about}</b>}
      <span>
        <b>
          The last {numbers.looked_at} {numbers.looked_at === 1 ? "issue" : "issues"}
        </b>
        <span>
          <i style={{ background: C.done }} />
          <em>{numbers.out}</em> finished
        </span>
        <span>
          <i style={{ background: C.ask }} />
          <em>{numbers.corrected}</em> needed a correction
        </span>
      </span>
      {fates && (
        <span>
          <b>Pull requests</b>
          <span>
            <i style={{ background: C.done }} />
            <em>{numbers.merged}</em> merged
          </span>
          <span>
            <i style={{ background: C.bad }} />
            <em>{numbers.closed}</em> closed without merging
          </span>
          <span>
            <i style={{ background: C.work }} />
            <em>{numbers.open}</em> still open
          </span>
          {typeof numbers.reverted === "number" && (
            <span data-reverted>
              <i style={{ background: C.ask }} />
              <em>{numbers.reverted}</em> reverted
            </span>
          )}
        </span>
      )}
    </p>
  );
}

/** Starts a stopped line again: the one action. */
/** `quiet`: the page has its one main button already, so this one is drawn as a plain one. */
export function ResumeButton({ line, size = "small", words = "Resume", quiet = false }: { line: string; size?: "small" | "big" | ""; words?: string; quiet?: boolean }) {
  const { say } = useApp();
  const act = useAct();
  return (
    <>
      <button
        type="button"
        className={`btn${quiet ? "" : " primary"}${size ? ` ${size}` : ""}`}
        disabled={act.busy}
        data-do="resume"
        onClick={async () => {
          const done = await act.run<Done>("POST", `/api/lines/${enc(line)}/resume`);
          if (done) say(done.sentence);
        }}
      >
        <Glyph name="play" s={size === "small" ? 12 : 14} c={quiet ? "currentColor" : "#fff"} w={2.2} /> {words}
      </button>
      {act.problem && <ProblemLine problem={act.problem} />}
    </>
  );
}

/** The plan dialog of a change to what a line may do. */
export function levelAsk(name: string, to: Level, how: "accept" | "lower" | "raise" | "again", offer?: string): LevelAsk {
  const words = LEVEL_WORDS[to];
  return {
    to,
    offer,
    title: how === "accept" ? `Let ${name} do more` : how === "lower" ? `Lower ${name}` : how === "again" ? `Raise ${name} again` : `Let ${name} do more`,
    button: how === "accept" ? "Accept" : how === "lower" ? "Lower it" : how === "again" ? "Raise it again" : "Let it do more",
    lead: `${words.name}. ${words.sentence}`,
  };
}

/** Yes or no to an offer. Yes shows the plan first. */
export function OfferButtons({ offer, name, big = false }: { offer: OfferView; name: string; big?: boolean }) {
  const { say } = useApp();
  const act = useAct();
  const [plan, setPlan] = useState(false);
  const size = big ? "btn big" : "btn";
  return (
    <>
      <button
        type="button"
        className={size}
        disabled={act.busy}
        data-do="decline"
        onClick={async () => {
          const done = await act.run<Done>("POST", `/api/lines/${enc(offer.line)}/${offer.to === "merge" ? "merge-level/decline" : "offer/decline"}`, { offer: offer.id });
          if (done) say(done.sentence);
        }}
      >
        Decline
      </button>
      <button type="button" className={`${size} primary`} disabled={act.busy} data-do="accept" onClick={() => setPlan(true)}>
        Accept
      </button>
      {act.problem && <ProblemLine problem={act.problem} />}
      {plan && <PlanDialog line={offer.line} name={name} level={levelAsk(name, offer.to, "accept", offer.id)} onClose={() => setPlan(false)} />}
    </>
  );
}

function Steps({ line, level }: { line: LineDetail; level: LevelView }) {
  const [ask, setAsk] = useState<LevelAsk | null>(null);
  // What a line may do is written in its file, so it is changed by whoever changes the file, where the file is kept.
  const may = useMay();
  const { now } = useApp();
  const { offer, toward, lowered } = level;
  // The top step is one a developer may take too, and it writes nothing where the lines are kept in a repository.
  const top = (id: Level): boolean => id === "merge";
  const answers = offer ? (top(offer.to) ? may.answer : may.writes) : false;
  const raises = (id: Level): boolean => (top(id) ? may.answer : may.writes);
  // Who can do the thing this card asks for now: the top step asks for less.
  const aboutTop = (offer !== null && top(offer.to)) || lowered !== null;
  return (
    <div className="card" data-level={level.now}>
      <h3>
        What this line may do
        <Help label="How a line gets to do more">
          {level.rule} Genba never raises a line by itself: it offers, and a person says yes or no. A line can be lowered at any time. Change the number in Settings, under Limits.
        </Help>
        {offer && answers && (
          <span className="end">
            <OfferButtons offer={offer} name={line.name} />
          </span>
        )}
      </h3>
      <Ladder now={level.now} offered={offer?.to ?? null} />
      <div className="ladder-do">
        {level.steps.map((step) => (
          <span key={step.id}>
            {may.writes && step.can === "lower" && (
              <button type="button" className="btn small" data-lower={step.id} onClick={() => setAsk(levelAsk(line.name, step.id, "lower"))}>
                Lower to this
              </button>
            )}
            {raises(step.id) && step.can === "raise" && (
              <button type="button" className={`btn small${lowered && top(step.id) ? " primary" : ""}`} data-raise={step.id} onClick={() => setAsk(levelAsk(line.name, step.id, lowered && top(step.id) ? "again" : "raise"))}>
                {lowered && top(step.id) ? "Raise it again" : "Let it do this"}
              </button>
            )}
          </span>
        ))}
      </div>
      {lowered && (
        <p className="heldline" data-lowered>
          <Glyph name="warn" c={C.ask} />
          <span>
            <time dateTime={lowered.at}>{moment(lowered.at, now)}</time> {lowered.sentence} {lowered.who}{" "}
            <Link className="lnk" to={to.item(lowered.item.id)}>
              See {lowered.item.ref}
            </Link>
          </span>
        </p>
      )}
      <div className="toward" data-toward={toward ? toward.in_a_row : undefined}>
        {offer && <i className="dot" />}
        {toward && (
          <span className="boxes" role="img" aria-label={`${toward.in_a_row} of ${toward.needed}`}>
            {Array.from({ length: toward.needed }, (_, at) => (
              <i key={at} className={at < toward.in_a_row ? "on" : undefined} />
            ))}
          </span>
        )}
        <span>{level.sentence}</span>
      </div>
      {/* Right after a revert lowered it the new count is empty: the numbers it was lowered with say more. */}
      {(offer !== null || !lowered?.numbers || level.numbers.looked_at > 0) && <NumberChips numbers={offer?.numbers ?? level.numbers} />}
      {lowered?.numbers && <NumberChips numbers={lowered.numbers} about="When it was lowered" />}
      {level.reverts > 0 && !lowered?.numbers && (
        <p className="nums" data-reverts={level.reverts}>
          <span>
            <b>Since the line began</b>
            <span>
              <i style={{ background: C.ask }} />
              <em>{level.reverts}</em> {level.reverts === 1 ? "merged change was reverted" : "merged changes were reverted"}
            </span>
          </span>
        </p>
      )}
      {level.locked && (
        <div style={{ marginTop: 12 }}>
          <Lacks sentence={level.locked} />
        </div>
      )}
      {level.merge_note && (
        <div style={{ marginTop: 12 }} data-merge-note>
          <Lacks sentence={level.merge_note} />
        </div>
      )}
      {aboutTop ? <Unable needs="answer" /> : <Unable needs="change" text />}
      {ask && <PlanDialog line={line.id} name={line.name} level={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

/** The tab of a line's page. */
export function MayTab({ line }: { line: LineDetail }) {
  const { now } = useApp();
  const history = line.level?.history ?? [];
  return (
    <div className="may">
      {line.level ? (
        <Steps line={line} level={line.level} />
      ) : (
        <div className="card empty">
          <p className="qq">This line changes no repository.</p>
          <p className="mute">So there is nothing to allow it.</p>
        </div>
      )}
      <aside className="mayside">
        <div className="card">
          <h4>What it was allowed</h4>
          {history.length === 0 && <p className="nothing">Nothing was written down yet.</p>}
          <ul className="hist" aria-label="What this line was allowed, newest first">
            {history.map((one, at) => (
              <li key={at} data-by={one.by}>
                <time dateTime={one.at}>{moment(one.at, now)}</time>
                <span>{one.sentence}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="card">
          <h4>
            When it stopped itself
            <span className="help left">
              <Help label="When a line stops itself">{STOP_RULE}</Help>
            </span>
          </h4>
          {line.stops.length === 0 && <p className="nothing">It has not stopped itself.</p>}
          <ul className="hist" aria-label="When this line stopped itself, newest first">
            {line.stops.map((stop, at) => (
              <li key={at}>
                <time dateTime={stop.at}>{moment(stop.at, now)}</time>
                <span>
                  {stop.sentence}{" "}
                  {stop.items[0] && (
                    <Link className="lnk" to={to.item(stop.items[0].id)}>
                      {stop.items[0].ref}
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}
