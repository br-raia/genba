/**
 * The path, as pages show it: the steps from making a line to its first
 * pull request, the one thing to do next with what it does, the strip that
 * says the next step on every other page, and where a page sits.
 */
import { Fragment, useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { GoTo, PathAction, PathResponse, PathStep, PathView } from "../../shared/api.js";
import { Link, useApp, useMay, useRead } from "../ctx.js";
import { C, Glyph } from "../draw.js";
import { addressOf, clock, clockWords, HIDDEN_KEY, hiddenName, hiddenOf, hide, show, stripOffer, stripShown, type Hidden } from "../lib/path.js";
import { to } from "../lib/route.js";
import { Unable } from "../ui.js";
import { ResumeButton } from "./May.js";
import { PlanDialog } from "./parts.js";

/** The time, moving on each second while something on the page counts. */
export function useSeconds(running = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

/** A clock that counts up from when something began. It moves by itself, so a page that waits is seen to be alive. */
export function Clock({ since, now }: { since: string | null | undefined; now: number }) {
  const shown = clock(since, now);
  if (!shown) return null;
  return (
    <span className="clock" role="timer" aria-label={`for ${clockWords(since, now)}`} data-clock>
      <Glyph name="clock" s={13} c="currentColor" />
      {shown}
    </span>
  );
}

function readHidden(): Hidden {
  try {
    return hiddenOf(window.localStorage.getItem(HIDDEN_KEY));
  } catch {
    return hiddenOf(null);
  }
}

// Every part of the page that reads what was hidden, so the strip and Home never say different things.
const readers = new Set<(hidden: Hidden) => void>();

function keep(after: Hidden): void {
  try {
    window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(after));
  } catch {
    // A browser that keeps nothing hides it until the page is loaded again.
  }
  readers.forEach((one) => one(after));
}

/**
 * What this browser hid of the path, the way to hide more, and the way to
 * show one again. Kept in the browser: hiding it for yourself hides it for
 * nobody else.
 */
export function useHidden(): [Hidden, (part: keyof Hidden, what: string) => void, (part: keyof Hidden, what: string) => void] {
  const [hidden, setHidden] = useState<Hidden>(readHidden);
  useEffect(() => {
    readers.add(setHidden);
    return () => void readers.delete(setHidden);
  }, []);
  const put = useCallback((part: keyof Hidden, what: string) => keep(hide(readHidden(), part, what)), []);
  const take = useCallback((part: keyof Hidden, what: string) => keep(show(readHidden(), part, what)), []);
  return [hidden, put, take];
}

// How many parts of the page shown have the next step as their own button, and who is told when that changes.
let sayingIt = 0;
const told = new Set<() => void>();
const tell = (): void => told.forEach((one) => one());
const listen = (one: () => void): (() => void) => {
  told.add(one);
  return () => told.delete(one);
};

/** A page calls this while it shows the next step of the path as its own button. The strip stays away then: a page has one main button. */
export function useSaysNext(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    sayingIt += 1;
    tell();
    return () => {
      sayingIt -= 1;
      tell();
    };
  }, [on]);
}

/** A link to wherever a part of the path leads: a page of Genba, or GitHub in a new tab. */
export function Go({ where, className, children, ...rest }: { where: GoTo; className?: string; children: ReactNode } & Record<`data-${string}`, string | undefined>) {
  const address = addressOf(where);
  return address.outside ? (
    <a className={className} href={address.href} target="_blank" rel="noreferrer" {...rest}>
      {children}
    </a>
  ) : (
    <Link className={className} to={address.href} {...rest}>
      {children}
    </Link>
  );
}

/**
 * The one thing to do next, as a button, with what pressing it does beside
 * it. For someone who may not do it the button is not shown, and a line
 * says who can.
 */
