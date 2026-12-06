/**
 * A line drafted from a sentence, at the top of Start. The person types
 * one sentence, Sensei reads it in one small run, and what Genba could
 * check of the answer fills in the steps below. The draft is drawn as a
 * line, each part the sentence filled in is marked, and every part can be
 * changed here. Nothing is saved until the line is tried or turned on.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { DraftPart, DraftsView, DraftView, Shape, SourceView } from "../../shared/api.js";
import { DRAFT_PARTS } from "../../shared/draft.js";
import type { Limits } from "../../shared/lines.js";
import { LEVEL_WORDS } from "../../shared/rules.js";
import type { ApiProblem } from "../api.js";
import { useWidth } from "../ctx.js";
import { C, Glyph, LinePicture } from "../draw.js";
import { draftCost, money } from "../lib/format.js";
import { draftedSays, draftHasRepo, draftStations, limitTyped } from "../lib/draft.js";
import { laneLayout } from "../lib/layout.js";
import { Help, Lacks, ProblemLine } from "../ui.js";

/** The line as it stands now: what the draft filled in, with what the person changed since. */
export interface Drafted {
  shapes: readonly Shape[];
  shape: Shape;
  /** Null: this Sensei does not list its repositories, and one is typed. */
  sources: readonly SourceView[] | null;
  source: SourceView | null;
  repoTyped: string;
  label: string;
  labels: readonly string[];
  /** Null on one machine, where the line asks whoever sits at it. */
  people: readonly { id: string; name: string }[] | null;
  asks: string | null;
  level: "proposes" | "asks" | null;
  limits: Limits;
  /** The parts the sentence filled in and the person has not changed since. */
  marked: ReadonlySet<DraftPart>;
  notes: readonly { part: DraftPart; sentence: string }[];
  /** The name of the line made from the draft, once one was. */
  saved: string | null;
  change(part: DraftPart, to: Partial<{ source: string; repoTyped: string; label: string; shape: string; asks: string | null; level: "proposes" | "asks"; limits: Limits }>): void;
}

const EXAMPLE = "Fix issues labelled bug in acme/app and ask a person before a pull request is opened";

/** A limit a person types. What is typed stays as typed until it is a number that fits. */
function Amount({ value, most, least, word, whole = false, change }: { value: number | null; most: number | null; least: number; word: string; whole?: boolean; change(to: number): void }) {
  const [typed, setTyped] = useState(value === null ? "" : String(value));
  useEffect(() => setTyped(value === null ? "" : String(value)), [value]);
  return (
    <label className="amt">
      <input
        className="input"
        inputMode="decimal"
        value={typed}
        aria-label={word}
        onChange={(event) => {
          setTyped(event.target.value);
          const read = limitTyped(event.target.value, least, most, whole);
          if (read !== null) change(read);
        }}
        onBlur={() => setTyped(value === null ? "" : String(value))}
      />
      <span>{word}</span>
    </label>
  );
}

function Part({ id, line, children }: { id: DraftPart; line: Drafted; children: ReactNode }) {
  const word = DRAFT_PARTS.find((one) => one.id === id)?.word ?? id;
  const notes = line.notes.filter((note) => note.part === id);
  const marked = line.marked.has(id);
  return (
    <div className={`part${notes.length > 0 ? " noted" : ""}`} data-part={id} data-from={marked ? "sentence" : undefined}>
      <span className="pw">
        {word}
        {marked && <i className="from" role="img" aria-label="from your sentence" />}
      </span>
      {children}
      {notes.map((note) => (
        <em key={note.sentence} data-note>
          {note.sentence}
        </em>
      ))}
    </div>
  );
}

