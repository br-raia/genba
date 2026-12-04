// Builds the Genba "floor" mock screens (made-up data) next to this file.
// node build.cjs && node /tmp/shoot-factory.cjs "<this folder>"
const fs = require("fs");
const path = require("path");
const D = __dirname;

const C = { work: "#6d5df6", ask: "#f2a51a", bad: "#e5484d", done: "#2fa36b", idle: "#c9cad6", ink: "#1f2030", mute: "#747889", line: "#e1e1ea" };

// ------------------------------------------------------------------ icons (20x20, stroke)
const I = {
  triage: `<circle cx="9" cy="9" r="5.5"/><path d="M13.2 13.2 17 17"/>`,
  build: `<path d="M7 6 3 10l4 4M13 6l4 4-4 4M11.5 4l-3 12"/>`,
  review: `<circle cx="10" cy="7" r="3.2"/><path d="M3.5 17c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5"/>`,
  run: `<path d="M6 4.5v11l9-5.5z"/>`,
  read: `<path d="M5 3h7l3 3v11H5zM12 3v3h3M7.5 10h5M7.5 13h5"/>`,
  check: `<path d="m4 10.5 4 4 8-9"/>`,
  pr: `<circle cx="6" cy="5" r="2"/><circle cx="6" cy="15" r="2"/><circle cx="14" cy="15" r="2"/><path d="M6 7v6M14 13V9c0-2-1-3-3-3H9.5M11 4 9 6l2 2"/>`,
  clock: `<circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 2"/>`,
  coin: `<circle cx="10" cy="10" r="7"/><path d="M12.3 7.6c-.5-.7-1.3-1-2.300-1-1.300 0-2.200.7-2.200 1.700 0 2.300 4.700 1 4.700 3.500 0 1-1 1.700-2.400 1.700-1.100 0-2-.4-2.500-1.200M10 5v10"/>`,
  loop: `<path d="M15.500 8A6 6 0 0 0 4.600 7M4.500 12a6 6 0 0 0 10.900 1M15.500 4v4h-4M4.500 16v-4h4"/>`,
  lock: `<rect x="4.500" y="9" width="11" height="8" rx="2"/><path d="M7 9V6.500a3 3 0 0 1 6 0V9"/>`,
  zoom: `<path d="M8 3H3v5M12 3h5v5M8 17H3v-5M12 17h5v-5"/>`,
  hand: `<path d="M6 10V5.500a1.500 1.500 0 0 1 3 0V9M9 9V4a1.500 1.500 0 0 1 3 0v5M12 9V5.500a1.500 1.500 0 0 1 3 0V12c0 3-2 5-5 5-2.500 0-3.800-1-5-3l-1.500-2.800c-.5-1 .8-2 1.700-1L6 11.500"/>`,
  plus: `<path d="M10 4v12M4 10h12"/>`,
  q: `<path d="M7.500 7.500a2.500 2.500 0 1 1 3.700 2.200c-.8.500-1.200 1-1.200 1.800M10 14.500v.5"/>`,
};
const icon = (name, { x = 0, y = 0, s = 20, c = C.ink, w = 1.6 } = {}) =>
  `<g transform="translate(${x} ${y}) scale(${s / 20})" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${I[name]}</g>`;

// ------------------------------------------------------------------ source marks
function mark(kind, x, y, s = 28) {
  const r = s * 0.26;
  if (kind === "github")
    return `<g transform="translate(${x} ${y})"><rect width="${s}" height="${s}" rx="${r}" fill="#24292f"/>${icon("pr", { x: s * 0.18, y: s * 0.18, s: s * 0.64, c: "#fff", w: 1.8 })}</g>`;
  if (kind === "linear")
    return `<g transform="translate(${x} ${y})"><rect width="${s}" height="${s}" rx="${r}" fill="#5e6ad2"/><g stroke="#fff" stroke-width="${s * 0.075}" stroke-linecap="round"><path d="M${s * 0.26} ${s * 0.5} ${s * 0.5} ${s * 0.74}M${s * 0.28} ${s * 0.34} ${s * 0.66} ${s * 0.72}M${s * 0.4} ${s * 0.26} ${s * 0.74} ${s * 0.6}M${s * 0.58} ${s * 0.26} ${s * 0.74} ${s * 0.42}"/></g></g>`;
  if (kind === "jira")
    return `<g transform="translate(${x} ${y})"><rect width="${s}" height="${s}" rx="${r}" fill="#2684ff"/><g fill="#fff"><path d="M${s * 0.5} ${s * 0.2} ${s * 0.72} ${s * 0.42} ${s * 0.5} ${s * 0.64} ${s * 0.28} ${s * 0.42}z" opacity=".95"/><path d="M${s * 0.5} ${s * 0.5} ${s * 0.66} ${s * 0.66} ${s * 0.5} ${s * 0.82} ${s * 0.34} ${s * 0.66}z" opacity=".6"/></g></g>`;
  // checks: a failed check
  return `<g transform="translate(${x} ${y})"><rect width="${s}" height="${s}" rx="${r}" fill="#24292f"/><g stroke="#ff8a8a" stroke-width="${s * 0.08}" stroke-linecap="round"><path d="M${s * 0.34} ${s * 0.34} ${s * 0.66} ${s * 0.66}M${s * 0.66} ${s * 0.34} ${s * 0.34} ${s * 0.66}"/></g></g>`;
}
const SOURCE = { github: "GitHub Issues", linear: "Linear", jira: "Jira", checks: "Failing checks" };

// ------------------------------------------------------------------ pieces of a line
const crate = (x, y, c, { s = 14, ghost = false } = {}) =>
  `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="${s * 0.24}" fill="${ghost ? "#fff" : c}" stroke="${ghost ? C.idle : "none"}" stroke-dasharray="${ghost ? "2 2" : ""}"/>` +
  (ghost ? "" : `<path d="M${x + s * 0.25} ${y + s * 0.38}h${s * 0.5}" stroke="#fff" stroke-opacity=".7" stroke-width="1.4" stroke-linecap="round"/>`);

function belt(x1, x2, y, { off = false } = {}) {
  let ticks = "";
  for (let x = x1 + 8; x < x2 - 4; x += 12) ticks += `<path d="M${x} ${y + 3}v6" />`;
  return `<g><rect x="${x1}" y="${y}" width="${x2 - x1}" height="12" rx="6" fill="${off ? "#f1f1f4" : "#e9e9f1"}" stroke="${off ? "#e4e4ea" : "#d6d6e2"}"/>
    <g stroke="${off ? "#dedee6" : "#c4c4d4"}" stroke-width="1.5" stroke-linecap="round" class="${off ? "" : "roll"}">${ticks}</g></g>`;
}

// boxes moving on a belt: [{x, c}] with motion marks behind the moving ones
const onBelt = (items, y) => items.map(({ x, c, still }) =>
  (still ? "" : `<path d="M${x - 9} ${y - 9}h5M${x - 12} ${y - 5}h8" stroke="${c}" stroke-opacity=".35" stroke-width="1.5" stroke-linecap="round"/>`) + crate(x, y - 14, c)).join("");

function lamp(x, y, c, { pulse = false } = {}) {
  return `<path d="M${x} ${y + 7}v9" stroke="#c9c9d6" stroke-width="2"/>` +
    (pulse ? `<circle cx="${x}" cy="${y}" r="11" fill="${c}" opacity=".18"/>` : "") +
    `<circle cx="${x}" cy="${y}" r="6" fill="${c}" stroke="#fff" stroke-width="2"/>`;
}

