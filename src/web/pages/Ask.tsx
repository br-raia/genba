/**
 * Handing a waiting item's question to someone else: the second action
 * beside the answers, and its dialog. The people are read when the dialog
 * opens, not before and not while it stays open.
 */
import { useEffect, useRef, useState } from "react";
import type { AskDone, AskOptions, AskPerson, WaitsFor } from "../../shared/api.js";
import { cleanNote, findPeople, NOTE_MAX, noteLength, SEARCH_ABOVE } from "../../shared/ask.js";
import { useAct, useApp, useMay, useRead } from "../ctx.js";
import { askedLine, count, noteCount } from "../lib/format.js";
import { Dialog, Help, Loading, ProblemLine } from "../ui.js";

const enc = encodeURIComponent;

/** Refusals after which asking again cannot work: the dialog offers only to close. */
const OVER = new Set(["not_waiting", "no_ask", "not_found", "sensei_run_not_found"]);

/** The small word beside a person in the list. */
function mark(person: AskPerson, handed: boolean): { word: string; tone: "ask" | "idle" } | null {
  if (person.asked_now) return { word: person.you ? "it waits for you" : handed ? "asked now" : "it waits for them", tone: "ask" };
  return person.you ? { word: "you", tone: "idle" } : null;
}

export function AskDialog({ id, name, onClose }: { id: string; name: string; onClose(): void }) {
  const { say } = useApp();
  const path = `/api/items/${enc(id)}/ask`;
  // No topic: the people are read once, when the dialog opens, and again only after Sensei said no.
  const options = useRead<AskOptions>(path, []);
  const act = useAct();
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const found = options.data;
  const shown = found ? findPeople(found.people, typed) : [];
  const chosen = found?.people.find((person) => person.id === picked && !person.asked_now) ?? null;
  const length = noteLength(note);
  const problem = act.problem ?? options.problem;
  // Sensei says "not waiting" also for a wait it has not written down yet. The reading made right after says which it is:
  // while the item still waits, the person can ask again from here.
  const final = (code: string | undefined): boolean => code !== undefined && OVER.has(code);
  const over = final(options.problem?.code) || (final(act.problem?.code) && act.problem?.code !== "not_waiting");
  const full = found !== undefined && found.left === 0;
  const others = found ? found.people.filter((person) => !person.asked_now).length : 0;
  const form = useRef<HTMLFormElement | null>(null);
  const listed = found !== undefined;

  // The list arrives after the dialog opened: the search box, or the first person who can be picked, then has the keys.
  useEffect(() => {
    if (!listed) return;
    (form.current?.querySelector<HTMLElement>("[data-first]") ?? form.current?.querySelector<HTMLElement>("input[type=radio]:not([disabled])"))?.focus();
  }, [listed]);

  // A Sensei that cannot hand a question on: the action goes away from every page, and this dialog with it.
  // The sentence is said where it stays in view.
  const gone = problem?.code === "no_ask" ? problem.message : null;
  useEffect(() => {
    if (gone === null) return;
    say(gone, "bad");
    onClose();
  }, [gone, say, onClose]);

  const send = async (): Promise<void> => {
    if (!chosen || act.busy) return;
    const done = await act.run<AskDone>("POST", path, cleanNote(note) ? { person: chosen.id, note } : { person: chosen.id });
    // Sensei said no: the list may be old, so it is read again.
    if (!done) return options.reload();
    say(done.sentence);
    onClose();
  };

  return (
    <Dialog
      title={`Ask someone about ${name}`}
      name="ask"
      onClose={onClose}
      buttons={
        over || full || (found !== undefined && others === 0) ? (
          <button type="button" className="btn primary" data-first onClick={onClose}>
            Close
          </button>
        ) : (
          <>
            <span className="note">You can still answer it yourself.</span>
            <button type="button" className="btn" onClick={onClose}>
              Not now
            </button>
            <button type="submit" form="ask-form" className="btn primary" data-do="ask-yes" disabled={!chosen || act.busy || length > NOTE_MAX}>
              <span className="cutname">{chosen ? `Ask ${chosen.label}` : "Ask"}</span>
            </button>
          </>
        )
      }
    >
      {!found && options.loading && <Loading what="Reading who can be asked" />}
      {found && (
        <form
          id="ask-form"
          className="ask"
          ref={form}
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <p className="say" data-ask-now>
            {found.sentence}
          </p>
          {!over && !full && others > 0 && (
            <>
              <div className="field">
                <span className="field-head">
                  <span id="ask-who">Who to ask</span>
                  <Help label="Who is in this list?">
                    Only people who can answer a line's questions on Sensei are listed.
                    {found.cannot_answer > 0 ? ` ${count(found.cannot_answer, "person", "people")} on this account cannot.` : ""}
                  </Help>
                  {typed.trim() !== "" && <em className="mute">{`${shown.length} of ${found.people.length}`}</em>}
                </span>
                {found.people.length > SEARCH_ABOVE && (
                  <input data-first type="search" aria-label="Find a person by name" placeholder="Find a person by name" value={typed} onChange={(event) => setTyped(event.target.value)} />
                )}
                <ul className="people" role="radiogroup" aria-labelledby="ask-who">
                  {shown.map((person) => {
                    const word = mark(person, found.handed > 0);
                    return (
                      <li key={person.id}>
                        <label className={`${person.asked_now ? "off" : ""}${chosen?.id === person.id ? " on" : ""}`} data-person={person.id}>
                          <input type="radio" name="ask-person" checked={chosen?.id === person.id} disabled={person.asked_now} onChange={() => setPicked(person.id)} />
                          <span className="nm" title={person.label}>
                            {person.label}
                          </span>
                          {person.mark && (
                            <code className="mono" title="The end of this person's id on Sensei">
                              {person.mark}
                            </code>
                          )}
                          {word && <span className={`pill ${word.tone}`}>{word.word}</span>}
                        </label>
                      </li>
                    );
                  })}
                  {shown.length === 0 && <li className="none">Nobody of that name can be asked.</li>}
                </ul>
                {found.see_only > 0 && (
                  <p className="mute small" data-see-only>
                    {count(found.see_only, "person", "people")} set to see only here {found.see_only === 1 ? "is" : "are"} left out.
                  </p>
                )}
                {found.truncated && (
                  <p className="mute small" data-truncated>
                    This list is not whole. Sensei lists the first {found.people.length + found.cannot_answer + found.see_only} people of the account.
                  </p>
                )}
              </div>
              <label className="field">
                <span className="field-head">
                  <span>A note for them, if you want one</span>
                  <em className={length > NOTE_MAX ? "bad" : "mute"} data-note-count>
                    {noteCount(length, NOTE_MAX)}
                  </em>
                </span>
                <textarea rows={3} value={note} placeholder="What should they look at?" aria-invalid={length > NOTE_MAX} onChange={(event) => setNote(event.target.value)} />
              </label>
            </>
          )}
        </form>
      )}
      <ProblemLine problem={problem} retry={!found && !over ? options.reload : undefined} />
    </Dialog>
  );
}

/** "Ask someone": a second action, plainer than the answers, that opens the dialog. */
export function AskButton({ id, name, className = "lnk" }: { id: string; name: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} data-do="ask" onClick={() => setOpen(true)}>
        Ask someone
      </button>
      {open && <AskDialog id={id} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

/** That the question was handed on, and when. Nothing when nobody handed it on. */
export function AskedLine({ waits }: { waits: WaitsFor | null | undefined }) {
  const { now } = useApp();
  const may = useMay();
  const line = askedLine(waits, now);
  if (!line) return null;
  return (
    <p className="why asked" data-asked>
      {line}
      {waits && !waits.you && may.answer ? " You can still answer it." : ""}
    </p>
  );
}
