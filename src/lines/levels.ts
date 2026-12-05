/**
 * What a line may do by itself, read from its file and written back to it.
 * There is no key for the level: it is what `may`, the person stations and
 * `draft` already say. `docs/stage-3.md` has the table, and
 * `docs/merging.md` the top step.
 *
 * Nothing here calls Sensei or writes a file.
 */
import { isMap, isSeq, parseDocument, type YAMLMap } from "yaml";
import type { AgentStation, Line } from "../shared/lines.js";
import type { Level } from "../shared/rules.js";
import { stationIdFrom } from "./names.js";

/** The stations of a line that change the repository. */
function changing(line: Line): AgentStation[] {
  return line.stations.filter((station): station is AgentStation => station.kind === "agent" && station.changes_repo);
}

/** The level a line's file says. Null for a line that changes no repository: there is nothing to allow. */
export function levelOf(line: Line | null | undefined): Level | null {
  if (!line) return null;
  const changes = changing(line);
  if (changes.length === 0) return null;
  if (line.may === "propose_only") return "proposes";
  // The top step is what `may` says alone: the pull request opens as the stations say, and its merge is offered.
  if (line.may === "merge") return "merge";
  if (line.stations.some((station) => station.kind === "person")) return "asks";
  return changes[0].draft ? "draft" : "opens";
}

/** The level a line that may merge falls to when its merges are no longer offered: what the rest of its file says. */
export function levelBelowMerge(line: Line | null | undefined): Level | null {
  return line ? levelOf({ ...line, may: line.may === "merge" ? "open_pull_requests" : line.may }) : null;
}

/**
 * The text of a line's file at another level. Only what the level is made
 * of changes: `may`, the person stations, and `draft` of the first station
 * that changes the repository. Comments and everything else stay. For the
 * top step only `may` changes.
 */
export function levelText(text: string, to: Level): string {
  const doc = parseDocument(text);
  const stations = doc.get("stations");
  if (!isSeq(stations)) return text;
  const maps = stations.items.filter((item): item is YAMLMap => isMap(item));
  const isPerson = (station: YAMLMap): boolean => station.get("person") === true;
  const changes = maps.filter((station) => station.get("changes_repo") === true && !isPerson(station));
  if (changes.length === 0) return text;

  doc.set("may", to === "proposes" ? "propose_only" : to === "merge" ? "merge" : "open_pull_requests");
  // The top step changes one word: the stations stay as they are.
  if (to === "merge") return doc.toString({ lineWidth: 0 });
  if (to === "draft" || to === "opens") {
    stations.items = stations.items.filter((item) => !(isMap(item) && isPerson(item)));
    changes[0].set("draft", to === "draft");
  }
  if (to === "asks" && !maps.some(isPerson)) {
    // A person looks at the change of the last station that makes one, before it is pushed.
    const ids = new Set(maps.map((station) => String(station.get("id") ?? stationIdFrom(String(station.get("name") ?? "")))));
    let name = "Review";
    for (let n = 2; ids.has(stationIdFrom(name)); n++) name = `Review ${n}`;
    const after = stations.items.indexOf(changes[changes.length - 1]);
    stations.items.splice(after + 1, 0, doc.createNode({ name, person: true }));
  }
  return doc.toString({ lineWidth: 0 });
}
