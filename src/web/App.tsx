/**
 * The whole of Genba in the browser: it reads who is signed in, listens to
 * the one stream of changes, and shows the page the address names.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AbilitiesResponse, Ability, Session } from "../shared/api.js";
import { ApiProblem, listen, read, readSession, write } from "./api.js";
import { AppProvider, reportError, type AppState } from "./ctx.js";
import { Frame, type Toast } from "./frame.js";
import { parse, pageName, title, type Route } from "./lib/route.js";
import { FIRST_LINK, linkAfter, linkIsDown, Readers, type Link } from "./lib/stream.js";
import { FloorPage } from "./pages/Floor.js";
import { ItemPage } from "./pages/Item.js";
import { NeedsYouPage } from "./pages/NeedsYou.js";
import { NumbersPage } from "./pages/Numbers.js";
import { SettingsPage } from "./pages/Settings.js";
import { SignInPage } from "./pages/SignIn.js";
import { SourcesPage } from "./pages/Sources.js";
import { StartPage } from "./pages/Start.js";
import { StationPage } from "./pages/Station.js";
import { TryPage } from "./pages/Try.js";
import { Link as To } from "./ctx.js";

const here = (): Route => parse(window.location.pathname, window.location.search);

function Page({ route }: { route: Route }) {
  switch (route.page) {
    case "floor":
      return <FloorPage route={route} />;
    case "station":
      return <StationPage key={`${route.line}/${route.station ?? ""}`} route={route} />;
    case "item":
      return <ItemPage key={route.id} route={route} />;
    case "start":
      return <StartPage />;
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
              Go to the floor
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
    readSession().then(
      (found) => {
        setSession(found);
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
    loadAbilities();
    const stops = [readers.add(["session", "needs_you"], loadSession), readers.add(["abilities", "session"], loadAbilities)];
    return () => stops.forEach((stop) => stop());
  }, [readers, loadSession, loadAbilities]);

  // The one stream. When it comes back after it was lost, everything is read again.
  useEffect(() => {
    const event = (type: "hello" | "broke"): void => {
      const after = linkAfter(linkNow.current, { type });
      linkNow.current = after.link;
      setLink(after.link);
      if (after.readAll) readers.all();
    };
    return listen({ hello: () => event("hello"), broke: () => event("broke"), change: (topics) => readers.changed(topics) });
  }, [readers]);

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

  const signedOut = session !== null && (session.sign_in.state === "no_key" || session.sign_in.state === "refused");

  // A page view is noted by the page's name only, each time another page is opened.
  const name = pageName(route);
  const viewed = `${name}:${"line" in route ? route.line : ""}:${"station" in route ? (route.station ?? "") : ""}:${"id" in route ? route.id : ""}`;
  const ready = session !== null && !signedOut;
  useEffect(() => {
    document.title = title(route);
    if (!ready || !name) return;
    write("POST", "/api/telemetry/seen", { page: name }).catch(() => undefined);
    // The view is noted when the page changes, not when its query does.
  }, [viewed, ready]);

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
      <Frame signedOut={signedOut} lost={linkIsDown(link) || down !== null} toasts={toasts} asked={asked}>
        {signedOut ? <SignInPage /> : <Page route={route} />}
      </Frame>
    </AppProvider>
  );
}