// a station: a machine the belt runs through. bench = how many it works on, of how many it may.
function station(cx, top, { name, ic, state = "work", bench = 0, of = 3, who, focus = false, w = 138 }) {
  const c = { work: C.work, ask: C.ask, bad: C.bad, idle: C.idle, done: C.done }[state];
  const x = cx - w / 2, h = 76;
  let slots = "";
  for (let i = 0; i < of; i++) slots += `<rect x="${x + 62 + i * 15}" y="${top + 45}" width="11" height="11" rx="3" fill="${i < bench ? c : "#fff"}" stroke="${i < bench ? "none" : "#d0d0dc"}"/>`;
  const inner = state === "work"
    ? `<g class="spin" style="transform-origin:${x + 31}px ${top + 38}px">${icon(ic, { x: x + 21, y: top + 28, c })}</g>`
    : icon(ic, { x: x + 21, y: top + 28, c: state === "idle" ? "#9a9cab" : c });
  return `<g class="st">
    ${focus ? `<rect x="${x - 7}" y="${top - 7}" width="${w + 14}" height="${h + 14}" rx="20" fill="none" stroke="${C.work}" stroke-width="2" stroke-dasharray="5 5"/>` : ""}
    ${lamp(cx, top - 16, c, { pulse: state === "ask" || state === "bad" })}
    <rect x="${x}" y="${top}" width="${w}" height="${h}" rx="14" fill="#fff" stroke="${state === "bad" ? "#f1b5b7" : state === "ask" ? "#f3d59a" : "#d9d9e4"}" stroke-width="1.5"/>
    <rect x="${x + 10}" y="${top + 17}" width="42" height="42" rx="11" fill="${c}" fill-opacity=".1"/>
    ${inner}
    <text x="${x + 62}" y="${top + 34}" class="t13b">${name}</text>
    ${slots}
    ${who ? `<g><circle cx="${x + w - 16}" cy="${top + 16}" r="10" fill="${C.ask}"/><text x="${x + w - 16}" y="${top + 20}" class="t10w" text-anchor="middle">${who}</text></g>` : ""}
  </g>`;
}

function dockIn(cx, top, kind, waiting) {
  let stack = "";
  for (let i = 0; i < Math.min(waiting, 6); i++) stack += crate(cx + 54 + (i % 3) * 16, top + 32 - Math.floor(i / 3) * 16, C.idle);
  return `<rect x="${cx - 44}" y="${top}" width="88" height="76" rx="14" fill="#fff" stroke="#d9d9e4" stroke-width="1.5"/>
    ${mark(kind, cx - 15, top + 13, 30)}<text x="${cx}" y="${top + 62}" class="t11" text-anchor="middle">${SOURCE[kind]}</text>
    ${stack}${waiting > 6 ? `<text x="${cx + 104}" y="${top + 10}" class="t11" >+${waiting - 6}</text>` : ""}`;
}

function dockOut(cx, top, n, { off = false } = {}) {
  let stack = "";
  for (let i = 0; i < Math.min(n, 8); i++) stack += crate(cx - 30 + (i % 4) * 16, top + 44 - Math.floor(i / 4) * 16, off ? C.idle : C.done);
  return `<rect x="${cx - 44}" y="${top}" width="88" height="76" rx="14" fill="${off ? "#fafafb" : "#f1faf5"}" stroke="${off ? "#e1e1ea" : "#bfe5d0"}" stroke-width="1.5"/>
    ${stack}<text x="${cx}" y="${top + 71}" class="t11" text-anchor="middle" fill="${off ? C.mute : "#1c7a4d"}">${n ? "merged" : "nothing yet"}</text>`;
}

const spark = (pts, c, w = 96, h = 26) => {
  const max = Math.max(...pts), step = w / (pts.length - 1);
  const xy = pts.map((p, i) => `${(i * step).toFixed(1)},${(h - 3 - (p / max) * (h - 6)).toFixed(1)}`);
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polygon points="0,${h} ${xy.join(" ")} ${w},${h}" fill="${c}" opacity=".12"/><polyline points="${xy.join(" ")}" fill="none" stroke="${c}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
};

const ring = (cx, cy, r, pct, c, { w = 6, track = "#ececf2" } = {}) => {
  const L = 2 * Math.PI * r;
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${track}" stroke-width="${w}"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${(L * pct).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>`;
};

