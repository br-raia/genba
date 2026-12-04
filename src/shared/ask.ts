/**
 * Handing a waiting item's question to someone else: the numbers and the
 * cleaning of a note that the page, the engine and the fake Sensei share,
 * so the count a person sees is the count Sensei checks.
 */

/** A note is at most this many characters, after cleaning. */
export const NOTE_MAX = 500;

/** How often one wait can be handed on. Sensei refuses the sixth. */
export const ASK_CAP = 5;

/** In a picker, a search box is shown when there are more people than this. */
export const SEARCH_ABOVE = 8;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPersonId(text: unknown): text is string {
  return typeof text === "string" && UUID.test(text);
}

/**
 * A note as Sensei keeps it: a NUL and half of a surrogate pair are
 * replaced, and whitespace is collapsed. An empty note is no note.
 */
export function cleanNote(text: string): string {
  let whole = "";
  for (let at = 0; at < text.length; at++) {
    const unit = text.charCodeAt(at);
    const high = unit >= 0xd800 && unit <= 0xdbff;
    const low = unit >= 0xdc00 && unit <= 0xdfff;
    const next = text.charCodeAt(at + 1);
    if (high && next >= 0xdc00 && next <= 0xdfff) {
      whole += text[at] + text[at + 1];
      at += 1;
    } else whole += unit === 0 || high || low ? "\uFFFD" : text[at];
  }
  return whole.replace(/\s+/g, " ").trim();
}

/** How many characters a note has: a letter outside the basic plane counts once. */
export function noteLength(text: string): number {
  return [...cleanNote(text)].length;
}

/**
 * The people a search finds: every word typed is somewhere in the name,
 * whatever the case. The piece of the id beside a name counts too, so two
 * people of one name can be told apart by typing it.
 */
export function findPeople<P extends { label: string; mark: string | null }>(people: P[], typed: string): P[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return people;
  return people.filter((person) => {
    const text = `${person.label} ${person.mark ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