/** The drafted line as a picture, and its parts as fields. */
function DraftedLine({ line }: { line: Drafted }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { shape } = line;
  const asked = line.people?.find((one) => one.id === line.asks)?.name ?? null;
  const stations = useMemo(() => draftStations(shape, asked), [shape, asked]);
  const layout = useMemo(() => (width > 0 ? laneLayout(width, stations.length, 34) : null), [width, stations.length]);
  const label = line.label.trim();
  const repo = line.source?.where ?? line.repoTyped.trim();
  const starts = shape.limits;
  return (
    <>
      <div className="say-pic" ref={ref} data-draft-line>
        {layout && (
          <LinePicture
            layout={layout}
            source={{ kind: label ? "github" : "hand", text: label ? `label ${label}` : "by hand", label: label || null, waiting: null }}
            stations={stations}
            atOnce={line.limits.at_once}
            out={0}
            outWord="out"
            off
            label={`The drafted line: ${repo || "no repository yet"}, ${label ? `starts from the label ${label}` : "starts by hand"}, ${shape.stations.map((station) => station.name).join(", ")}.`}
          />
        )}
      </div>
      <div className="parts">
        <Part id="repo" line={line}>
          {line.sources === null ? (
            <input className="input" value={line.repoTyped} placeholder="acme/app" aria-label="Repository, as owner/name" onChange={(event) => line.change("repo", { repoTyped: event.target.value })} />
          ) : (
            <select className="input" value={line.source?.id ?? ""} aria-label="Repository" onChange={(event) => line.change("repo", { source: event.target.value })}>
              {!line.source && <option value="">Pick a repository</option>}
              {line.sources
                .filter((one) => one.can.start)
                .map((one) => (
                  <option key={one.id} value={one.id}>
                    {one.where}
                  </option>
                ))}
            </select>
          )}
        </Part>
        <Part id="starts" line={line}>
          <input className="input" list="start-labels" value={line.label} placeholder="no label: by hand" aria-label="The label that starts it" onChange={(event) => line.change("starts", { label: event.target.value })} />
        </Part>
        <Part id="does" line={line}>
          <select className="input" value={shape.id} aria-label="What the line does" onChange={(event) => line.change("does", { shape: event.target.value })}>
            {line.shapes.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        </Part>
        <Part id="asks" line={line}>
          {line.people === null ? (
            <select className="input" disabled aria-label="Who is asked">
              <option>You, on this machine</option>
            </select>
          ) : (
            <select className="input" value={line.asks ?? ""} aria-label="Who is asked" onChange={(event) => line.change("asks", { asks: event.target.value || null })}>
              <option value="">Nobody by name</option>
              {line.people.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </select>
          )}
        </Part>
        <Part id="may" line={line}>
          {line.level === null ? (
            <select className="input" disabled aria-label="What it may do">
              <option>Changes nothing</option>
            </select>
          ) : (
            <select className="input" value={line.level} aria-label="What it may do" onChange={(event) => line.change("may", { level: event.target.value === "asks" ? "asks" : "proposes" })}>
              <option value="proposes">{LEVEL_WORDS.proposes.name}</option>
              <option value="asks">{LEVEL_WORDS.asks.name}</option>
            </select>
          )}
        </Part>
        <Part id="limits" line={line}>
          <div className="amts">
            <Amount value={line.limits.at_once} least={1} most={starts.at_once} word="at once" whole change={(to) => line.change("limits", { limits: { ...line.limits, at_once: to } })} />
            <Amount value={line.limits.a_day} least={0.01} most={starts.a_day} word="$ a day" change={(to) => line.change("limits", { limits: { ...line.limits, a_day: to } })} />
            <Amount value={line.limits.an_item} least={0.01} most={starts.an_item} word="$ an issue" change={(to) => line.change("limits", { limits: { ...line.limits, an_item: to } })} />
          </div>
        </Part>
      </div>
    </>
  );
}

export function DraftCard({
  about,
  typed,
  setTyped,
  busy,
  problem,
  draft,
  line,
  onDraft,
  onDrop,
}: {
  about: DraftsView | undefined;
  typed: string;
  setTyped(text: string): void;
  busy: boolean;
  problem: ApiProblem | null;
  draft: DraftView | null;
  line: Drafted | null;
  onDraft(): void;
  onDrop(): void;
}) {
  const can = about?.can !== false;
  const working = busy || draft?.state === "working";
  return (
    <section className="card saying" aria-label="A line from a sentence" data-draft={draft?.state ?? "none"}>
      <h3>
        Say it in a sentence
        <Help>
          Sensei reads the sentence in one small run on your key and stops at {money(about?.at_most_usd ?? 0.25)}. Genba checks what comes back against the repositories and people it has. Nothing is saved until you try the line or turn it on.
        </Help>
        {line && line.marked.size > 0 && (
          <span className="say-key">
            <i className="from" aria-hidden="true" /> from your sentence
          </span>
        )}
      </h3>
      <div className="say-row">
        <textarea
          className="input"
          rows={2}
          value={typed}
          disabled={!can || working}
          placeholder={EXAMPLE}
          aria-label="What the line should do, in one sentence"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (can && !working && typed.trim()) onDraft();
            }
          }}
        />
        <div className="say-do">
          <button type="button" className="btn" data-do="draft" disabled={!can || working || !typed.trim()} onClick={onDraft}>
            <Glyph name="say" s={14} /> Draft the line
          </button>
          {can && (
            <span className="mute small" data-cost>
              <Glyph name="coin" s={13} c={C.mute} /> Stops at {money(about?.at_most_usd ?? 0.25)}
            </span>
          )}
        </div>
      </div>
      {!can && <Lacks sentence={about?.sentence ?? null} />}
      <ProblemLine problem={problem} />
      {draft?.state === "working" && (
        <p className="say-state" role="status" data-state="working">
          <span className="spin say-turn">
            <Glyph name="loop" c={C.work} />
          </span>
          {draft.sentence}
        </p>
      )}
      {draft?.state === "failed" && (
        <p className="problem" role="alert" data-state="failed">
          <Glyph name="warn" />
          <span>
            {draft.sentence}
            {draftCost(draft) && <span data-cost> The draft cost {money(draftCost(draft) as number)}.</span>}
          </span>
        </p>
      )}
      {draft?.state === "refused" && (
        <p className="say-state" role="status" data-state="refused">
          <Glyph name="q" c={C.ask} /> {draft.sentence}
          {draftCost(draft) && (
            <span className="mute" data-cost>
              The draft cost {money(draftCost(draft) as number)}.
            </span>
          )}
        </p>
      )}
      {draft?.state === "drafted" && line && <DraftedState draft={draft} line={line} onDrop={onDrop} />}
    </section>
  );
}


function DraftedState({ draft, line, onDrop }: { draft: DraftView; line: Drafted; onDrop(): void }) {
  const says = draftedSays(draftHasRepo(line.sources, line.source, line.repoTyped), line.notes.length, line.saved);
  return (
    <>
      <p className="say-state" role="status" data-state="drafted">
        {says.look ? <Glyph name="q" c={C.ask} /> : <Glyph name="check" c={C.done} w={2.2} />}
        <span>{says.sentence}</span>
        {draft.cost_usd !== null && <span className="mute">The draft cost {money(draft.cost_usd)}.</span>}
        {line.saved === null && (
          <button type="button" className="lnk" data-do="drop" onClick={onDrop}>
            Drop the draft
          </button>
        )}
      </p>
      <DraftedLine line={line} />
    </>
  );
}