// ------------------------------------------------------------------ shell
function shell(on, body, { needs = 2, team = false } = {}) {
  const tab = (n, extra = "") => `<a class="${on === n ? "on" : ""}">${n}${extra}</a>`;
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="floor.css"></head><body>
<header class="bar">
  <div class="brand"><span class="logo">現</span>Genba</div>
  <nav class="tabs">${tab("Floor")}${tab("Needs you", needs ? `<i>${needs}</i>` : "")}${tab("Numbers")}${tab("Sources")}${tab("Settings")}</nav>
  <div class="right">
    <span class="chip"><b class="ok"></b>${team ? "genba.acme.dev · Ana" : "This Mac · only you"}</span>
    <span class="chip"><b class="ok"></b>Sensei · $212 left</span>
    <a class="stop">■ Stop all lines</a>
  </div>
</header>
<main>${body}</main>
<div class="mock">Mock-up · made-up data</div>
</body></html>`;
}

const pages = {};

// ================================================================== 1 the floor
function lane({ name, kind, state, pill, out, pts, color, body, off = false }) {
  return `<section class="lane ${off ? "off" : ""}">
    <div class="who">
      <div class="nm">${name}</div>
      <div class="pill ${state}">${pill}</div>
      <div class="sp">${spark(pts, color)}<span><b>${out}</b> out today</span></div>
    </div>
    <svg class="pic" width="1040" height="168" viewBox="0 0 1040 168">${body}</svg>
  </section>`;
}

const T = 58, BY = 104; // station top, belt y inside a lane
const lane1 = dockIn(56, T, "github", 9) + belt(104, 924, BY) +
  onBelt([{ x: 372, c: C.work }, { x: 590, c: C.work }, { x: 616, c: C.work }, { x: 838, c: C.done }], BY) +
  `<path d="M710 ${T + 86}c0 26-230 26-230 0" fill="none" stroke="${C.idle}" stroke-width="1.5" stroke-dasharray="4 4"/><path d="m476 ${T + 92} 4-7 4 7" fill="none" stroke="${C.idle}" stroke-width="1.5"/>` +
  station(250, T, { name: "Triage", ic: "triage", bench: 1 }) +
  station(480, T, { name: "Build", ic: "build", bench: 3, focus: true }) +
  station(710, T, { name: "Review", ic: "review", state: "ask", bench: 2, who: "A" }) +
  dockOut(968, T, 7) +
  // the pointer, and what a click does
  `<g transform="translate(548 ${T + 58})">${icon("hand", { s: 26, c: C.ink, w: 1.5 })}</g>
   <g transform="translate(499 4)"><rect width="194" height="34" rx="10" fill="${C.ink}"/><path d="M40 34l7 7 7-7z" fill="${C.ink}"/>${icon("zoom", { x: 10, y: 8, s: 18, c: "#fff" })}<text x="36" y="22" class="t12w">Click a station to open it</text></g>`;

const lane2 = dockIn(56, T, "linear", 4) + belt(104, 924, BY) +
  onBelt([{ x: 386, c: C.work }, { x: 846, c: C.done }, { x: 872, c: C.done }], BY) +
  station(250, T, { name: "Reproduce", ic: "run", bench: 2 }) +
  station(480, T, { name: "Fix", ic: "build", bench: 1 }) +
  station(710, T, { name: "Review", ic: "review", state: "idle", bench: 0 }) +
  dockOut(968, T, 5);

const lane3 = dockIn(56, T, "checks", 3) + belt(104, 924, BY, { off: true }) +
  onBelt([{ x: 372, c: C.bad, still: true }], BY) +
  station(250, T, { name: "Read it", ic: "read", state: "idle", bench: 0 }) +
  station(480, T, { name: "Fix", ic: "build", state: "bad", bench: 1 }) +
  station(710, T, { name: "Review", ic: "review", state: "idle", bench: 0 }) +
  dockOut(968, T, 0, { off: true }) +
  `<g transform="translate(500 2)"><rect width="190" height="36" rx="10" fill="#fff" stroke="#f1b5b7"/><circle cx="16" cy="18" r="5" fill="${C.bad}"/><text x="30" y="22" class="t12">Same failure 3 times</text><text x="178" y="22" class="t12l" text-anchor="end">Look</text></g>`;

pages["1-floor"] = shell("Floor", `
  <div class="head"><h1>The floor</h1>
    <div class="legend"><span><b style="background:${C.work}"></b>working</span><span><b style="background:${C.ask}"></b>needs you</span><span><b style="background:${C.bad}"></b>stopped</span><span><b style="background:${C.done}"></b>merged</span><span><b style="background:${C.idle}"></b>waiting</span></div>
    <a class="btn primary">${`<svg width="14" height="14" viewBox="0 0 20 20">${icon("plus", { c: "#fff", w: 2.2 })}</svg>`} New line</a></div>
  <div class="floor">
    ${lane({ name: "Issues to pull requests", kind: "github", state: "ask", pill: "Review needs Ana", out: 7, pts: [2, 3, 3, 5, 4, 6, 7], color: C.done, body: lane1 })}
    ${lane({ name: "Bugs from Linear", kind: "linear", state: "work", pill: "Flowing", out: 5, pts: [1, 2, 4, 3, 4, 5, 5], color: C.done, body: lane2 })}
    ${lane({ name: "Fix failing checks", kind: "checks", state: "bad", pill: "Stopped itself", out: 0, pts: [3, 4, 2, 3, 1, 0, 0], color: C.bad, body: lane3, off: true })}
    <section class="lane ghost"><div class="who"></div><div class="new">${`<svg width="22" height="22" viewBox="0 0 20 20">${icon("plus", { c: C.work, w: 1.8 })}</svg>`}<span>Start a line from</span>
      <svg width="34" height="30">${mark("github", 2, 1, 28)}</svg><svg width="34" height="30">${mark("linear", 2, 1, 28)}</svg><svg width="34" height="30">${mark("jira", 2, 1, 28)}</svg></div></section>
  </div>`);

// ================================================================== 2 a station, opened
function miniLine(sel) {
  const names = ["Triage", "Build", "Review"];
  let s = `<svg width="560" height="44" viewBox="0 0 560 44">` + belt(40, 520, 18) + `<g>${mark("github", 8, 8, 28)}</g>`;
  names.forEach((n, i) => {
    const x = 120 + i * 130, on = n === sel;
    s += `<rect x="${x}" y="6" width="100" height="32" rx="10" fill="${on ? C.work : "#fff"}" stroke="${on ? C.work : "#d9d9e4"}" stroke-width="1.5"/><text x="${x + 50}" y="26" text-anchor="middle" class="${on ? "t12w" : "t12"}">${n}</text>`;
  });
  s += crate(92, 10, C.work, { s: 12 }) + crate(232, 10, C.work, { s: 12 }) + crate(492, 10, C.done, { s: 12 });
  s += `<rect x="524" y="8" width="28" height="28" rx="8" fill="#f1faf5" stroke="#bfe5d0"/>${icon("check", { x: 529, y: 13, s: 18, c: C.done, w: 2 })}</svg>`;
  return s;
}

function bench(x, { id, title, pct, step, bar, mins, usd, tries }) {
  let segs = "";
  for (let i = 0; i < 5; i++) segs += `<rect x="${x + 22 + i * 36}" y="214" width="30" height="6" rx="3" fill="${i < bar ? C.work : "#e6e6ee"}"/>`;
  return `<g>
    <rect x="${x}" y="64" width="222" height="216" rx="16" fill="#fff" stroke="#d9d9e4" stroke-width="1.5"/>
    ${crate(x + 18, 82, C.work, { s: 18 })}<text x="${x + 44}" y="96" class="t13b">${id}</text>
    ${tries ? `<g transform="translate(${x + 172} 80)"><rect width="34" height="22" rx="11" fill="#f1efff"/>${icon("loop", { x: 3, y: 3, s: 16, c: C.work })}<text x="24" y="15" class="t11p" text-anchor="middle">${tries}</text></g>` : ""}
    <text x="${x + 18}" y="120" class="t12m">${title}</text>
    ${ring(x + 111, 162, 26, pct, C.work)}<g class="spin" style="transform-origin:${x + 111}px 162px">${icon("build", { x: x + 101, y: 152, c: C.work })}</g>
    <text x="${x + 111}" y="206" class="t12" text-anchor="middle">${step}</text>${segs}
    ${icon("clock", { x: x + 22, y: 236, s: 16, c: C.mute })}<text x="${x + 42}" y="248" class="t12m">${mins} min</text>
    ${icon("coin", { x: x + 122, y: 236, s: 16, c: C.mute })}<text x="${x + 142}" y="248" class="t12m">$${usd}</text>
  </g>`;
}

const bars = (vals, c, w = 190, h = 54) => {
  const max = Math.max(...vals), bw = w / vals.length - 4;
  return vals.map((v, i) => `<rect x="${(i * (bw + 4)).toFixed(1)}" y="${(h - (v / max) * h).toFixed(1)}" width="${bw.toFixed(1)}" height="${((v / max) * h).toFixed(1)}" rx="3" fill="${c}" opacity="${i === vals.length - 1 ? 1 : 0.45}"/>`).join("");
};

const toggle = (on) => `<span class="tg ${on ? "on" : ""}"><i></i></span>`;

