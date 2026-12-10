/**
 * Genba from end to end, over HTTP, in front of the fake Sensei: a line is
 * made, turned on, given items, answered, paused and stopped, and the floor
 * is read after each. It runs once on a Sensei with everything, and once on
 * Sensei as it is built today (parts A and B, without C and D).
 *
 * At the end everything Genba wrote, answered, printed and recorded is
 * searched for what must never be there: the key, and other people's text
 * in a usage event.
 */
import { request } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FAKE_KEY } from "../src/fake/sensei.js";
import { USER_ID, type Parts } from "../src/fake/world.js";
import type { AskOptions, FloorLine, FloorResponse, ItemDetail, Need, NeedsYouResponse } from "../src/shared/api.js";
import { configFile } from "../src/signin/config.js";
import { fakeWith, filesUnder, startGenba, tempDir, type Genba } from "./help.js";

const LINE = "issues-to-pull-requests";

/** Text that belongs to other people, or that a person typed. None of it may reach a usage event. */
const PRIVATE = {
  title: "Discount rounds wrong on invoice totals",
  body: "Totals drift by a cent when the ZEBRA discount is applied.",
  comment: "It rounds each line, says QUOKKA.",
  guidance: "Round half up, as the WOMBAT ledger does.",
  said: "Keep the name applyDiscount, says the NARWHAL.",
  instructions: "Fix the issue.",
  file: "src/billing.ts",
  person: "Ana Lima",
  teammate: "Dara Okafor",
  note: "You wrote the ledger, says the PANGOLIN. Is half up right here?",
};

let open: Genba | undefined;
afterEach(async () => {
  await open?.close();
  open = undefined;
  vi.restoreAllMocks();
});

/** Listens to the one stream as a page would, and keeps what it says. */
function listen(address: string): { text: () => string; stop: () => void } {
  let text = "";
  const sent = request(`${address}/api/events`, { headers: { accept: "text/event-stream" } }, (response) => {
    response.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
  });
  sent.on("error", () => undefined);
  sent.end();
  return { text: () => text, stop: () => sent.destroy() };
}

