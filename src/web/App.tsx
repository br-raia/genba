/**
 * The whole of Genba in the browser: it reads who is signed in, listens to
 * the one stream of changes, and shows the page the address names.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AbilitiesResponse, Ability, Session } from "../shared/api.js";
import { ApiProblem, listen, read, readSession, SESSION_ENDED, write } from "./api.js";
import { AppProvider, reportError, useMay, type AppState } from "./ctx.js";
import { Frame, type Toast } from "./frame.js";
import { parse, pageName, title, type Route } from "./lib/route.js";
import { FIRST_LINK, linkAfter, linkIsDown, Readers, type Link } from "./lib/stream.js";
import { HomePage } from "./pages/Home.js";
import { ItemPage } from "./pages/Item.js";
import { LinesPage } from "./pages/Lines.js";
import { NeedsYouPage } from "./pages/NeedsYou.js";
import { NumbersPage } from "./pages/Numbers.js";
import { SettingsPage } from "./pages/Settings.js";
import { SignInPage, TeamSignInPage } from "./pages/SignIn.js";
import { SourcesPage } from "./pages/Sources.js";
import { StartPage } from "./pages/Start.js";
import { StationPage } from "./pages/Station.js";
import { TryPage } from "./pages/Try.js";
import { Link as To } from "./ctx.js";
import { WorkPage } from "./pages/Work.js";
import { Unable } from "./ui.js";

const here = (): Route => parse(window.location.pathname, window.location.search);

/** A page that only someone who works with lines uses, for a person who only looks: who can, and the way back. */
function NotYours() {
  return (
    <div className="card empty" data-refused="change">
      <p className="qq">This page sets up a line and gives it work.</p>
      <Unable needs="change" text />
      <div className="row-btns">
        <To className="btn primary" to="/">
          Go home
        </To>
      </div>
    </div>
  );
}

function Page({ route }: { route: Route }) {
  const may = useMay();
  // Someone who only looks sets nothing up. A try is theirs to read, like everything that ran.
  if (route.page === "start" && !may.answer) return <NotYours />;
  switch (route.page) {
    case "floor":
      return <HomePage route={route} />;
    case "work":
      return <WorkPage route={route} />;
    case "lines":
      return <LinesPage route={route} />;
    case "station":
      return <StationPage key={`${route.line}/${route.station ?? ""}`} route={route} />;
    case "item":
      return <ItemPage key={route.id} route={route} />;
    case "start":
      return <StartPage key={`${route.line ?? ""}:${route.fresh}`} route={route} />;
    case "try":
      return <TryPage key={route.id} id={route.id} />;
    case "needs_you":
      return <NeedsYouPage route={route} />;
    case "numbers":
      return <NumbersPage route={route} />;
    case "sources":
      return <SourcesPage route={route} />;
    case "settings":
      return <SettingsPage route={route} />;
    case "not_found":
      return (
        <div className="card empty">
          <p className="qq">Genba has no page at this address.</p>
          <div className="row-btns">
            <To className="btn primary" to="/">
              Go home
            </To>
          </div>
        </div>
      );
  }
}

