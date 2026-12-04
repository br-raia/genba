/**
 * The documents that must say what the code does: every route has its
 * place in `docs/internal-api.md`, and every usage event and every field
 * it may hold is in `docs/telemetry.md`.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HELP } from "../src/cli/args.js";
import { parseLine } from "../src/lines/schema.js";
import { ROUTES } from "../src/server/routes.js";
import { EVENT_KINDS, PAGES } from "../src/shared/telemetry.js";
import { ALLOWED_FIELDS } from "../src/telemetry/telemetry.js";

const doc = (name: string): string => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

describe("the documents", () => {
  it("show every route of the API, once in the list and once with an example", () => {
    const text = doc("docs/internal-api.md");
    const routes = [...ROUTES.map((route) => `${route.method} ${route.path}`), "GET /api/events"];
    for (const route of routes) {
      expect(text, route).toContain(`| \`${route}\` |`);
      expect(text, route).toContain(`### ${route}\n`);
    }
    // And no route that is gone.
    const shown = [...text.matchAll(/^### ((?:GET|POST|PUT|PATCH|DELETE) \S+)$/gm)].map((hit) => hit[1]);
    expect(shown.sort()).toEqual([...routes].sort());
    for (const page of PAGES) expect(text).toContain(`\`${page}\``);
  });

  it("list every usage event and every field it may hold", () => {
    const text = doc("docs/telemetry.md");
    const rows = new Map([...text.matchAll(/^\| `([a-z_.]+)` \| [^|]+ \| ([^|]+) \|$/gm)].map((hit) => [hit[1], hit[2]]));
    for (const kind of EVENT_KINDS) {
      const row = rows.get(kind);
      expect(row, kind).toBeDefined();
      const named = [...(row ?? "").matchAll(/`([a-z_]+)`/g)].map((hit) => hit[1]);
      expect(named.sort(), kind).toEqual([...ALLOWED_FIELDS[kind]].sort());
    }
    for (const off of ["GENBA_TELEMETRY=off", "DO_NOT_TRACK=1"]) expect(text).toContain(off);
  });

  it("say the same in the README as the command does, and link the account of usage events", () => {
    const text = doc("README.md");
    expect(text).toContain(HELP);
    expect(text).toContain("(docs/telemetry.md)");
    expect(text).toContain("GENBA_TELEMETRY=off");
  });

  it("show a line's file in the README that Genba reads without a problem", () => {
    const yaml = /```yaml\n([\s\S]*?)```/.exec(doc("README.md"))?.[1] ?? "";
    const parsed = parseLine(yaml, "issues-to-pull-requests", "lines/issues-to-pull-requests.yaml");
    expect(parsed.problems).toEqual([]);
    expect(parsed.line?.stations.map((station) => station.kind)).toEqual(["agent", "agent", "person"]);
  });

  it("are written plainly: no long dashes and no exclamation marks", () => {
    for (const name of ["README.md", "docs/internal-api.md", "docs/telemetry.md"]) {
      const prose = doc(name).replace(/```[\s\S]*?```/g, "").replace(/!\[/g, "[");
      expect(prose, name).not.toMatch(/[\u2014\u2013!]/);
    }
  });
});
