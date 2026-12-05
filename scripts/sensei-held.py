"""What Sensei's own code answers, for the fake Sensei to be held against.

Genba's fake Sensei (src/fake/) follows Sensei's code sentence for sentence
where a draft and a line's `asks` touch it. This runs Sensei's pure
functions (no database, no network: a socket is refused before anything is
imported) on a list of cases and writes each case with Sensei's answer to
test/golden/sensei-held.json. test/sensei-held.test.ts then runs the same
cases through the fake and expects the same answers.

It needs a copy of Sensei's source, so it is run by hand and never by the
tests:

    UPDATE_GOLDEN=1 npx vitest run test/sensei-held.test.ts   # writes Genba's request body
    env -i HOME=/tmp/empty PATH=/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 \\
      PYTHONPATH="<each packages/*/src of Sensei, and control-plane/src>" \\
      <Sensei's python> scripts/sensei-held.py <Sensei's commit>

Nothing here reads a key or calls Sensei.
"""
import json
import pathlib
import socket
import sys

_real = socket.socket


class _No(_real):
    def __init__(self, *a, **k):
        raise RuntimeError("a socket was asked for")


def _no(*a, **k):
    raise RuntimeError("a socket was asked for")


socket.socket = _No  # type: ignore[misc]
socket.create_connection = _no  # type: ignore[assignment]

from amfs_sensei_runs import agentrun  # noqa: E402
from amfs_sensei_runs import definition as d  # noqa: E402
from amfs_sensei_runs.config import RunsSettings, resolve_budget  # noqa: E402
from amfs_sensei_runs.launch import fit_input  # noqa: E402

HERE = pathlib.Path(__file__).resolve().parent.parent / "test" / "golden"
body = json.loads((HERE / "sensei-held.body.json").read_text())
PERSON = "3f2b8c1e-7a4d-4e6f-9b1a-2c3d4e5f6a7b"


def said(fn):
    """What a call comes to, or the sentence it is refused with."""
    try:
        return {"is": fn(), "says": None}
    except (d.DefinitionError, d.PolicyError) as e:
        return {"is": None, "says": str(e)}


out: dict = {"sensei": sys.argv[1] if len(sys.argv) > 1 else "unknown", "body": body}
norm = d.normalize(body["definition"], named=False)
out["kept"] = {"agent": norm.get("agent"), "limit": norm.get("limit"), "computer": norm.get("computer")}
out["others_text_is"] = d.OTHERS_TEXT
out["computers"] = list(d.COMPUTERS)
out["step_policy_keys"] = list(d.STEP_POLICY_KEYS)
out["asks_is"] = d.ASKS_IS

# ---- shapes
shapes = [
    body["definition"]["output"], body["definition"]["input"],
    {"a": "text"}, {"a?": "number"}, {"a": "number?"}, {"a": "A | b"}, {"a": "a | a"}, {"a": "a |"}, {"a": "yes or no"},
    {"at once": "number"}, {"a": 5}, {"a": ""}, {"a": {"b": "text", "c?": "list"}}, {"a": "String"}, {"a": "int"},
    {"a": "bool"}, {"a": "float"}, {"a": "ANY"}, "text", [], {"a??": "text"}, {"a": "text??"}, {"a": " number ? "},
    {"a": None}, {"a": True}, {"1a": "text"}, {"a": "a|b?"}, {}, None,
]
out["shapes"] = [{"raw": raw, **said(lambda raw=raw: d.shape_text(d.parse_shape(raw, "output")))} for raw in shapes]

# ---- what the model hands in, against the draft's form
shape = d.parse_shape(norm["output"], "output")
good = {"about": "a_line", "repo": "acme/shop", "starts": "label", "label": "bug", "does": "fix", "more": False,
        "person": "Ana", "may": "pull_requests"}
values = [
    good, {k: v for k, v in good.items() if k != "may"}, {k: v for k, v in good.items() if k not in ("repo", "label", "person")},
    {**good, "label": None}, {**good, "may": "anything"}, {**good, "more": "no", "at_once": "two"}, {**good, "extra": 1},
    "Sure. Here is a line that fixes bugs.", {**good, "at_once": True}, {**good, "at_once": None}, {**good, "at_once": 2.5},
    [good], {}, None, {**good, "repo": 5}, {**good, "a_day_usd": "10000"}, {**good, "more": 1}, {**good, "about": "A_LINE"},
    {"about": "a_line", "repo": "acme/app", "does": "fix"}, 12, True,
]
out["outputs"] = [{"value": v, "wrong": d.check_shape(v, shape)} for v in values]
nested = d.parse_shape({"who": {"name": "text", "age?": "number"}, "tags": "list", "x": "any"}, "output")
out["nested"] = [{"value": v, "wrong": d.check_shape(v, nested)} for v in [
    {"who": {"name": "Ana"}, "tags": [], "x": None}, {"who": {"age": "x"}, "tags": {}, "x": 1}, {"who": "Ana", "tags": [1], "x": 0},
]]