export function App() {
  const readers = useMemo(() => new Readers(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [down, setDown] = useState<ApiProblem | null>(null);
  const [abilities, setAbilities] = useState<Ability[]>([]);
  const [route, setRoute] = useState<Route>(here);
  const [now, setNow] = useState(() => Date.now());
  const [link, setLink] = useState<Link>(FIRST_LINK);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [asked, setAsked] = useState<{ what: "stop_all" | "palette"; n: number } | null>(null);
  const linkNow = useRef<Link>(FIRST_LINK);
  const count = useRef(0);

  const loadSession = useCallback(() => {
    // A sign-in that was refused comes back with its code in the address. It is read once and taken out.
    const query = new URLSearchParams(window.location.search);
    const code = query.get("sign_in");
    const note = query.get("note");
    if (code !== null) {
      query.delete("sign_in");
      query.delete("note");
      const rest = query.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
    }
    readSession(code, note).then(
      (found) => {
        // The sentence of a refused sign-in stays until the next sign-in, whatever else is read meanwhile.
        setSession((before) => (found.server && found.server.viewer === null && found.server.problem === null && before?.server?.viewer === null ? { ...found, server: { ...found.server, problem: before.server.problem } } : found));
        setDown(null);
      },
      (thrown: unknown) => setDown(thrown instanceof ApiProblem ? thrown : new ApiProblem("genba_problem", "Genba had a problem of its own. Try again.")),
    );
  }, []);
  const loadAbilities = useCallback(() => {
    read<AbilitiesResponse>("/api/abilities").then(
      (found) => setAbilities(found.abilities),
      () => undefined,
    );
  }, []);

  useEffect(() => {
    loadSession();
    const stops = [readers.add(["session", "needs_you"], loadSession), readers.add(["abilities", "session"], loadAbilities)];
    // On a server, Genba says when the sign-in ended: the page reads who is signed in again, and shows the sign-in.
    window.addEventListener(SESSION_ENDED, loadSession);
    return () => {
      stops.forEach((stop) => stop());
      window.removeEventListener(SESSION_ENDED, loadSession);
    };
  }, [readers, loadSession, loadAbilities]);

  // On a server the stream is for people who signed in, so the page listens once it knows someone did.
  const known = session !== null;
  const nobody = session?.server !== undefined && session.server.viewer === null;
  const onServer = session?.server !== undefined;

  // What this Sensei can do is asked once it is known who asks.
  useEffect(() => {
    if (known && !nobody) loadAbilities();
  }, [known, nobody, loadAbilities]);

  // The one stream. When it comes back after it was lost, everything is read again.
  useEffect(() => {
    if (!known || nobody) return;
    const event = (type: "hello" | "broke"): void => {
      const after = linkAfter(linkNow.current, { type });
      linkNow.current = after.link;
      setLink(after.link);
      if (after.readAll) readers.all();
      // A stream that broke on a server may mean the sign-in ended.
      if (type === "broke" && onServer) loadSession();
    };
    return listen({ hello: () => event("hello"), broke: () => event("broke"), change: (topics) => readers.changed(topics) });
  }, [readers, known, nobody, onServer, loadSession]);

  // The clock of the page, for "38 min". It reads nothing from the engine.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const back = (): void => setRoute(here());
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);

  const go = useCallback((to: string, how?: { replace?: boolean }) => {
    if (how?.replace) window.history.replaceState(null, "", to);
    else window.history.pushState(null, "", to);
    setRoute(here());
    if (!how?.replace) window.scrollTo(0, 0);
  }, []);

  const say = useCallback((text: string, tone: "ok" | "bad" = "ok") => {
    count.current += 1;
    const id = count.current;
    setToasts((before) => [...before.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setToasts((before) => before.filter((one) => one.id !== id)), 6000);
  }, []);

  const ask = useCallback((what: "stop_all" | "palette") => {
    count.current += 1;
    setAsked({ what, n: count.current });
  }, []);

  // On one machine a person is signed out when Genba has no key. On a server, when they have not signed in with Sensei.
  const signedOut = session !== null && (session.server ? session.server.viewer === null : session.sign_in.state === "no_key" || session.sign_in.state === "refused");

  // A page view is noted by the page's name only, each time another page is opened.
  const name = session?.server && route.page === "settings" && route.tab === "genba" ? "team" : pageName(route);
  const viewed = `${name}:${"line" in route ? route.line : ""}:${"station" in route ? (route.station ?? "") : ""}:${"id" in route ? route.id : ""}`;
  const ready = session !== null && !signedOut;
  useEffect(() => {
    if (!ready || !name) return;
    write("POST", "/api/telemetry/seen", { page: name }).catch(() => undefined);
    // The view is noted when the page changes, not when its query does.
  }, [viewed, ready]);

  // The tab's title says the page, and how many things wait for the person: a tab in the background says it too.
  const waiting = ready ? (session?.needs_you ?? 0) : 0;
  useEffect(() => {
    document.title = title(route, waiting);
  }, [route, waiting]);

  const app = useMemo<AppState | null>(
    () => (session ? { session, abilities, route, now, go, say, sawError: reportError, readers, ask } : null),
    [session, abilities, route, now, go, say, readers, ask],
  );

  if (!app) {
    return (
      <div className="app">
        <main>
          {down ? (
            <div className="card empty" role="alert" style={{ maxWidth: 520, margin: "80px auto 0" }}>
              <p className="qq">{down.message}</p>
              <div className="row-btns">
                <button type="button" className="btn primary" onClick={loadSession}>
                  Try again
                </button>
              </div>
            </div>
          ) : null}
        </main>
      </div>
    );
  }

  return (
    <AppProvider value={app}>
      <Frame signedOut={signedOut} lost={(!nobody && linkIsDown(link)) || down !== null} toasts={toasts} asked={asked}>
        {signedOut ? app.session.server ? <TeamSignInPage /> : <SignInPage /> : <Page route={route} />}
      </Frame>
    </AppProvider>
  );
}