pages["2-station"] = shell("Floor", `
  <div class="crumbs"><a>Floor</a><b>›</b><a>Issues to pull requests</a><b>›</b><span>Build</span>
    <div class="mini">${miniLine("Build")}</div>
    <nav class="seg"><a class="on">Now</a><a>History</a><a>Rules</a></nav></div>
  <svg class="wedge" width="1232" height="40" viewBox="0 0 1232 40"><path d="M561 0h100l271 40H0z" fill="${C.work}" opacity=".07"/></svg>
  <div class="open">
    <div class="machine">
      <svg width="932" height="300" viewBox="0 0 932 300">
        <g transform="translate(0 6)">${lamp(26, 22, C.work, { pulse: true })}</g>
        <text x="46" y="34" class="t18b">Build</text><text x="110" y="34" class="t13m">makes the change and runs the tests · passes when the tests pass</text>
        <text x="24" y="84" class="t11">WAITING</text>
        ${[0, 1, 2, 3].map((i) => crate(24, 96 + i * 30, C.idle, { s: 20 }) + `<text x="52" y="${111 + i * 30}" class="t12m">#${[488, 490, 491, 495][i]}</text>`).join("")}
        <path d="M100 172h18m-6-6 6 6-6 6" fill="none" stroke="${C.idle}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${bench(130, { id: "#482", title: "Discount rounds wrong", pct: 0.7, step: "Running the tests", bar: 4, mins: 6, usd: "1.10" })}
        ${bench(364, { id: "#479", title: "Export misses the last row", pct: 0.35, step: "Writing the change", bar: 2, mins: 3, usd: "0.40", tries: 2 })}
        ${bench(598, { id: "#485", title: "Timezone on due dates", pct: 0.12, step: "Reading the code", bar: 1, mins: 1, usd: "0.10" })}
        <path d="M828 172h18m-6-6 6 6-6 6" fill="none" stroke="${C.idle}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <text x="856" y="84" class="t11">PASSED</text>
        ${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => crate(856 + (i % 3) * 24, 96 + Math.floor(i / 3) * 24, C.done, { s: 18 })).join("")}
        <text x="856" y="200" class="t11">SENT BACK</text>${crate(856, 212, C.ask, { s: 18 })}${crate(880, 212, C.ask, { s: 18 })}
      </svg>
    </div>
    <aside class="ctl">
      <h3>Controls</h3>
      <div class="row"><span>Running</span>${toggle(true)}</div>
      <div class="row"><span>At once</span><span class="step"><a>−</a><b>3</b><a>+</a></span></div>
      <div class="row col"><span>Most an item may cost <em>$4.00</em></span><div class="sl"><i style="width:40%"></i><b style="left:40%"></b></div></div>
      <div class="row"><span>Ask me before it passes</span>${toggle(false)}</div>
      <a class="btn wide">${`<svg width="14" height="14" viewBox="0 0 20 20">${icon("plus", { w: 2 })}</svg>`} Send an item by hand</a>
      <a class="btn wide danger">■ Stop this station</a>
      <p class="kept">${`<svg width="13" height="13" viewBox="0 0 20 20">${icon("lock", { c: C.mute })}</svg>`} Limits are kept by Sensei.</p>
    </aside>
  </div>
  <div class="charts">
    <div class="card"><h4>Passes</h4><svg width="250" height="92" viewBox="0 0 250 92">${ring(46, 46, 32, 0.86, C.done, { w: 9 })}<text x="46" y="52" text-anchor="middle" class="t18b">86%</text><g transform="translate(104 22)">${spark([70, 74, 72, 80, 78, 84, 86], C.done, 136, 50).replace(/<svg[^>]*>|<\/svg>/g, "")}</g></svg></div>
    <div class="card"><h4>Time for an item <em>6 min</em></h4><svg width="250" height="92" viewBox="0 0 250 92"><g transform="translate(6 26)">${bars([9, 8, 11, 7, 8, 6, 7, 5, 6, 6], C.work, 236, 58)}</g></svg></div>
    <div class="card"><h4>Cost of an item <em>$1.40</em></h4><svg width="250" height="92" viewBox="0 0 250 92"><g transform="translate(6 22)">${spark([2.1, 1.9, 2.0, 1.7, 1.6, 1.5, 1.4], C.work, 236, 62).replace(/<svg[^>]*>|<\/svg>/g, "")}</g></svg></div>
    <div class="card"><h4>Why it sends back</h4><div class="hb"><span>Tests fail</span><i style="width:72%"></i></div><div class="hb"><span>Too big</span><i style="width:26%"></i></div><div class="hb"><span>Not clear</span><i style="width:13%"></i></div></div>
  </div>`);

// ================================================================== 3 an item's journey
function route() {
  const y = 96, stops = [
    { x: 70, kind: "src" }, { x: 290, name: "Triage", ic: "triage", s: "done", cost: "$0.12" },
    { x: 510, name: "Build", ic: "build", s: "done", cost: "$1.28", tries: 2 },
    { x: 730, name: "Review", ic: "review", s: "ask" }, { x: 950, name: "Pull request", ic: "pr", s: "next" }, { x: 1150, name: "Merged", ic: "check", s: "next" },
  ];
  let s = `<path d="M70 ${y}H730" stroke="${C.done}" stroke-width="6" stroke-linecap="round"/><path d="M730 ${y}H1150" stroke="${C.idle}" stroke-width="6" stroke-linecap="round" stroke-dasharray="2 12"/>`;
  s += `<path d="M470 ${y - 22}c0-34 80-34 80 0" fill="none" stroke="${C.work}" stroke-width="2" stroke-dasharray="4 4"/><text x="510" y="${y - 54}" text-anchor="middle" class="t11p">2 tries</text>`;
  [[180, "2 min"], [400, "11 min"], [620, "waiting 38 min"]].forEach(([x, t]) => { s += `<text x="${x}" y="${y - 14}" text-anchor="middle" class="t11">${t}</text>`; });
  for (const p of stops) {
    if (p.kind === "src") { s += mark("linear", p.x - 22, y - 22, 44) + `<text x="${p.x}" y="${y + 46}" text-anchor="middle" class="t12b">ENG-482</text><text x="${p.x}" y="${y + 62}" text-anchor="middle" class="t11">Linear</text>`; continue; }
    const c = p.s === "done" ? C.done : p.s === "ask" ? C.ask : C.idle;
    s += (p.s === "ask" ? `<circle cx="${p.x}" cy="${y}" r="34" fill="${C.ask}" opacity=".16"/>` : "") +
      `<circle cx="${p.x}" cy="${y}" r="22" fill="${p.s === "next" ? "#fff" : c}" stroke="${c}" stroke-width="3" ${p.s === "next" ? 'stroke-dasharray="3 4"' : ""}/>` +
      icon(p.s === "done" ? "check" : p.ic, { x: p.x - 10, y: y - 10, c: p.s === "next" ? "#a9abba" : "#fff", w: 2 }) +
      `<text x="${p.x}" y="${y + 46}" text-anchor="middle" class="${p.s === "next" ? "t12m" : "t12b"}">${p.name}</text>` +
      (p.cost ? `<text x="${p.x}" y="${y + 62}" text-anchor="middle" class="t11">${p.cost}</text>` : "") +
      (p.s === "ask" ? `<text x="${p.x}" y="${y + 62}" text-anchor="middle" class="t11a">asks you</text>` : "");
  }
  return `<svg width="1232" height="176" viewBox="0 0 1232 176">${s}</svg>`;
}
const fileBar = (name, add, del) => `<div class="fb"><code>${name}</code><span>${"<i></i>".repeat(add)}${"<i class='d'></i>".repeat(del)}</span></div>`;

pages["3-item"] = shell("Floor", `
  <div class="crumbs"><a>Floor</a><b>›</b><a>Bugs from Linear</a><b>›</b><span>ENG-482 Discount rounds wrong on invoice totals</span>
    <nav class="seg"><a class="on">Journey</a><a>The change</a><a>On Sensei</a></nav></div>
  <div class="card route">${route()}</div>
  <div class="three">
    <div class="card"><h4>Checked</h4>
      <div class="ev ok">${`<svg width="16" height="16" viewBox="0 0 20 20">${icon("check", { c: C.done, w: 2.2 })}</svg>`}214 tests pass, 3 new</div>
      <div class="ev ok">${`<svg width="16" height="16" viewBox="0 0 20 20">${icon("check", { c: C.done, w: 2.2 })}</svg>`}The invoice of the issue now totals right</div>
      <div class="ev ok">${`<svg width="16" height="16" viewBox="0 0 20 20">${icon("check", { c: C.done, w: 2.2 })}</svg>`}No other caller changed</div>
      <h4 style="margin-top:14px">Not sure of</h4>
      <div class="ev un">${`<svg width="16" height="16" viewBox="0 0 20 20">${icon("q", { c: C.ask, w: 2 })}</svg>`}Invoices already sent keep the old total</div>
    </div>
    <div class="card"><h4>The change <em>3 files</em></h4>
      ${fileBar("billing/totals.py", 9, 3)}${fileBar("billing/rounding.py", 5, 1)}${fileBar("tests/test_totals.py", 14, 0)}
      <a class="lnk">Read it</a>
    </div>
    <div class="card ask"><h4>Review asks you</h4><p class="qq">Open the pull request?</p>
      <a class="btn primary wide">Open it <kbd>A</kbd></a><a class="btn wide">Say what to change <kbd>C</kbd></a><a class="btn wide">Do not open it <kbd>R</kbd></a>
    </div>
  </div>`, { needs: 2 });