# ---- the budget
s = RunsSettings()
out["defaults"] = {"usd": s.default_budget_usd, "minutes": s.default_minutes, "steps": s.default_steps}
out["most"] = {"usd": s.max_budget_usd, "minutes": s.max_minutes, "steps": s.max_steps}


def budget(limit, sent):
    # launch.plan: the definition's limit, then what the request says over it, key by key.
    asked = dict(limit or {})
    asked.update({k: v for k, v in (sent or {}).items() if v is not None})
    b = resolve_budget(s, asked)
    return [b.usd, b.minutes, b.steps]


LIMIT = {"usd": 0.25, "minutes": 3, "steps": 6}
budgets = [
    (norm.get("limit"), body["budget"]), (LIMIT, {"usd": 1, "steps": 2}), (LIMIT, {"usd": 0, "minutes": 0.5, "steps": -1}),
    ({}, {"usd": "a lot", "minutes": "x", "steps": None}), ({}, {"usd": 500, "minutes": 500, "steps": 500}),
    ({}, {"usd": 0.000001, "minutes": 1, "steps": 1}), (LIMIT, None), (None, None), (LIMIT, {}), ({}, {"minutes": 2.9, "steps": 6.7}),
    ({}, {"usd": "0.5", "minutes": "4", "steps": "6"}), ({}, {"steps": "6.5"}), ({}, {"usd": True, "minutes": True, "steps": True}),
    (LIMIT, {"usd": None, "minutes": None, "steps": None}), ({}, {"usd": -3}), ({"usd": 0.1}, {"minutes": 7}), ({}, {"usd": 50.01, "minutes": 121, "steps": 201}),
]
out["budgets"] = [{"limit": limit, "sent": sent, "is": budget(limit, sent)} for limit, sent in budgets]

# ---- a definition sent with a run
changes = [
    {}, {"name": "draft"}, {"agent": "genba-draft"}, {"limit": {"usd": 0}}, {"limit": {"dollars": 1}}, {"limit": {"steps": "six"}},
    {"limit": "0.25"}, {"limit": {"usd": -1}}, {"limit": {"usd": True}}, {"limit": None}, {"limit": {}}, {"computer": "none"},
    {"computer": "browser"}, {"computer": "plain"}, {"computer": None}, {"computer": "Plain"}, {"output": {"about": "a_line | a_line"}},
    {"output": {"about": "yes or no"}}, {"output": {"at once": "number"}}, {"input": {"sentence": "sentence"}}, {"model": "big"},
    {"instructions": ""}, {"output": "a form"},
]
out["definitions"] = [{"change": c, "says": said(lambda c=c: d.normalize({**body["definition"], **c}, named=False) and None)["says"]} for c in changes]

# ---- the input
COERCE = {"n": "number", "b": "boolean", "o": "object?", "l": "list?", "t": "text?"}
inputs = [
    (body["definition"]["input"], body["input"]), (body["definition"]["input"], {"sentence": "plain text", "repositories": []}),
    (body["definition"]["input"], {"sentence": {"text": "x"}, "repositories": "[\"acme/app\"]"}),
    (body["definition"]["input"], {"sentence": {"text": "x"}}), (body["definition"]["input"], None), (body["definition"]["input"], ["x"]),
    (body["definition"]["input"], {"sentence": {"text": "x"}, "repositories": [], "more": 1}),
    (body["definition"]["input"], {"sentence": None, "repositories": []}), (body["definition"]["input"], {"sentence": "{\"text\": \"x\"}", "repositories": "nope"}),
    (COERCE, {"n": "42", "b": "TRUE"}), (COERCE, {"n": "4.5", "b": "false"}), (COERCE, {"n": "x", "b": "yes"}),
    (COERCE, {"n": 1, "b": True, "o": "{\"a\": 1}", "l": "[1, 2]"}), (COERCE, {"n": " 7 ", "b": " False "}), (COERCE, {"n": "-3", "b": False, "o": "[1]", "l": "{}"}),
    (COERCE, {"n": "1e3", "b": True, "t": 5}), (COERCE, {"n": "", "b": True}), (None, {"anything": 1}), ({}, None),
]
out["inputs"] = [{"shape": shape_, "raw": raw, **said(lambda shape_=shape_, raw=raw: fit_input({"input": shape_}, raw))} for shape_, raw in inputs]