describe.each<[string, Partial<Parts>]>([
  ["a Sensei with every part", {}],
  ["Sensei as built today, with parts A and B", { me: false, pull_request: false, client_events: false, people: false, title_policy: false }],
])("Genba from end to end on %s", (_name, parts) => {
  it("makes a line, turns it on, sends items, answers one, pauses, and stops all lines", async () => {
    const printed: string[] = [];
    for (const method of ["log", "error", "warn", "info"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void printed.push(args.map(String).join(" ")));
    }
    const fake = fakeWith({ parts }, 0);
    for (const number of [481, 482, 483, 484]) {
      fake.issue("acme/app", { number, title: `${PRIVATE.title} ${number}`, body: PRIVATE.body, author: "leo", comments: [{ author: "ana", body: PRIVATE.comment }] });
    }
    const dara = fake.person({ name: PRIVATE.teammate }).id;
    const home = tempDir("genba-test-home-");
    const genba = await startGenba(fake, { home });
    open = genba;
    const { api, engine } = genba;
    const full = parts.me !== false;

    const floor = async (): Promise<FloorResponse> => (await api("GET", "/api/floor")).json as FloorResponse;
    const line = async (): Promise<FloorLine> => (await floor()).items[0];
    const pass = async (seconds: number): Promise<void> => {
      fake.advance(seconds);
      await engine.watcher.round();
      await engine.watcher.round();
    };
    const item = async (id: string): Promise<ItemDetail> => (await api("GET", `/api/items/${id}`)).json as ItemDetail;
    const ok = async (method: string, path: string, body?: unknown) => {
      const answer = await api(method, path, body);
      expect(answer.status, `${method} ${path}: ${answer.text}`).toBe(200);
      return answer.json;
    };

    // ---- signing in: the key is saved through the API, where the sensei command keeps it
    expect((await ok("GET", "/api/session")).sign_in.state).toBe("no_key");
    expect(await floor()).toMatchObject({ items: [], total: 0, needs_you: 0, demo: false });
    const signedIn = await ok("POST", "/api/session/key", { key: FAKE_KEY, url: "http://127.0.0.1:1" });
    expect(signedIn.sentence).toBe(full ? "Signed in to Sensei as Ana Lima." : "Signed in to Sensei.");
    const stream = listen(genba.address);

    const abilities = (await ok("GET", "/api/abilities")).abilities as { id: string; have: boolean | null; sentence: string }[];
    expect(abilities.filter((one) => one.have === false).map((one) => one.id)).toEqual(full ? [] : ["whoami", "usage_events", "ask_someone"]);

    // ---- a line from a starting shape
    const shapes = await ok("GET", "/api/shapes");
    expect(shapes.map((shape: { id: string }) => shape.id)).toEqual(["fix-it", "reproduce-first", "only-sort"]);
    const made = await ok("POST", "/api/lines", { shape: "fix-it", name: "Issues to pull requests", repo: "acme/app", starts_when: { issue_labeled: "genba" } });
    expect(made.id).toBe(LINE);
    expect(await line()).toMatchObject({ id: LINE, state: "not_pushed", file: `lines/${LINE}.yaml`, sync: { state: "not_pushed" }, sentence: "This line has not been turned on yet. Try it on a few issues, then turn it on." });
    expect(fake.world.agents.size).toBe(0);

    // ---- the plan, the estimate of a try, then on
    const plan = await ok("GET", `/api/lines/${LINE}/plan`);
    expect(plan.can_turn_on).toBe(true);
    expect(plan.summary).toBe("Turning this line on makes 4 things on Sensei.");
    expect(plan.steps.map((step: { on: string; action: string }) => `${step.action} ${step.on}`)).toEqual(["create agent", "create agent", "create agent", "create rule"]);
    const estimate = await ok("POST", `/api/lines/${LINE}/try`, { items: [481, 482], estimate_only: true });
    expect(estimate).toMatchObject({ try_id: null, estimate: { items: 2, at_most_usd: 8 } });
    expect(fake.world.agents.size).toBe(0);

    fake.script(`genba-${LINE}--build`, { files: [{ path: PRIVATE.file, added: 4, removed: 1 }] });
    // ---- a try on one real item: it works through the stations and opens nothing
    const started = await ok("POST", `/api/lines/${LINE}/try`, { items: [484] });
    expect(started.sentence).toBe("The line is trying 1 issue. Nothing will be opened.");
    await pass(240);
    const tried = await ok("GET", `/api/tries/${started.try_id}`);
    expect(tried).toMatchObject({ done: true, items: [{ number: 484, ref: "#484", result: "would_open" }] });
    expect(fake.world.pulls.size).toBe(0);
    expect(fake.rules.list()).toEqual([]);
    expect(await line()).toMatchObject({ state: "not_pushed", on_the_line: 0, out_today: 0 });
    expect((await ok("GET", `/api/lines/${LINE}/items`)).total).toBe(0);
    expect((await ok("GET", `/api/lines/${LINE}/items?tries=1`)).total).toBe(1);

    // ---- on: only with the plan that was shown
    const stale = await api("POST", `/api/lines/${LINE}/on`, { digest: plan.digest });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe("plan_changed");
    const again = await ok("GET", `/api/lines/${LINE}/plan`);
    expect(again.summary).toBe("Turning this line on makes 1 thing on Sensei.");
    const on = await ok("POST", `/api/lines/${LINE}/on`, { digest: again.digest });
    expect(on.sentence).toBe("The line is on. It starts when an issue of acme/app gets the label genba.");
    expect([...fake.world.agents.keys()].sort()).toEqual([`genba-${LINE}`, `genba-${LINE}--build`, `genba-${LINE}--triage`]);
    expect(fake.rules.list()).toMatchObject([{ name: "Issues to pull requests", when: { label: "genba" }, start: { agent: `genba-${LINE}` }, at_once: 3, paused: false }]);
    expect(await line()).toMatchObject({ state: "quiet", on_the_line: 0, out_today: 0, sync: { state: "in_sync" }, source: { kind: "github", label: "genba" } });
    expect((await ok("GET", `/api/lines/${LINE}/plan`)).summary).toBe("Sensei already has this line as the file says it. Turning it on changes nothing there.");

    // ---- items: two by their label, one by hand, and one that Triage sends back
    fake.script(`genba-${LINE}--triage`, { end: "send_back", why: "Not clear what is wrong." }, 482);
    expect(fake.label("acme/app", 481, "genba")).toBe("started");
    expect(fake.label("acme/app", 482, "genba")).toBe("started");
    const sent = await ok("POST", `/api/lines/${LINE}/send`, { issue: 483 });
    expect(sent.sentence).toBe("#483 is being worked on.");
    await pass(5);
    expect(await line()).toMatchObject({ state: "flowing", on_the_line: 3, sentence: "3 issues are being worked on." });
    const working = (await ok("GET", `/api/lines/${LINE}/items`)).items as { id: string; ref: string; state: string }[];
    expect(working.map((one) => one.ref).sort()).toEqual(["#481", "#482", "#483"]);
    const idOf = (ref: string): string => working.find((one) => one.ref === ref)!.id;

    // ---- one says something to an item at work
    expect((await ok("POST", `/api/items/${idOf("#481")}/say`, { text: PRIVATE.said })).sentence).toBe("The step reads it as soon as it can.");

    // ---- the stations work: two wait for a person, one was sent back
    await pass(240);
    const waiting = await line();
    expect(waiting).toMatchObject({ state: "needs_person", on_the_line: 2, needs: { station: "review" } });
    expect(waiting.sentence).toMatch(/^#48[13] waits for you at Review, and 1 more waits\.$/);
    expect(waiting.stations.map((station) => [station.id, station.on, station.lamp])).toEqual([["triage", 0, "idle"], ["build", 0, "idle"], ["review", 2, "asks"]]);
    const back = await item(idOf("#482"));
    expect(back).toMatchObject({ state: "sent_back", station: "triage", sentence: "Triage stopped it." });
    expect(back.stations[0]).toMatchObject({ id: "triage", why: "Not clear what is wrong." });
    const needs = (await ok("GET", "/api/needs-you")) as { items: Need[]; total: number };
    expect(needs.total).toBe(2);
    expect(needs.items.every((need) => need.kind === "item" && need.question.choices.map((choice) => choice.decision).join() === "approve,correct,reject")).toBe(true);
    expect((await ok("GET", "/api/session")).needs_you).toBe(2);

    const first = await item(idOf("#481"));
    expect(first).toMatchObject({ state: "needs_person", station: "review", title: `${PRIVATE.title} 481`, can: { answer: true, say: false, cancel: true } });
    expect(first.stations.map((station) => [station.id, station.state])).toEqual([["triage", "passed"], ["build", "passed"], ["review", "asks"]]);
    expect(first.change).toMatchObject({ files: [{ path: PRIVATE.file, added: 4, removed: 1 }] });
    expect(fake.world.pulls.size).toBe(0);

    // ---- the other's question is handed to someone else, where Sensei can do that
    const askPath = `/api/items/${idOf("#483")}/ask`;
    if (full) {
      expect(first.can.ask).toBe(true);
      const options = (await ok("GET", askPath)) as AskOptions;
      expect(options.people.map((person) => [person.label, person.you, person.asked_now])).toEqual([["Ana Lima", true, true], [PRIVATE.teammate, false, false]]);
      const asked = await ok("POST", askPath, { person: dara, note: PRIVATE.note });
      expect(asked).toMatchObject({ sentence: "Dara Okafor was asked.", waits_for: { you: false, name: PRIVATE.teammate } });
      expect(fake.world.events.get(Object.values(fake.world.runs.get(idOf("#483"))!.children).at(-1)!)!.at(-1)).toMatchObject({ kind: "asked", data: { user_id: dara, by: "genba", note: PRIVATE.note } });
      // It stays in Needs you, after what waits for you, and is not counted.
      const handed = (await ok("GET", "/api/needs-you")) as NeedsYouResponse;
      expect(handed).toMatchObject({ total: 2, for_you: 1, for_others: 1 });
      expect(handed.items.map((need) => need.sentence)).toEqual(["#481 waits for you at Review.", "#483 waits for Dara Okafor at Review."]);
      expect((await ok("GET", "/api/session")).needs_you).toBe(1);
      expect((await item(idOf("#483"))).waits_for).toMatchObject({ you: false, sentence: "Dara Okafor was asked" });
    } else {
      // A Sensei without the routes: the action is not offered, and asking for it is one sentence.
      expect(first.can.ask).toBe(false);
      expect(needs.items.every((need) => need.kind === "item" && !need.can_ask && need.waits_for.you)).toBe(true);
      const no = { code: "no_ask", sentence: "This Sensei cannot hand a question that waits to someone else yet." };
      expect((await api("GET", askPath)).json.error).toEqual(no);
      const refused = await api("POST", askPath, { person: dara });
      expect(refused.status).toBe(409);
      expect(refused.json.error).toEqual(no);
    }

    // ---- one is approved: its pull request opens
    const approved = await ok("POST", `/api/items/${idOf("#481")}/answer`, { decision: "approve" });
    expect(approved.sentence).toBe("Sensei is pushing the change.");
    await pass(10);
    const out = await item(idOf("#481"));
    expect(out.state).toBe("out");
    expect(out.pull_request).toMatchObject(full ? { state: "open", number: 485 } : { state: "not_known" });
    expect([...fake.world.pulls.values()]).toMatchObject([{ where: "acme/app", draft: false, closes: 481 }]);
    // It is called what the issue is called, where Sensei takes a title. A Sensei from before gives it its own, and the line works as it did.
    expect([...fake.world.pulls.values()][0].title).toBe(parts.title_policy === false ? null : `${PRIVATE.title} 481`);
    expect(engine.ctx.noTitle).toBe(parts.title_policy === false);
    expect(await line()).toMatchObject({ state: "needs_person", on_the_line: 1, out_today: 1, sentence: full ? "#483 waits for Dara Okafor at Review." : "#483 waits for you at Review." });
    expect((await ok("GET", "/api/session")).needs_you).toBe(full ? 0 : 1);
    expect((await line()).week.at(-1)).toBe(1);

    // ---- the other is told what to change, and goes round again (a person can still answer what they handed on)
    const corrected = await ok("POST", `/api/items/${idOf("#483")}/answer`, { decision: "correct", text: PRIVATE.guidance });
    expect(corrected.sentence).toBe("The step works on it again with what you said.");
    await pass(5);
    expect(await line()).toMatchObject({ state: "flowing", on_the_line: 1, needs: null });
    expect((await ok("GET", "/api/needs-you")).total).toBe(0);

    // ---- when Sensei cannot say what became of the pull request, a person can
    if (!full) {
      expect(out.can.say_outcome).toBe(true);
      await ok("POST", `/api/items/${idOf("#481")}/outcome`, { turned_out: "merged" });
      expect((await item(idOf("#481"))).outcome).toMatchObject({ said: "right" });
    } else {
      expect(out.can.say_outcome).toBe(false);
    }

    // ---- pause: on Sensei, so it holds when Genba is closed
    const paused = await ok("POST", `/api/lines/${LINE}/pause`);
    expect(paused.sentence).toBe("The line is paused on Sensei. It stays paused when Genba is closed. Issues being worked on finish.");
    expect(fake.rules.list()[0]).toMatchObject({ paused: true, paused_why: "by a person" });
    expect(await line()).toMatchObject({ state: "stopped", paused: { by: "person" }, on_the_line: 1, sentence: "This line is paused. Resume it when you are ready." });
    expect(fake.label("acme/app", 484, "genba")).toBe("refused");
    expect((await api("POST", `/api/lines/${LINE}/send`, { issue: 484 })).json.error).toEqual({ code: "line_is_paused", sentence: "This line is paused. Resume it, then give it an issue." });
    await ok("POST", `/api/lines/${LINE}/resume`);
    expect(fake.rules.list()[0].paused).toBe(false);
    expect(await line()).toMatchObject({ state: "flowing", paused: null });

    // ---- stop all lines
    const stopped = await ok("POST", "/api/stop-all");
    expect(stopped).toMatchObject({ paused: [{ line: LINE, name: "Issues to pull requests" }], could_not: [], still_working: 1, sentence: "1 line was paused. The 1 issue being worked on finishes." });
    expect(fake.rules.list()[0].paused).toBe(true);
    expect(await floor()).toMatchObject({ counts: { all: 1, stopped: 1, flowing: 0 }, items: [{ state: "stopped", on_the_line: 1 }] });
    // What was at work finishes: it comes back to the person, and the line stays stopped.
    await pass(240);
    expect(await item(idOf("#483"))).toMatchObject({ state: "needs_person" });
    expect(await line()).toMatchObject({ state: "stopped", on_the_line: 1 });
    await ok("POST", `/api/items/${idOf("#483")}/answer`, { decision: "reject" });
    await pass(10);
    expect(await item(idOf("#483"))).toMatchObject({ state: "sent_back", station: "review", pull_request: null });
    expect(await line()).toMatchObject({ state: "stopped", on_the_line: 0, out_today: 1 });

    // ---- the numbers, a limit, and off
    const numbers = await ok("GET", "/api/numbers?days=7");
    expect(numbers.where_items_go).toMatchObject({ came_in: 3, came_out: 1 });
    expect(numbers.out_each_day.at(-1)).toMatchObject({ out: 1, sent_back: 2 });
    await ok("PATCH", `/api/lines/${LINE}/limits`, { a_day: 40 });
    expect(fake.rules.list()[0].a_day_usd).toBe(40);
    const off = await ok("POST", `/api/lines/${LINE}/off`);
    expect(off.sentence).toMatch(/^The line is off\./);
    expect(fake.rules.list()).toEqual([]);
    expect(fake.world.agents.size).toBe(3);
    expect(await line()).toMatchObject({ state: "off", sentence: "This line is off. Nothing starts it." });
    await ok("POST", "/api/telemetry/seen", { page: "floor" });

    // ---- the stream told the page what to read again
    await new Promise((done) => setTimeout(done, 200));
    const streamed = stream.text();
    stream.stop();
    expect(streamed).toMatch(/^event: hello\ndata: \{"type":"hello","demo":false/);
    const topics = new Set([...streamed.matchAll(/"topics":\[([^\]]*)\]/g)].flatMap((hit) => hit[1].replaceAll('"', "").split(",")));
    expect([...topics]).toEqual(expect.arrayContaining(["floor", "needs_you", `line:${LINE}`, `item:${idOf("#481")}`, "telemetry"]));

    // ---- usage events: what was done, and nothing of what it was done to
    // The last few wait half a minute for more to go with.
    fake.advance(31);
    await engine.ctx.telemetry.flush(engine.ctx.client);
    engine.ctx.telemetry.save();
    const shown = (await ok("GET", "/api/telemetry?limit=200")) as { items: { kind: string; sent: string; data?: Record<string, unknown> }[]; state: { sent: number; waiting: number } };
    expect([...new Set(shown.items.map((event) => event.kind))].sort()).toEqual(
      ["item.answered", "item.said", "item.sent", "limit.changed", "line.created", "line.paused", "line.resumed", "line.tried", "line.turned_off", "line.turned_on", "page.viewed", "shape.picked", "stop_all", ...(full ? ["item.asked"] : ["item.outcome"])].sort(),
    );
    if (full) {
      expect(shown.state.waiting).toBe(0);
      expect(fake.clientEvents.size).toBe(shown.items.length);
    } else {
      // Sensei has no route for them yet: they are kept, and nothing was lost.
      expect(shown.state).toMatchObject({ sent: 0, waiting: shown.items.length });
    }
    const events = JSON.stringify([shown.items, [...fake.clientEvents.values()]]);
    for (const [what, text] of Object.entries(PRIVATE)) {
      for (const word of text.split(/\s+/).filter((one) => one.length > 5)) expect(events, `${what}: ${word}`).not.toContain(word);
    }
    expect(events).not.toMatch(/acme|@|https?:/);
    // Who was asked is in no event: no name, no id of a person.
    expect(events).not.toContain(dara);
    expect(events).not.toContain(USER_ID);
    if (full) expect(shown.items.filter((event) => event.kind === "item.asked")).toMatchObject([{ data: { with_note: true, handed: 1, people: 2 } }]);

    // ---- the key: in the sensei command's own file, and nowhere else
    const everywhere: [string, string][] = [
      ["an answer of the API", genba.said.join("\n")],
      ["the stream", streamed],
      ["what was printed", printed.join("\n")],
      ["a usage event", events],
      ...filesUnder(engine.ctx.dir).map((file): [string, string] => [file.path, file.text]),
    ];
    for (const [where, text] of everywhere) {
      expect(text.includes(FAKE_KEY), where).toBe(false);
      expect(text.includes(FAKE_KEY.slice(5, 25)), where).toBe(false);
    }
    expect(filesUnder(home).filter((file) => file.text.includes(FAKE_KEY)).map((file) => file.path)).toEqual([configFile(home)]);
    expect(printed).toEqual([]);
    expect(genba.said.filter((line) => line.startsWith("problem"))).toEqual([]);
  });
});