// ================================================================== 4 start from where the work is
const srcTile = (kind, state, sub, on) => `<div class="src ${on ? "on" : ""}"><svg width="40" height="40">${mark(kind, 0, 0, 40)}</svg><div><b>${SOURCE[kind]}</b><span>${sub}</span></div>${state === "ok" ? `<em class="okc">${`<svg width="14" height="14" viewBox="0 0 20 20">${icon("check", { c: C.done, w: 2.4 })}</svg>`}</em>` : `<em class="go">Connect</em>`}</div>`;
const col = (name, n, on, filled) => `<div class="kc ${on ? "on" : ""}"><b>${name}</b>${Array.from({ length: n }, (_, i) => `<i class="${on && i < filled ? "p" : ""}"></i>`).join("")}</div>`;
function tmpl(name, steps, on) {
  let s = `<svg width="300" height="46" viewBox="0 0 300 46">` + belt(6, 294, 20);
  const gap = 288 / steps.length;
  steps.forEach(([n, ic], i) => { const x = 6 + gap * i + gap / 2; s += `<rect x="${x - 38}" y="6" width="76" height="34" rx="10" fill="#fff" stroke="${on ? C.work : "#d9d9e4"}" stroke-width="1.5"/>${icon(ic, { x: x - 32, y: 14, s: 16, c: on ? C.work : C.mute })}<text x="${x - 12}" y="27" class="t11k">${n}</text>`; });
  return `<div class="tp ${on ? "on" : ""}"><b>${name}</b>${s}</svg></div>`;
}

pages["4-start"] = shell("Sources", `
  <div class="head"><h1>Start a line where the work already is</h1></div>
  <div class="steps">
    <div class="stp"><div class="num">1</div><h3>Where is the work?</h3>
      ${srcTile("github", "ok", "acme/app · 14 open", false)}${srcTile("linear", "ok", "Acme · Engineering", true)}${srcTile("jira", "", "Sign in with Atlassian", false)}
    </div>
    <div class="stp"><div class="num">2</div><h3>Which work?</h3>
      <div class="kan">${col("Backlog", 7, false, 0)}${col("Todo", 6, true, 4)}${col("In progress", 3, false, 0)}${col("Done", 5, false, 0)}</div>
      <div class="pick"><span class="chipp on">Todo</span><span class="chipp on">label: bug</span><span class="chipp">+ filter</span></div>
      <div class="or"><span>or</span></div>
      <div class="pick"><span class="chipp">Whatever is assigned to Sensei</span></div>
    </div>
    <div class="stp"><div class="num">3</div><h3>What should happen to it?</h3>
      ${tmpl("Fix it", [["Triage", "triage"], ["Build", "build"], ["Review", "review"]], true)}
      ${tmpl("Reproduce it first", [["Run", "run"], ["Fix", "build"], ["Review", "review"]], false)}
      ${tmpl("Only sort it", [["Triage", "triage"], ["Comment", "read"]], false)}
    </div>
  </div>
  <div class="trybar">
    <div class="tl"><b>Try it on 3 of the 9</b><span>Nothing is opened. Nothing in Linear changes.</span></div>
    <div class="its"><span>${`<svg width="14" height="14">${crate(0, 0, C.idle)}</svg>`}ENG-482</span><span>${`<svg width="14" height="14">${crate(0, 0, C.idle)}</svg>`}ENG-479</span><span>${`<svg width="14" height="14">${crate(0, 0, C.idle)}</svg>`}ENG-471</span></div>
    <a class="btn primary big">Try it · about $2.10</a>
  </div>`);

// ================================================================== 5 what the try showed
const TT = 64, TB = 110;
const tryLine = dockIn(56, TT, "linear", 0) + belt(104, 1090, TB) +
  station(290, TT, { name: "Triage", ic: "triage", state: "ask", bench: 1 }) +
  station(560, TT, { name: "Build", ic: "build", state: "done", bench: 0 }) +
  station(830, TT, { name: "Review", ic: "review", state: "done", bench: 0 }) +
  `<rect x="1090" y="${TT}" width="110" height="76" rx="14" fill="#f1faf5" stroke="#bfe5d0" stroke-width="1.5"/>${crate(1112, TT + 22, C.done, { s: 22 })}${crate(1142, TT + 22, C.done, { s: 22 })}<text x="1145" y="${TT + 66}" text-anchor="middle" class="t11" fill="#1c7a4d">ready to open</text>` +
  `<g transform="translate(206 0)"><rect width="168" height="34" rx="10" fill="#fff" stroke="#f3d59a"/><path d="M78 34l7 8 7-8z" fill="#fff" stroke="#f3d59a"/>${icon("q", { x: 10, y: 7, c: C.ask, w: 2 })}<text x="36" y="22" class="t12">Which currency?</text></g>`;
const res = (id, title, state, add, del, tests) => `<div class="card res ${state}">
    <div class="rh">${`<svg width="18" height="18">${crate(0, 0, state === "ok" ? C.done : C.ask, { s: 18 })}</svg>`}<b>${id}</b><span>${title}</span></div>
    ${state === "ok" ? `<div class="rb"><svg width="64" height="64" viewBox="0 0 64 64">${ring(32, 32, 24, 1, C.done, { w: 7 })}${icon("check", { x: 22, y: 22, c: C.done, w: 2.4 })}</svg><div><div class="fb n"><span>${"<i></i>".repeat(add)}${"<i class='d'></i>".repeat(del)}</span></div><em>${tests} tests pass</em><a class="lnk">Look at the change</a></div></div>`
    : `<div class="rb"><svg width="64" height="64" viewBox="0 0 64 64">${ring(32, 32, 24, 0.25, C.ask, { w: 7 })}${icon("q", { x: 22, y: 22, c: C.ask, w: 2.2 })}</svg><div><em>Stopped at Triage. It would ask the person who wrote it.</em><a class="lnk">Read the question</a></div></div>`}
  </div>`;

pages["5-try"] = shell("Sources", `
  <div class="head"><h1>The try</h1><span class="sub">3 real issues from Linear · nothing opened · 7 min · $1.92</span></div>
  <div class="card tryp"><svg width="1232" height="170" viewBox="0 0 1232 170">${tryLine}</svg></div>
  <div class="three">
    ${res("ENG-482", "Discount rounds wrong", "ok", 12, 2, 214)}${res("ENG-479", "Export misses the last row", "ok", 5, 1, 211)}${res("ENG-471", "Totals off for some customers", "q")}
  </div>
  <div class="trybar">
    <div class="tl"><b>2 of 3 would be pull requests now</b><span>From here on: about $0.96 an issue, at most $4.</span></div>
    <a class="btn big">Change the line</a><a class="btn primary big">Turn the line on</a>
  </div>`);

