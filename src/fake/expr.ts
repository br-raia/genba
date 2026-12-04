/**
 * The small language Sensei's definitions use for `when`, `input` and
 * `policy`: `$input.issue.number`, `$build.output.status == "verified"`,
 * `and`, `or`, `not`. The fake Sensei runs real compiled lines, so it needs
 * to read these the way the fact sheet says Sensei does.
 */

type Token = { kind: "path" | "string" | "number" | "word" | "op"; value: string };

function tokens(text: string): Token[] {
  const out: Token[] = [];
  const pattern = /\s*(?:(\$[A-Za-z_][\w.]*)|"([^"]*)"|'([^']*)'|(-?\d+(?:\.\d+)?)|(==|!=|\(|\))|([A-Za-z_]+))/y;
  let at = 0;
  while (at < text.length) {
    if (/^\s*$/.test(text.slice(at))) break;
    pattern.lastIndex = at;
    const hit = pattern.exec(text);
    if (!hit) throw new Error(`cannot read "${text.slice(at, at + 20)}"`);
    at = pattern.lastIndex;
    if (hit[1] !== undefined) out.push({ kind: "path", value: hit[1].slice(1) });
    else if (hit[2] !== undefined) out.push({ kind: "string", value: hit[2] });
    else if (hit[3] !== undefined) out.push({ kind: "string", value: hit[3] });
    else if (hit[4] !== undefined) out.push({ kind: "number", value: hit[4] });
    else if (hit[5] !== undefined) out.push({ kind: "op", value: hit[5] });
    else out.push({ kind: "word", value: hit[6] });
  }
  return out;
}

/** A dotted path into the scope. A missing part reads as null. */
function lookup(path: string, scope: Record<string, unknown>): unknown {
  let value: unknown = scope;
  for (const part of path.split(".")) {
    if (value === null || typeof value !== "object") return null;
    value = Array.isArray(value) ? value[Number(part)] : (value as Record<string, unknown>)[part];
    if (value === undefined) return null;
  }
  return value;
}

class Reader {
  #at = 0;
  constructor(
    private readonly list: Token[],
    private readonly scope: Record<string, unknown>,
    /** The first names paths may start with. Null: anything. */
    private readonly known: Set<string> | null,
  ) {}

  #peek(): Token | undefined {
    return this.list[this.#at];
  }

  #word(value: string): boolean {
    const next = this.#peek();
    if ((next?.kind === "word" || next?.kind === "op") && next.value === value) {
      this.#at++;
      return true;
    }
    return false;
  }

  all(): unknown {
    const value = this.#or();
    if (this.#at < this.list.length) throw new Error(`did not expect "${this.#peek()?.value}"`);
    return value;
  }

  #or(): unknown {
    let left = this.#and();
    while (this.#word("or")) {
      const right = this.#and();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  }

  #and(): unknown {
    let left = this.#not();
    while (this.#word("and")) {
      const right = this.#not();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  }

  #not(): unknown {
    if (this.#word("not")) return !this.#not();
    const left = this.#one();
    if (this.#word("==")) return same(left, this.#one());
    if (this.#word("!=")) return !same(left, this.#one());
    return left;
  }

  #one(): unknown {
    const next = this.#peek();
    if (!next) throw new Error("something is missing at the end");
    this.#at++;
    if (next.kind === "op" && next.value === "(") {
      const inner = this.#or();
      if (!this.#word(")")) throw new Error("a ) is missing");
      return inner;
    }
    if (next.kind === "path") {
      const first = next.value.split(".")[0];
      if (this.known && !this.known.has(first)) throw new Error(`$${first} names no earlier step`);
      return lookup(next.value, this.scope);
    }
    if (next.kind === "string") return next.value;
    if (next.kind === "number") return Number(next.value);
    if (next.value === "true") return true;
    if (next.value === "false") return false;
    if (next.value === "null") return null;
    throw new Error(`did not expect "${next.value}"`);
  }
}

const same = (left: unknown, right: unknown): boolean => JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

export function evaluate(expression: string | boolean, scope: Record<string, unknown>): unknown {
  if (typeof expression === "boolean") return expression;
  return new Reader(tokens(expression), scope, null).all();
}

/** A value of `input` or `policy`: an expression when it starts with `$`, else itself. */
export function resolve(value: unknown, scope: Record<string, unknown>): unknown {
  return typeof value === "string" && value.startsWith("$") ? evaluate(value, scope) : value;
}

/** Why an expression cannot be saved, or null when it can. `known` is `input` and the earlier steps. */
export function whyNot(expression: unknown, known: Set<string>): string | null {
  if (typeof expression === "boolean") return null;
  if (typeof expression !== "string") return "an expression must be text";
  try {
    new Reader(tokens(expression), {}, known).all();
    return null;
  } catch (thrown) {
    return (thrown as Error).message;
  }
}