# ---- other people's text, and what the model reads first
note = d.OTHERS_TEXT
others = [
    body["input"], {"sentence": {"text": "x"}, "repositories": []}, {"sentence": {"note": "someone else's words", "text": "x"}},
    {"issue": {"note": note, "title": "t"}, "comment": {"note": note, "body": "b"}}, {"a": {"note": note}, "b": {"note": note}, "c": {"note": note}},
    {"sentence": note}, {"sentence": [{"note": note}]}, {}, None,
]
out["others"] = [{"input": i, "says": d.others_text(i)} for i in others]
fitted = fit_input(norm, body["input"])
out["first"] = agentrun.first_message(norm, fitted, [], [], shape)
out["first_checked"] = agentrun.first_message({**norm, "check": "true"}, fitted, [], [], shape)
out["system_says_computer"] = "You have a computer of your own" in agentrun.SYSTEM_PROMPT
out["system_says_bash"] = "bash runs a command in the computer" in agentrun.SYSTEM_PROMPT

# ---- a step's policy
SAVED = {
    "fixer": d.normalize({"agent": "fixer", "instructions": "Fix it.", "repo": "acme/app"}),
    "sorter": d.normalize({"agent": "sorter", "instructions": "Sort it.", "output": {"kind": "bug | other"}}),
    "batcher": d.normalize({"agent": "batcher", "repo": "acme/app", "tasks": ["one change", "another change"]}),
}
out["saved"] = {"fixer": {"agent": "fixer", "instructions": "Fix it.", "repo": "acme/app"},
                "sorter": {"agent": "sorter", "instructions": "Sort it.", "output": {"kind": "bug | other"}},
                "batcher": {"agent": "batcher", "repo": "acme/app", "tasks": ["one change", "another change"]}}


def step(agent, policy):
    raw = {"agent": "parent", "input": {"issue": "object?", "person": "text?"}, "steps": [{"id": "work", "agent": agent, "policy": policy}]}
    whole = d.inline_saved(d.normalize(raw, named=True), SAVED)
    return whole["steps"][0].get("policy")


policies = [
    ("fixer", {"asks": PERSON}), ("sorter", {"asks": PERSON}), ("batcher", {"asks": PERSON}),
    ("fixer", {"asks": PERSON, "approve_before_push": True}), ("sorter", {"asks": PERSON, "approve_before_push": True}),
    ("batcher", {"asks": PERSON, "approve_before_push": True}), ("sorter", {"draft": True}), ("batcher", {"draft": True}),
    ("fixer", {"asks": "Ana"}), ("fixer", {"asks": "$input.person"}), ("fixer", {"asks": None}), ("fixer", {"asks": PERSON.upper()}),
    ("fixer", {"asks": f"  {PERSON} "}), ("fixer", {"asks": 5}), ("fixer", {"asks": ""}), ("fixer", {"dry_run": True}),
    ("fixer", {"asks": PERSON, "who": "x"}), ("fixer", {}), ("fixer", "asks"), ("fixer", {"approve_before_push": True, "open_pr": False, "asks": PERSON}),
    ("missing", {"asks": PERSON}),
]
out["steps"] = [{"agent": a, "policy": p, **said(lambda a=a, p=p: step(a, p))} for a, p in policies]

# ---- what Genba sends for a line that names who is asked, and the definitions it asks Sensei to check
sent = json.loads((HERE / "sensei-held.line.json").read_text())


def whole(definition, saved):
    """As the route resolves a definition, without the two things that need the account: who its people are, and its sources."""
    norm = d.normalize(definition, named=True)
    named = [list(one) for one in d.named_people(norm)]
    resolved = d.inline_saved(norm, saved)
    return {"named": named, "steps": [{"id": s["id"], "policy": s.get("policy")} for s in resolved.get("steps") or []]}


stations = {a["agent"]: d.normalize(a, named=True) for a in sent["agents"] if a["agent"] != sent["parent"]}
parent = next(a for a in sent["agents"] if a["agent"] == sent["parent"])
out["line"] = said(lambda: whole(parent, stations))
out["probes"] = [said(lambda p=p: whole(p, {})) for p in sent["probes"]]

(HERE / "sensei-held.json").write_text(json.dumps(out, indent=1, default=str) + "\n")
print("written", len(out["shapes"]), len(out["outputs"]), len(out["budgets"]), len(out["definitions"]), len(out["inputs"]), len(out["others"]), len(out["steps"]))