// ================================================================== 6 numbers
function stacked() {
  const d = [[3, 1, 0], [4, 1, 0], [2, 2, 1], [5, 1, 0], [6, 1, 0], [4, 2, 0], [1, 0, 0], [2, 0, 0], [6, 2, 1], [7, 1, 0], [8, 2, 0], [7, 1, 1], [9, 2, 0], [12, 2, 0]];
  const H = 150, k = 10, bw = 26;
  return d.map(([a, b, c], i) => { const x = 10 + i * 38; let y = H; const seg = (v, col) => { const h = v * k; y -= h; return v ? `<rect x="${x}" y="${y}" width="${bw}" height="${h - 2}" rx="4" fill="${col}"/>` : ""; }; return seg(a, C.done) + seg(b, C.ask) + seg(c, C.bad); }).join("") +
    `<path d="M4 ${H + 2}H548" stroke="${C.line}"/>`;
}
function funnel() {
  // widths are counts; each stage loses some downward
  const st = [["In", 120], ["Triage", 104], ["Build", 88], ["Review", 80], ["Merged", 71]], k = 0.9, x0 = 14, gap = 122, top = 30;
  let s = "";
  st.forEach(([n, v], i) => {
    const x = x0 + i * gap, h = v * k;
    s += `<rect x="${x}" y="${top}" width="34" height="${h}" rx="6" fill="${i === 4 ? C.done : C.work}"/><text x="${x + 17}" y="${top - 8}" text-anchor="middle" class="t12b">${n}</text>`;
    if (i < 4) {
      const nh = st[i + 1][1] * k;
      s += `<path d="M${x + 34} ${top}C${x + 90} ${top} ${x + 72} ${top} ${x + gap} ${top}V${top + nh}C${x + 72} ${top + nh} ${x + 90} ${top + nh} ${x + 34} ${top + nh}z" fill="${i === 3 ? C.done : C.work}" opacity=".16"/>`;
      s += `<path d="M${x + 34} ${top + nh}C${x + 70} ${top + nh} ${x + 60} ${top + h + 26} ${x + 86} ${top + h + 26}" fill="none" stroke="${C.ask}" stroke-width="${Math.max(2, (h - nh) * 0.5)}" stroke-linecap="round" opacity=".55"/>`;
      s += `<text x="${x + 92}" y="${top + h + 30}" class="t11">${["not clear", "tests fail", "you said no", "waiting"][i]}</text>`;
    }
  });
  return s;
}
function area(pts, c, w, h) {
  const max = Math.max(...pts) * 1.1, step = w / (pts.length - 1);
  const xy = pts.map((p, i) => `${(i * step).toFixed(1)},${(h - (p / max) * h).toFixed(1)}`);
  return `<polygon points="0,${h} ${xy.join(" ")} ${w},${h}" fill="${c}" opacity=".12"/><polyline points="${xy.join(" ")}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${w}" cy="${(h - (pts[pts.length - 1] / max) * h).toFixed(1)}" r="5" fill="${c}" stroke="#fff" stroke-width="2"/>`;
}
function donut() {
  const parts = [[0.61, C.ask], [0.22, C.work], [0.17, C.idle]], r = 58, L = 2 * Math.PI * r; let off = 0, s = "";
  for (const [p, c] of parts) { s += `<circle cx="80" cy="84" r="${r}" fill="none" stroke="${c}" stroke-width="22" stroke-dasharray="${(L * p - 3).toFixed(1)} ${L.toFixed(1)}" stroke-dashoffset="${(-L * off).toFixed(1)}" transform="rotate(-90 80 84)"/>`; off += p; }
  return s + `<text x="80" y="80" text-anchor="middle" class="t18b">61%</text><text x="80" y="98" text-anchor="middle" class="t11">waiting for you</text>`;
}

pages["6-numbers"] = shell("Numbers", `
  <div class="head"><h1>Numbers</h1>
    <nav class="seg"><a>7 days</a><a class="on">14 days</a><a>90 days</a></nav>
    <div class="pick"><span class="chipp on">All lines</span><span class="chipp">Issues to pull requests</span><span class="chipp">Bugs from Linear</span><span class="chipp">Fix failing checks</span></div></div>
  <div class="grid">
    <div class="card"><h4>Out each day <span class="lg"><b style="background:${C.done}"></b>merged<b style="background:${C.ask}"></b>sent back<b style="background:${C.bad}"></b>stopped</span></h4><svg width="560" height="170" viewBox="0 0 560 170">${stacked()}</svg></div>
    <div class="card"><h4>Where items go</h4><svg width="560" height="186" viewBox="0 0 560 186">${funnel()}</svg></div>
    <div class="card"><h4>Cost of a merged pull request <em>$1.38</em></h4><svg width="560" height="170" viewBox="0 0 560 170"><g transform="translate(8 14)">${area([2.1, 2.2, 1.9, 2.0, 1.8, 1.9, 1.7, 1.6, 1.7, 1.5, 1.5, 1.4, 1.45, 1.38], C.work, 540, 140)}</g></svg></div>
    <div class="card"><h4>Where the time goes</h4><div class="dn"><svg width="160" height="168" viewBox="0 0 160 168">${donut()}</svg>
      <div class="dl"><span><b style="background:${C.ask}"></b>Waiting for a person</span><span><b style="background:${C.work}"></b>Sensei working</span><span><b style="background:${C.idle}"></b>Waiting for checks</span>
      <p>The line is quick. The answers are slow. <a class="lnk">Who is asked</a></p></div></div></div>
  </div>`);

// ================================================================== 7 needs you
const SC = { work: C.work, ask: C.ask, bad: C.bad, idle: C.idle, done: C.done };
function tiny(states, w = 96) {
  const gap = (w - 16) / (states.length - 1);
  return `<svg width="${w}" height="16" viewBox="0 0 ${w} 16"><path d="M8 8H${w - 8}" stroke="#d6d6e2" stroke-width="3" stroke-linecap="round"/>` +
    states.map((st, i) => (st === "ask" || st === "bad" ? `<circle cx="${8 + i * gap}" cy="8" r="8" fill="${SC[st]}" opacity=".2"/>` : "") + `<circle cx="${8 + i * gap}" cy="8" r="5" fill="${SC[st]}" stroke="#fff" stroke-width="1.5"/>`).join("") + `</svg>`;
}
const nq = (kind, id, title, what, states, on, dim) => `<div class="nq ${kind} ${on ? "on" : ""} ${dim ? "dim" : ""}"><div class="nt">${tiny(states)}<em>${what}</em></div><b>${id}</b><span>${title}</span></div>`;
function routeSmall() {
  const y = 34, st = [[40, "src"], [190, "done", "Triage"], [340, "done", "Build"], [490, "ask", "Review"], [640, "next", "Pull request"], [760, "next", "Merged"]];
  let s = `<path d="M40 ${y}H490" stroke="${C.done}" stroke-width="5" stroke-linecap="round"/><path d="M490 ${y}H760" stroke="${C.idle}" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 10"/>`;
  for (const [x, k, n] of st) {
    if (k === "src") { s += mark("linear", x - 15, y - 15, 30); continue; }
    const c = k === "done" ? C.done : k === "ask" ? C.ask : C.idle;
    s += (k === "ask" ? `<circle cx="${x}" cy="${y}" r="24" fill="${C.ask}" opacity=".16"/>` : "") + `<circle cx="${x}" cy="${y}" r="15" fill="${k === "next" ? "#fff" : c}" stroke="${c}" stroke-width="2.5" ${k === "next" ? 'stroke-dasharray="3 4"' : ""}/>` +
      icon(k === "done" ? "check" : k === "ask" ? "review" : k === "next" && n === "Merged" ? "check" : "pr", { x: x - 8, y: y - 8, s: 16, c: k === "next" ? "#a9abba" : "#fff", w: 2 }) +
      `<text x="${x}" y="${y + 36}" text-anchor="middle" class="${k === "next" ? "t11" : "t12b"}">${n}</text>`;
  }
  return `<svg width="800" height="84" viewBox="0 0 800 84">${s}</svg>`;
}
const tick = (c, name) => `<svg width="16" height="16" viewBox="0 0 20 20">${icon(name, { c, w: 2.2 })}</svg>`;

