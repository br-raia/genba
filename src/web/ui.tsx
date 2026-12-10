/**
 * The small parts every page uses: a dialog, a help mark, a row of tabs,
 * the sentence for a problem, the pager of a list.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ApiProblem } from "./api.js";
import { Link, useMay } from "./ctx.js";
import { Glyph } from "./draw.js";
import { closesDialog } from "./lib/keys.js";
import { waysOut } from "./lib/work.js";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A dialog: solid white, its title at the top, its buttons always in view
 * at the bottom. Escape closes it, and the Tab key stays inside it.
 */
export function Dialog({
  title,
  onClose,
  children,
  buttons,
  wide = false,
  name,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
  buttons: ReactNode;
  wide?: boolean;
  /** For a test or a picture to find it by. */
  name?: string;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const heading = useId();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // The button a dialog opens on may not be ready yet, while Sensei is asked. The dialog itself is focused then, so Escape still closes it.
    const wanted = box.current?.querySelector<HTMLElement>("[data-first]");
    const first = wanted ? (wanted.matches(":disabled") ? null : wanted) : box.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? box.current)?.focus();
    return () => before?.focus?.();
  }, []);
  return (
    <div className="veil" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        className={`dialog${wide ? " wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={heading}
        data-dialog={name}
        tabIndex={-1}
        ref={box}
        onKeyDown={(event) => {
          if (closesDialog(event)) {
            event.stopPropagation();
            onClose();
            return;
          }
          if (event.key !== "Tab" || !box.current) return;
          const all = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
          if (all.length === 0) return;
          const first = all[0];
          const last = all[all.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }}
      >
        <header className="dialog-head">
          <h2 id={heading}>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Glyph name="x" />
          </button>
        </header>
        <div className="dialog-body">{children}</div>
        <footer className="dialog-foot">{buttons}</footer>
      </div>
    </div>
  );
}

/** A small mark that holds an explanation, so the page stays short. */
export function Help({ children, label = "What is this?" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrap = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent): void => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  return (
    <span className="help" ref={wrap}>
      <button
        type="button"
        className="help-mark"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      >
        ?
      </button>
      {open && (
        <span className="help-text" id={id} role="note">
          {children}
        </span>
      )}
    </span>
  );
}

/** A row of tabs that are links, so each has an address. */
export function Seg({ tabs, on, label }: { tabs: { id: string; name: string; to: string }[]; on: string; label: string }) {
  return (
    <nav className="seg" aria-label={label}>
      {tabs.map((tab) => (
        <Link key={tab.id} to={tab.to} className={tab.id === on ? "on" : undefined} aria-current={tab.id === on ? "page" : undefined}>
          {tab.name}
        </Link>
      ))}
    </nav>
  );
}

/** A row of choices that are buttons: the one that is on is pressed. */
export function Chips<T extends string>({ choices, on, pick, label }: { choices: { id: T; name: string }[]; on: T; pick(id: T): void; label: string }) {
  return (
    <div className="pick" role="group" aria-label={label}>
      {choices.map((choice) => (
        <button key={choice.id} type="button" className={`chipp${choice.id === on ? " on" : ""}`} aria-pressed={choice.id === on} onClick={() => pick(choice.id)}>
          {choice.name}
        </button>
      ))}
    </div>
  );
}

/**
 * What the engine said when it said no, as it said it. With `seen` the
 * sentence is brought into the window when it is said: it stands under the
 * buttons that were just pressed, and those can be the last thing in view.
 */
export function ProblemLine({ problem, retry, seen = false }: { problem: ApiProblem | null; retry?: () => void; seen?: boolean }) {
  const line = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    // Only as far as it takes, and not at all when the sentence is in view already.
    if (seen && problem) line.current?.scrollIntoView?.({ block: "nearest" });
  }, [seen, problem]);
  if (!problem) return null;
  return (
    <p className="problem" role="alert" ref={line}>
      <Glyph name="warn" />
      <span>{problem.message}</span>
      {retry && (
        <button type="button" className="lnk" onClick={retry}>
          Try again
        </button>
      )}
    </p>
  );
}

/** A page that could not be read: one sentence, and a way to try again. */
export function PageProblem({ problem, retry, back = null }: { problem: ApiProblem; retry(): void; back?: { label: string; to: string } | null }) {
  return (
    <div className="card empty" role="alert" data-problem={problem.code}>
      <p className="qq">{problem.message}</p>
      <div className="row-btns">
        {waysOut(problem.code, back).map((way) =>
          way.do === "retry" ? (
            <button key={way.label} type="button" className="btn" data-do="retry" onClick={retry}>
              {way.label}
            </button>
          ) : (
            <Link key={way.label} className="btn" to={way.to} data-do={way.to === "/" ? "home" : "back"}>
              {way.label}
            </Link>
          ),
        )}
      </div>
    </div>
  );
}

/** A quiet place holder while the first answer is on its way. */
export function Loading({ what = "Reading" }: { what?: string }) {
  return (
    <p className="loading" role="status">
      {what}...
    </p>
  );
}

/** Moves through the pages of a list. */
export function Pager({ from, shown, total, back, next, unit }: { from: number; shown: number; total: number | null; back: (() => void) | null; next: (() => void) | null; unit: string }) {
  if (!back && !next) {
    return total !== null && total > 0 ? <p className="pager mute">{`${total} ${unit}`}</p> : null;
  }
  return (
    <div className="pager">
      <span className="mute">{shown > 0 ? `${from + 1} to ${from + shown}${total !== null ? ` of ${total}` : ""}` : `No ${unit}`}</span>
      <button type="button" className="btn small" disabled={!back} onClick={() => back?.()}>
        <Glyph name="back" s={14} /> Back
      </button>
      <button type="button" className="btn small" disabled={!next} onClick={() => next?.()}>
        Next <Glyph name="next" s={14} />
      </button>
    </div>
  );
}

/** A switch: on or off, with its name read out. */
export function Switch({ on, change, label, disabled = false }: { on: boolean; change(on: boolean): void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`tg${on ? " on" : ""}`} disabled={disabled} onClick={() => change(!on)}>
      <i />
    </button>
  );
}

/** Where an action is not the person's to take: one quiet sentence that says who can. */
export function Cannot({ words, needs }: { words: string; needs: "answer" | "change" }) {
  if (!words) return null;
  return (
    <p className="lacks cannot" data-cannot={needs}>
      <Glyph name="lock" c="var(--mute)" />
      <span>{words}</span>
    </p>
  );
}

/**
 * Stands where an action would be when it is not this person's: who can do
 * it. With `text`, also where a line's text cannot be changed here because
 * the lines are kept in a repository.
 */
export function Unable({ needs, text = false }: { needs: "answer" | "change"; text?: boolean }) {
  const may = useMay();
  if (!may[needs]) return <Cannot words={may.cannot(needs)} needs={needs} />;
  if (!text || !may.keptIn) return null;
  return (
    <p className="lacks" data-kept-in>
      <Glyph name="lock" c="var(--mute)" />
      <span>The lines are kept in {may.keptIn}. Change one with a pull request there.</span>
    </p>
  );
}

/** One ability this Sensei lacks, said where it matters. */
export function Lacks({ sentence }: { sentence: string | null }) {
  if (!sentence) return null;
  return (
    <p className="lacks">
      <Glyph name="q" c="var(--mute)" />
      <span>{sentence}</span>
    </p>
  );
}