export function NextAction({ action, line, name, small = false, quiet = false }: { action: PathAction; line: string | null; name: string | null; small?: boolean; quiet?: boolean }) {
  const { go } = useApp();
  const may = useMay();
  const [plan, setPlan] = useState(false);
  // A line is not made here when the lines are kept in a repository.
  const makes = action.do === "go" && action.to.page === "setup" && action.to.line === null;
  const allowed = action.needs === null || (makes ? may.writes : may[action.needs]);
  if (!allowed) return small ? null : <Unable needs={action.needs ?? "change"} text={makes} />;
  const look = `btn${quiet ? "" : " primary"}${small ? " small" : ""}`;
  if (action.do === "resume" && line) return <ResumeButton line={line} size={small ? "small" : ""} words={action.label} quiet={quiet} />;
  if (action.do === "turn_on" && line) {
    return (
      <>
        <button type="button" className={look} data-do="turn-on" onClick={() => setPlan(true)}>
          {action.label}
        </button>
        {plan && <PlanDialog line={line} name={name ?? line} onClose={() => setPlan(false)} onDone={() => go(addressOf(action.to).href)} />}
      </>
    );
  }
  return (
    <Go where={action.to} className={look} data-do="next">
      {action.label}
    </Go>
  );
}

const STEP_WORD: Record<PathStep["state"], string> = { done: "done", now: "now", ahead: "ahead", skipped: "skipped" };

/** The steps of the path in a row: a tick on what is done, the one that is now lit, and what came of each. */
export function PathSteps({ steps }: { steps: readonly PathStep[] }) {
  return (
    <ol className="psteps" aria-label="The steps from a new line to its first pull request">
      {steps.map((step, at) => {
        const inner = (
          <>
            <span className="sn" aria-hidden="true">
              {step.state === "done" ? <Glyph name="check" s={13} c="#fff" w={2.6} /> : step.state === "skipped" ? <Glyph name="x" s={12} c={C.mute} w={2.2} /> : at + 1}
            </span>
            <span className="pt">
              <b>
                {step.name}
                <span className="sr">: {STEP_WORD[step.state]}</span>
              </b>
              {step.said && <em>{step.said}</em>}
            </span>
          </>
        );
        return (
          <li key={step.id} className={step.state} data-step={step.id} data-state={step.state} aria-current={step.state === "now" ? "step" : undefined}>
            {step.to && step.state !== "ahead" ? (
              <Go where={step.to} className="pl">
                {inner}
              </Go>
            ) : (
              <span className="pl">{inner}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The strip under the top bar: the next step of the path, wherever a person wandered to. */
export function NextStrip() {
  const { route } = useApp();
  const read = useRead<PathResponse>("/api/path", ["floor", "needs_you"]);
  const [hidden, put] = useHidden();
  const saysIt = useSyncExternalStore(listen, () => sayingIt > 0);
  const path: PathView | null | undefined = read.data?.path;
  if (!path || !stripShown(path, route, hidden, saysIt)) return null;
  const tone = path.at === "waiting" ? " ask" : "";
  const offered = stripOffer(path);
  return (
    <div className={`nextstrip${tone}`} role="status" data-next={path.at}>
      <Glyph name="next" s={14} c="currentColor" w={2.2} />
      <span className="ns">{path.next}</span>
      {/* The strip reminds. It is never a page's main button, so what it offers is a plain one. */}
      {offered && <NextAction action={offered} line={path.line} name={path.line_name} small quiet />}
      <Link className="lnk" to={to.floor()}>
        See all steps
      </Link>
      <button type="button" className="lnk hide" onClick={() => put("strip", hiddenName(path))} aria-label="Hide this line. Home still shows the steps.">
        Hide
      </button>
    </div>
  );
}

/** Where a page sits: Home, then the line, then the try or the issue. Each but the last is a way up. */
export function Crumbs({ trail, here, children }: { trail: { name: string; to: string }[]; here: ReactNode; children?: ReactNode }) {
  return (
    <nav className="crumbs" aria-label="Where this page is">
      <Link to={to.floor()}>Home</Link>
      {trail.map((one) => (
        <Fragment key={one.to}>
          <b aria-hidden="true">›</b>
          <Link to={one.to}>{one.name}</Link>
        </Fragment>
      ))}
      <b aria-hidden="true">›</b>
      <span className="here">{here}</span>
      {children}
    </nav>
  );
}