pages["7-needs-you"] = shell("Needs you", `
  <div class="head"><h1>Needs you</h1><nav class="seg"><a class="on">Mine 2</a><a>Everyone's 5</a></nav>
    <div class="legend"><span><b style="background:${C.ask}"></b>a station asks</span><span><b style="background:${C.bad}"></b>a line stopped</span><span><b style="background:${C.work}"></b>a line earned more</span></div></div>
  <div class="nyg">
    <div class="nql">
      ${nq("ask", "ENG-482", "Discount rounds wrong", "Review · 38 min", ["done", "done", "ask"], true)}
      ${nq("bad", "Fix failing checks", "Same failure 3 times", "Stopped · 1 h", ["idle", "bad", "idle"], false)}
      <div class="nsep">Asked of others</div>
      ${nq("ask", "#466", "Wrong currency on refunds", "Review · Leo · 2 h", ["done", "done", "ask"], false, true)}
      ${nq("work", "Issues to pull requests", "38 of 41 merged untouched", "May it merge? · Mia", ["done", "done", "done"], false, true)}
      ${nq("ask", "Weekly updates", "Major version of the PDF library", "Update · Leo · Mon", ["done", "ask"], false, true)}
    </div>
    <div class="card nqd">
      <div class="rh">${`<svg width="20" height="20">${crate(0, 0, C.ask, { s: 20 })}</svg>`}<b style="font-size:15px">ENG-482</b><span>Discount rounds wrong on invoice totals</span><a class="lnk" style="margin-left:auto">Open the journey</a></div>
      <div class="nqr">${routeSmall()}</div>
      <div class="nq2">
        <div><h4>Checked</h4>
          <div class="ev">${tick(C.done, "check")}214 tests pass, 3 new</div><div class="ev">${tick(C.done, "check")}The invoice now totals right</div><div class="ev">${tick(C.done, "check")}No other caller changed</div>
          <h4 style="margin-top:12px">Not sure of</h4><div class="ev">${tick(C.ask, "q")}Invoices already sent keep the old total</div></div>
        <div><h4>The change <em>3 files</em></h4>${fileBar("billing/totals.py", 9, 3)}${fileBar("billing/rounding.py", 5, 1)}${fileBar("tests/test_totals.py", 14, 0)}<a class="lnk">Read it</a></div>
      </div>
      <div class="nqa"><p class="qq">Open the pull request?</p>
        <a class="btn primary big">Open it <kbd>A</kbd></a><a class="btn big">Say what to change <kbd>C</kbd></a><a class="btn big">Do not open it <kbd>R</kbd></a></div>
    </div>
  </div>`, { team: true });

