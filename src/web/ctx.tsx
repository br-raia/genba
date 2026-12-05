/**
 * What every page shares: who is signed in, which page is open, the one
 * stream of changes, and how to read from and write to the engine.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import type { Ability, AbilityId, Session } from "../shared/api.js";
import { mayDo, type PersonLevel } from "../shared/team.js";
import { ApiProblem, read, UNREACHABLE, write } from "./api.js";
import type { Route } from "./lib/route.js";
import { Latest, type Readers } from "./lib/stream.js";

export interface AppState {
  session: Session;
  abilities: Ability[];
  route: Route;
  /** The time, for "38 min ago". It moves on twice a minute. */
  now: number;
  go(to: string, how?: { replace?: boolean }): void;
  /** Says one sentence at the bottom of the page for a few seconds. */
  say(text: string, tone?: "ok" | "bad"): void;
  /** Notes that an error was shown: its code, never its sentence. */
  sawError(code: string): void;
  readers: Readers;
  /** Asks the shell to do something by name: the palette and the pages share these. */
  ask(what: "stop_all" | "palette"): void;
}

const Ctx = createContext<AppState | null>(null);
export const AppProvider = Ctx.Provider;

export function useApp(): AppState {
  const app = useContext(Ctx);
  if (!app) throw new Error("The page is outside the app.");
  return app;
}

/** The sentence for an ability this Sensei lacks, or null when it has it or Genba does not know yet. */
export function useLacks(id: AbilityId): string | null {
  const { abilities } = useApp();
  const ability = abilities.find((one) => one.id === id);
  return ability && ability.have === false && ability.sentence ? ability.sentence : null;
}

/** What the person looking may do. On one machine everything is theirs. */
export interface May {
  /** True: Genba runs on a server, and people sign in. */
  server: boolean;
  /** Null on one machine. */
  level: PersonLevel | null;
  answer: boolean;
  change: boolean;
  /** Who can, in one sentence, for where an action is not shown. */
  cannot(needs: "answer" | "change"): string;
  /** Set when the lines are kept in a repository: its address. Their text is not changed here. */
  keptIn: string | null;
  /** True: this person makes lines and changes their text here. False for a level below, and when the lines are kept in a repository. */
  writes: boolean;
}

export function useMay(): May {
  const { session } = useApp();
  return useMemo(() => {
    const server = session.server;
    const level = server?.viewer?.level ?? null;
    return {
      server: server !== undefined,
      level,
      answer: level === null || mayDo(level, "answer"),
      change: level === null || mayDo(level, "change"),
      cannot: (needs) => server?.cannot[needs] ?? "",
      keptIn: server?.lines_kept_in ?? null,
      writes: (level === null || mayDo(level, "change")) && !server?.lines_kept_in,
    };
  }, [session.server]);
}

export interface Read<T> {
  data: T | undefined;
  problem: ApiProblem | null;
  /** True until the first answer. */
  loading: boolean;
  reload(): void;
}

const OWN_PROBLEM = "Genba had a problem of its own. Try again.";

/**
 * Reads a path, and reads it again when one of `topics` changes. What was
 * shown stays while the new answer is on its way. A null path reads nothing.
 */
export function useRead<T>(path: string | null, topics: readonly string[]): Read<T> {
  const { readers, sawError } = useApp();
  const [state, setState] = useState<{ path: string | null; data: T | undefined; problem: ApiProblem | null }>({ path, data: undefined, problem: null });
  const latest = useRef(new Latest());
  const key = topics.join(" ");

  const load = useCallback(() => {
    if (path === null) return;
    const ticket = latest.current.ask();
    read<T>(path).then(
      (data) => {
        if (latest.current.takes(ticket)) setState({ path, data, problem: null });
      },
      (thrown: unknown) => {
        if (!latest.current.takes(ticket)) return;
        const problem = thrown instanceof ApiProblem ? thrown : new ApiProblem("genba_problem", OWN_PROBLEM);
        sawError(problem.code);
        setState((before) => ({ path, data: before.path === path ? before.data : undefined, problem }));
      },
    );
  }, [path, sawError]);

  useEffect(() => {
    latest.current = new Latest();
    load();
    return readers.add(key ? key.split(" ") : [], load);
  }, [load, readers, key]);

  // An answer for another path is not this one's.
  const mine = state.path === path;
  return {
    data: mine ? state.data : undefined,
    problem: mine ? state.problem : null,
    loading: path !== null && (!mine || (state.data === undefined && state.problem === null)),
    reload: load,
  };
}

type Method = "POST" | "PUT" | "PATCH" | "DELETE";

export interface Act {
  busy: boolean;
  problem: ApiProblem | null;
  /** Runs a write. Returns its answer, or undefined when the engine said no (the problem is then set). */
  run<T>(method: Method, path: string, body?: unknown): Promise<T | undefined>;
  clear(): void;
}

/** One action of a page: it is busy while it runs, and keeps the problem when the engine says no. */
export function useAct(): Act {
  const { sawError } = useApp();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const run = useCallback(
    async <T,>(method: Method, path: string, body?: unknown): Promise<T | undefined> => {
      setBusy(true);
      setProblem(null);
      try {
        return await write<T>(method, path, body);
      } catch (thrown) {
        const found = thrown instanceof ApiProblem ? thrown : new ApiProblem("genba_problem", OWN_PROBLEM);
        sawError(found.code);
        setProblem(found);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [sawError],
  );
  const clear = useCallback(() => setProblem(null), []);
  return useMemo(() => ({ busy, problem, run, clear }), [busy, problem, run, clear]);
}

/** Tells the engine which error code was shown. The engine being gone is not told: nobody is there. */
export function reportError(code: string): void {
  if (code === UNREACHABLE) return;
  write("POST", "/api/telemetry/seen", { error: code }).catch(() => undefined);
}

interface Click {
  preventDefault(): void;
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** True when a click on a link should be left to the browser: a new tab, a new window. */
const leftToBrowser = (event: Click): boolean => event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/** A link to one of Genba's own pages: a real link, opened without loading the page again. */
export function Link({ to, children, onClick, ...rest }: { to: string; children?: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  const { go } = useApp();
  return (
    <a
      {...rest}
      href={to}
      onClick={(event) => {
        onClick?.(event);
        if (leftToBrowser(event)) return;
        event.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

/** The same for a link drawn inside a picture: `<a href={to} onClick={open(to)}>`. */
export function useOpen(): (to: string) => (event: Click) => void {
  const { go } = useApp();
  return useCallback(
    (to: string) => (event: Click) => {
      if (leftToBrowser(event)) return;
      event.preventDefault();
      go(to);
    },
    [go],
  );
}

/**
 * The width of an element, kept as the window changes, so a picture can be
 * drawn to fit. The ref is a function, so it also works for an element that
 * appears after the first draw.
 */
export function useWidth<T extends HTMLElement>(): [(element: T | null) => void, number] {
  const [element, setElement] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!element) return;
    const measure = (): void => setWidth(Math.floor(element.clientWidth));
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [element]);
  return [setElement, width];
}
