/**
 * Home answers three questions, in this order: do I need to do anything,
 * what is it doing right now, and what did it do. While a line is on its
 * way to its first pull request, the first answer is the path: the steps,
 * the one that is now, and the one thing to do.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { FloorResponse, HomeDid, HomeResponse, HomeWork, Need, PathRow, PathView } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useApp, useMay, useRead } from "../ctx.js";
import { C, CrateSvg, Glyph } from "../draw.js";
import { count, cut, since, type Tone } from "../lib/format.js";
import { drawnInFull } from "../lib/layout.js";
import { hiddenName, pathShown, stripHidden } from "../lib/path.js";
import { to, type Route } from "../lib/route.js";
import { Lacks, Loading, PageProblem, Unable } from "../ui.js";
import { CursorKeeper, Lane, ManyLines, PAGE } from "./Floor.js";
import { Clock, Go, NextAction, PathSteps, useHidden, useSeconds } from "./path.js";

type HomeRoute = Extract<Route, { page: "floor" }>;

/** The path of a line: its steps, where it is in plain words, what that means, and the one thing to do. */
export function PathCard({ path, others = [], more = 0, onClose, onShow }: { path: PathView; others?: PathRow[]; more?: number; onClose?: () => void; onShow?: () => void }) {
  const now = useSeconds(path.item !== null);
  const tone = path.at === "waiting" ? " ask" : path.at === "done" ? " donec" : path.at === "stopped" || path.at === "tried_none" || path.at === "problems" || path.at === "held" ? " badc" : "";
  return (
    <section className={`card pathc${tone}`} data-path={path.at} aria-label="What to do next">
      <PathSteps steps={path.steps} />
      <div className="pnow">
        <div className="pwords">
          <p className="qq" data-headline>
            {path.headline}
          </p>
          <p className="why">{path.means}</p>
          {path.item && (
            <p className="pdoing" data-doing>
              <CrateSvg c={path.at === "waiting" || path.at === "waiting_other" ? C.ask : C.work} />
              <b>{path.item.item.ref}</b>
              <span className="cutline">{path.item.item.title}</span>
              {path.item.step && (
                <span className="pill work">
                  {path.item.step}
                  {path.item.doing ? `: ${cut(path.item.doing, 60)}` : ""}
                </span>
              )}
              <Clock since={path.item.since} now={now} />
            </p>
          )}
          {path.after.length > 0 && (
            <ul className="pafter">
              {path.after.map((sentence) => (
                <li key={sentence}>{sentence}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="pdo">
          {path.action && (
            <>
              <NextAction action={path.action} line={path.line} name={path.line_name} />
              <p className="does">{path.action.does}</p>
            </>
          )}
          {path.second && (
            <div className="psecond">
              <NextAction action={path.second} line={path.line} name={path.line_name} small quiet />
            </div>
          )}
          {onClose && (
            <button type="button" className="lnk" data-do="close-path" onClick={onClose}>
              Close this
            </button>
          )}
        </div>
      </div>
      {others.length > 0 && (
        <ul className="pothers" aria-label="Other lines that are being set up">
          {others.map((row) => (
            <li key={row.line} data-line={row.line}>
              <b>{row.line_name}</b>
              <span>{row.next}</span>
              <Go where={row.to} className="lnk">
                Go on
              </Go>
            </li>
          ))}
          {more > 0 && <li className="mute">and {count(more, "more line")} being set up</li>}
        </ul>
      )}
      {/* A person hid the strip on some other page. Here is where it is said, and undone. */}
      {onShow && (
        <p className="phidden" data-strip-hidden>
          The reminder of this step on other pages is hidden.
          <button type="button" className="lnk" data-do="show-strip" onClick={onShow}>
            Show it again
          </button>
        </p>
      )}
    </section>
  );
}

const NEED_TONE: Record<Need["kind"], Tone> = { item: "ask", line: "bad", offer: "idle", merge: "ask" };

const NEED_DO: Record<Need["kind"], string> = { item: "Answer", line: "See why", offer: "See the offer", merge: "See the merge" };

/**
 * What waits for this person: the first few, each a way to it. The one that
 * waited longest is first, and its button is the page's main one unless the
 * path above already has it (`main` is false then).
 */
function NeedsRows({ needs, total, main }: { needs: Need[]; total: number; main: boolean }) {
  const { now } = useApp();
  return (
    <ul className="hrows" data-needs-rows>
      {needs.map((need, at) => {
        const waited = since(need.since, now);
        const where = need.kind === "item" ? to.item(need.id) : to.needsYou(need.id);
        return (
          <li key={`${need.kind}:${need.id}`} data-need={need.kind}>
            <i className="dot" style={{ background: C[NEED_TONE[need.kind]] }} />
            <Link className="hmain" to={where} title={need.sentence}>
              <b className="cutline">{need.sentence}</b>
              {need.kind === "item" && need.item.title && <span className="cutline">{need.item.title}</span>}
            </Link>
            <span className="mute cutline">{need.line_name}</span>
            <span className="mute hn">{waited && waited !== "now" ? waited : ""}</span>
            <Link className={`btn small${main && at === 0 ? " primary" : ""}`} to={where} data-do="see-need">
              {NEED_DO[need.kind]}
            </Link>
          </li>
        );
      })}
      {total > needs.length && (
        <li className="more">
          <Link className="lnk" to={to.needsYou()}>
            See all {total} in Needs you
          </Link>
        </li>
      )}
    </ul>
  );
}

function WorkRows({ items, more }: { items: HomeWork[]; more: number }) {
  const now = useSeconds(items.length > 0);
  return (
    <ul className="hrows" data-working-rows>
      {items.map((work) => (
        <li key={work.item.id} data-work={work.item.id}>
          <CrateSvg c={work.item.state === "working" ? C.work : C.idle} />
          <Link className="hmain" to={to.item(work.item.id)}>
            <b>{work.item.ref}</b>
            <span className="cutline">{work.item.title}</span>
          </Link>
          <span className="hsaid">
            {work.try_id && <span className="pill idle">A try</span>}
            <span className={`pill ${work.item.state === "working" ? "work" : "idle"}`}>{work.item.state === "working" ? (work.step ?? "working") : "waits to start"}</span>
            <span className="cutline">{work.item.state === "working" ? (work.doing ?? "") : ""}</span>
          </span>
          <span className="mute cutline">{work.line_name}</span>
          <span className="hn">
            <Clock since={work.since} now={now} />
          </span>
        </li>
      ))}
      {more > 0 && <li className="more mute">and {count(more, "more issue")} being worked on</li>}
    </ul>
  );
}

const DID_TONE: Record<HomeDid["result"], Tone> = { pull_request: "done", done: "done", stopped: "ask", failed: "bad", cancelled: "idle" };
const FATE_TONE: Record<NonNullable<HomeDid["pull"]>["fate"], Tone> = { open: "work", checks_failing: "ask", merged: "done", closed: "bad", missing: "idle", not_known: "idle" };

function DidRows({ items }: { items: HomeDid[] }) {
  const { now } = useApp();
  return (
    <ul className="hrows did" data-did-rows>
      {items.map((did) => {
        const when = since(did.at, now);
        return (
          <li key={did.item.id} data-did={did.result}>
            <CrateSvg c={C[did.try_id || did.item.try ? "idle" : DID_TONE[did.result]]} />
            <Link className="hmain" to={to.item(did.item.id)}>
              <b>{did.item.ref}</b>
              <span className="cutline">{did.item.title}</span>
            </Link>
            <span className="hsaid">
              <span className="cutline" title={did.why ?? undefined}>
                <b>{did.words}</b>
                {did.why ? `: ${did.why}` : ""}
              </span>
              {did.pull && (
                <>
                  <span className={`pill ${FATE_TONE[did.pull.fate]}`}>{did.pull.word}</span>
                  <a className="lnk" href={did.pull.url} target="_blank" rel="noreferrer">
                    On GitHub
                  </a>
                </>
              )}
              {did.try_id && (
                <Link className="lnk" to={to.try(did.try_id)}>
                  Its try
                </Link>
              )}
            </span>
            <span className="mute cutline">{did.line_name}</span>
            <span className="mute hn">{when ? (when === "now" ? "just now" : `${when} ago`) : ""}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** A heading of Home: one of the three questions, in a few words. */
function Part({ title, asks, children }: { title: string; asks: string; children?: ReactNode }) {
  return (
    <h2 className="hq" title={asks}>
      {title}
      {children}
    </h2>
  );
}

export function HomePage({ route }: { route: HomeRoute }) {
  const { abilities } = useApp();
  const may = useMay();
  const [hidden, put, take] = useHidden();
  // The cursor of the page shown: kept here, and dropped when the search changes.
  const [cursor, setCursor] = useState<string[]>([]);
  useEffect(() => setCursor([]), [route.state, route.q]);
  const home = useRead<HomeResponse>("/api/home", ["floor", "needs_you"]);
  const floor = useRead<FloorResponse>(withQuery("/api/floor", { limit: PAGE, state: route.state, q: route.q, cursor: cursor[cursor.length - 1] }), ["floor"]);
  const data = home.data;
  const lines = floor.data;
  if (!data || !lines) {
    const problem = home.problem ?? floor.problem;
    return problem ? <PageProblem problem={problem} retry={() => (home.reload(), floor.reload())} /> : <Loading what="Reading what the lines are doing" />;
  }

  const rules = abilities.find((one) => one.id === "rules");
  const filtered = Boolean(route.state || route.q);
  const few = drawnInFull(lines.counts.all) && !filtered;
  const path = data.path && pathShown(data.path, hidden) ? data.path : null;
  // What the path already says is not said twice.
  const needs = data.needs.items.filter((need) => !(path?.item && need.kind === "item" && need.id === path.item.item.id));
  const others = data.needs.for_you - (data.needs.items.length - needs.length);
  const working = data.working.items.filter((work) => work.item.id !== path?.item?.item.id);

  return (
    <div className="home" data-page="home">
      <div className="head">
        <h1>Home</h1>
        {may.writes && data.lines > 0 && (
          <div className="end">
            <Link className="btn" to={to.newLine()} data-do="new-line">
              <Glyph name="plus" s={14} c="currentColor" w={2.2} /> New line
            </Link>
          </div>
        )}
      </div>

      <Part title="Needs you" asks="Do I need to do anything?">
        {others > 0 && <i data-home-needs={others}>{others}</i>}
      </Part>
      {path && (
        <PathCard
          path={path}
          others={data.others}
          more={data.more}
          onClose={path.at === "done" ? () => put("done", hiddenName(path)) : undefined}
          onShow={stripHidden(path, hidden) ? () => take("strip", hiddenName(path)) : undefined}
        />
      )}
      {needs.length > 0 && others > 0 && <NeedsRows needs={needs} total={others} main={path?.action == null} />}
      {!path && others === 0 && (
        <div className="card calm" data-nothing>
          <p className="qq">Nothing needs you.</p>
          <p className="why">
            {data.needs.idle}
            {data.needs.for_others > 0 && (
              <>
                {" "}
                <Link className="lnk" to={to.needsYou()}>
                  {data.needs.for_others === 1 ? "1 waits for someone else." : `${data.needs.for_others} wait for someone else.`}
                </Link>
              </>
            )}
          </p>
          <Unable needs="answer" />
        </div>
      )}

      <Part title="Working now" asks="What is it doing right now?">
        {data.lines > 0 && (
          <span className="legend" aria-label="What the colours mean">
            <span>
              <b style={{ background: C.work }} />
              working
            </span>
            <span>
              <b style={{ background: C.ask }} />
              needs you
            </span>
            <span>
              <b style={{ background: C.bad }} />
              stopped
            </span>
            <span>
              <b style={{ background: C.done }} />
              done
            </span>
            <span>
              <b style={{ background: C.idle }} />
              waiting
            </span>
          </span>
        )}
      </Part>
      {working.length > 0 ? (
        <WorkRows items={working} more={data.working.more} />
      ) : (
        !path?.item && (
          <p className="hidle" data-idle="working">
            {data.working.idle}
          </p>
        )
      )}
      {rules?.have === false && <Lacks sentence={rules.sentence} />}
      {data.lines > 0 &&
        (few ? (
          <div className="floor">
            {lines.items.map((line) => (
              // The main button of Home is in its first part, so a lane's own is a plain one.
              <Lane key={line.id} line={line} quiet />
            ))}
          </div>
        ) : (
          <>
            <ManyLines floor={lines} route={route} />
            <CursorKeeper next={lines.next} cursor={cursor} setCursor={setCursor} total={lines.total} shown={lines.items.length} />
          </>
        ))}

      {!filtered && (
        <>
          <Part title="What it did" asks="What did it do?">
            {data.did.items.length > 0 && (
              <Link className="lnk" to={to.work()} data-do="all-work">
                Everything, in Work
              </Link>
            )}
          </Part>
          {data.did.items.length > 0 ? (
            <DidRows items={data.did.items} />
          ) : (
            <p className="hidle" data-idle="did">
              {data.did.idle}
            </p>
          )}
        </>
      )}
    </div>
  );
}