// ================================================================== 8 team and server
function asked() {
  const lines = [["github", "Issues to pull requests", ["Triage", "Build", "Review"], 60], ["linear", "Bugs from Linear", ["Reproduce", "Fix", "Review"], 190], ["checks", "Fix failing checks", ["Read it", "Fix", "Review"], 320]];
  const people = [["A", "Ana Souza", 3, 46, "#6d5df6"], ["L", "Leo Park", 2, 136, "#2fa36b"], ["M", "Mia Chen", 3, 226, "#e5884d"], ["R", "Ravi Shah", 2, 316, "#2684ff"], ["S", "Sam Ortiz", 1, 406, "#9a9cab"]];
  // [line index, station index, person index, kind]
  const edges = [[0, 2, 0, "ask"], [1, 2, 1, "ask"], [2, 2, 1, "ask"], [0, 3, 2, "stop"], [1, 3, 0, "stop"], [2, 3, 3, "stop"]];
  let s = "";
  lines.forEach(([kind, name, st, y]) => {
    s += `<rect x="0" y="${y - 30}" width="330" height="92" rx="14" fill="#fff" stroke="#e1e1ea"/>${mark(kind, 14, y - 16, 26)}<text x="50" y="${y + 2}" class="t13b">${name}</text>` + belt(20, 310, y + 30);
    st.forEach((n, i) => { const x = 62 + i * 96; s += `<rect x="${x - 34}" y="${y + 20}" width="68" height="30" rx="9" fill="#fff" stroke="${i === 2 ? C.ask : "#d9d9e4"}" stroke-width="1.5"/><text x="${x}" y="${y + 40}" text-anchor="middle" class="t11k">${n}</text>`; });
    s += `<circle cx="318" cy="${y - 14}" r="7" fill="${C.bad}" opacity=".9"/>`;
  });
  for (const [li, si, pi, kind] of edges) {
    const y1 = si === 3 ? lines[li][3] - 14 : lines[li][3] + 35, x1 = si === 3 ? 326 : 62 + si * 96 + 34, y2 = people[pi][3], c = kind === "ask" ? C.ask : C.bad;
    s += `<path d="M${x1} ${y1}C${x1 + 150} ${y1} 420 ${y2} 546 ${y2}" fill="none" stroke="${c}" stroke-width="${kind === "ask" ? 2.5 : 1.5}" ${kind === "stop" ? 'stroke-dasharray="4 5"' : ""} opacity=".75"/>`;
  }
  people.forEach(([ini, name, role, y, col]) => {
    s += `<circle cx="572" cy="${y}" r="24" fill="${col}"/><text x="572" y="${y + 6}" text-anchor="middle" style="font-size:17px;font-weight:700;fill:#fff">${ini}</text><text x="608" y="${y - 2}" class="t13b">${name}</text>`;
    for (let i = 0; i < 3; i++) s += `<rect x="${608 + i * 22}" y="${y + 8}" width="18" height="7" rx="3.5" fill="${i < role ? col : "#e6e6ee"}"/>`;
  });
  return `<svg width="740" height="450" viewBox="0 0 740 450">${s}</svg>`;
}
function serverPic() {
  const box = (x, y, w, t, sub, c) => `<rect x="${x}" y="${y}" width="${w}" height="58" rx="14" fill="#fff" stroke="${c || "#d9d9e4"}" stroke-width="1.5"/><text x="${x + w / 2}" y="${y + 26}" text-anchor="middle" class="t13b">${t}</text><text x="${x + w / 2}" y="${y + 44}" text-anchor="middle" class="t11">${sub}</text>`;
  const arrow = (x1, y1, x2, y2, c, dash) => `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${c}" stroke-width="2" ${dash ? 'stroke-dasharray="5 5"' : ""} stroke-linecap="round"/><circle cx="${x2}" cy="${y2}" r="3.5" fill="${c}"/>`;
  return `<svg width="420" height="300" viewBox="0 0 420 300">
    ${[0, 1, 2].map((i) => `<circle cx="${40 + i * 30}" cy="40" r="15" fill="${["#6d5df6", "#2fa36b", "#e5884d"][i]}" stroke="#fff" stroke-width="2"/>`).join("")}<text x="130" y="45" class="t12">6 people</text>
    ${arrow(70, 60, 70, 104, C.work)}${box(10, 108, 190, "genba.acme.dev", "one container", "#cfcaf9")}<circle cx="24" cy="122" r="5" fill="${C.done}"/>
    ${arrow(105, 166, 105, 212, C.work)}${box(10, 216, 190, "Sensei", "runs the lines", "#bfe5d0")}<circle cx="24" cy="230" r="5" fill="${C.done}"/>
    <path d="M200 245C300 245 330 200 330 150" fill="none" stroke="${C.ask}" stroke-width="2" stroke-dasharray="5 5"/>
    ${box(250, 92, 160, "Email and Slack", "when Genba is off", "#f3d59a")}
    <path d="M330 92C330 50 240 40 190 40" fill="none" stroke="${C.ask}" stroke-width="2" stroke-dasharray="5 5"/><circle cx="190" cy="40" r="3.5" fill="${C.ask}"/>
  </svg>`;
}
pages["8-team"] = shell("Settings", `
  <div class="head"><h1>Settings</h1><nav class="seg"><a class="on">Team</a><a>Server</a><a>Limits</a><a>Line files</a></nav>
    <a class="btn primary" style="margin-left:auto">Invite</a></div>
  <div class="tg2">
    <div class="card"><h4>Who is asked <span class="lg"><b style="background:${C.ask}"></b>a station asks<b style="background:${C.bad}"></b>told when a line stops</span></h4>
      ${asked()}
      <div class="roles"><span><i class="r1"></i>sees</span><span><i class="r1"></i><i class="r1"></i>answers</span><span><i class="r1"></i><i class="r1"></i><i class="r1"></i>changes lines and limits</span><em>Drag a station onto a person</em></div>
    </div>
    <div class="card"><h4>The server</h4>${serverPic()}
      <div class="ev">${tick(C.done, "check")}Everyone signs in with Sensei</div>
      <div class="ev">${tick(C.done, "check")}Lines run as the project, answers as the person</div>
      <div class="ev">${tick(C.done, "check")}Off or upgrading: lines keep working</div>
    </div>
  </div>`, { team: true });

// ================================================================== 9 the floor with many lines
// A line that needs someone is a card that says so in words. A line that
// flows is a tile: its name, the boxes on it now, and what came out today.
function attn({ kind, name, repo, st, state, say, who, ago, btn }) {
  const c = SC[state], xs = [62, 186, 310];
  let g = `<path d="M14 26H358" stroke="#dcdce6" stroke-width="6" stroke-linecap="round"/>`;
  st.forEach(([n, x], i) => {
    const cx = xs[i], hot = x === "ask" || x === "bad", done = x === "done";
    g += `<rect x="${cx - 52}" y="6" width="104" height="40" rx="11" fill="${hot ? (x === "ask" ? "#fff6e0" : "#fdecec") : "#fff"}" stroke="${hot ? c : done ? "#bfe5d0" : "#d9d9e4"}" stroke-width="${hot ? 2 : 1.5}"/>` +
      (done ? icon("check", { x: cx - 44, y: 18, s: 15, c: C.done, w: 2.4 }) : "") +
      `<text x="${cx + (done ? 8 : 0)}" y="31" text-anchor="middle" class="${hot ? "t13b" : "t12"}">${n}</text>` +
      (hot && who ? `<circle cx="${cx + 50}" cy="8" r="11" fill="${c}" stroke="#fff" stroke-width="2"/><text x="${cx + 50}" y="12" text-anchor="middle" style="font-size:11px;font-weight:700;fill:#fff">${who}</text>` : "");
  });
  return `<div class="at ${state}"><div class="ath"><svg width="26" height="26">${mark(kind, 0, 0, 26)}</svg><div><b>${name}</b><em>${repo}</em></div><span class="pill ${state}">${state === "ask" ? "Needs a person" : "Stopped"}</span></div>
    <svg width="372" height="52" viewBox="0 0 372 52">${g}</svg>
    <div class="atf"><p>${say}<em>${ago}</em></p><a class="btn ${state === "ask" ? "primary" : ""}">${btn}</a></div></div>`;
}
function tile([name, repo, kind, on, out]) {
  let g = `<path d="M4 17H146" stroke="#dcdce6" stroke-width="6" stroke-linecap="round"/>`;
  for (let i = 0; i < on; i++) g += crate(18 + i * 34, 4, C.work, { s: 14 });
  return `<div class="tile"><svg width="24" height="24">${mark(kind, 0, 0, 24)}</svg><div class="tn"><b>${name}</b><em>${repo}</em></div>
    <div class="to"><b>${out}</b><em>out today</em></div>
    <svg class="tb" width="150" height="24" viewBox="0 0 150 24">${g}</svg><span class="ton">${on} on the line</span></div>`;
}
const FLOW = [
  ["Bugs from Linear", "acme/app", "linear", 2, 5], ["Release train", "acme/app", "github", 3, 9], ["Docs for endpoints", "acme/app", "github", 1, 1], ["Issues to pull requests", "acme/web", "jira", 2, 6],
  ["Accessibility fixes", "acme/web", "jira", 1, 3], ["Fix failing checks", "acme/web", "checks", 1, 4], ["Visual checks", "acme/web", "github", 2, 2], ["Translations", "acme/web", "linear", 1, 5],
  ["Bugs from Linear", "acme/billing", "linear", 2, 4], ["Dependency updates", "acme/billing", "github", 1, 2], ["Missing tests", "acme/billing", "github", 1, 3], ["Broken links", "acme/docs", "github", 1, 8],
];
const quiet = (name, repo, kind) => `<span class="qt"><svg width="18" height="18">${mark(kind, 0, 0, 18)}</svg>${name}<em>${repo}</em></span>`;

pages["9-many-lines"] = shell("Floor", `
  <div class="head"><h1>The floor</h1>
    <div class="pick" style="margin:0"><span class="chipp on">All 17</span><span class="chipp">Needs a person 2</span><span class="chipp">Stopped 1</span><span class="chipp">Flowing 12</span><span class="chipp">Quiet 2</span></div>
    <div class="find">Find a line or an item</div>
    <a class="btn primary" style="margin-left:auto">${`<svg width="14" height="14" viewBox="0 0 20 20">${icon("plus", { c: "#fff", w: 2.2 })}</svg>`} New line</a></div>
  <h5 class="sec"><i style="background:${C.ask}"></i>Waiting for someone <em>3</em></h5>
  <div class="atg">
    ${attn({ kind: "github", name: "Issues to pull requests", repo: "acme/app", state: "ask", who: "A", st: [["Triage", "done"], ["Build", "done"], ["Review", "ask"]], say: "#482 waits for Ana", ago: "38 min", btn: "Answer" })}
    ${attn({ kind: "github", name: "Weekly updates", repo: "acme/app", state: "ask", who: "L", st: [["Find", "done"], ["Update", "ask"], ["Review", "idle"]], say: "A major version waits for Leo", ago: "since Monday", btn: "Open" })}
    ${attn({ kind: "checks", name: "Fix failing checks", repo: "acme/app", state: "bad", st: [["Read it", "done"], ["Fix", "bad"], ["Review", "idle"]], say: "Same failure 3 times", ago: "1 h ago", btn: "See why" })}
  </div>
  <h5 class="sec"><i style="background:${C.work}"></i>Flowing <em>12</em><span class="key"><svg width="14" height="14">${crate(0, 0, C.work, { s: 14 })}</svg>one item on the line now</span></h5>
  <div class="tiles">${FLOW.map(tile).join("")}</div>
  <h5 class="sec"><i style="background:${C.idle}"></i>Quiet <em>2</em><span class="qts">${quiet("Fix failing checks", "acme/billing", "checks")}${quiet("Typos from Linear", "acme/docs", "linear")}</span></h5>
  `, { team: true });

for (const [name, html] of Object.entries(pages)) fs.writeFileSync(path.join(D, name + ".html"), html);
console.log("built", Object.keys(pages).join(", "));
