# Stage 3, the first piece

Four things, built on Stage 1. Everything here is tested against the fake
Sensei in `src/fake/`. None of it has run against a real Sensei.

**The words here.** This page was written before the pages changed their
words. What it calls an item is an issue a line works on, a station is a
step of a line, and the floor is Home. What it calls a step of what a line
may do is a level on the pages. The API and a line's file keep the older
names. A sentence this page quotes may read a little differently on the
pages now: `docs/first-use.md` has the old words beside the new.

Not in this piece: Jira and Linear, a line drafted from a sentence, a team
server.

Built after it, and written in `docs/merging.md`: merging and reverts. A
line can be set so that the merge of each pull request is offered to a
person in Needs you, a merged change can be reverted, and reverts are
counted. What is said below about the four levels holds; the fifth is in
that document.

The rules and their numbers are in one file, `src/shared/rules.ts`.

## 1. A line that stops itself

**What it does.** When the same station of a line fails for the same reason
three items in a row, Genba pauses the line on Sensei, says why in one
sentence at that station on the floor, and keeps it in Needs you until a
person resumes the line.

**The same failure** is three things, all read from Sensei, all equal:

| Part | Read from | Compared |
| --- | --- | --- |
| the station | the step named in the item's `error` (`step_failed: build`), else the last step that ran | the id |
| the kind | the code at the start of the item's `error`: `step_failed`, `budget_usd`, `budget_minutes`, `out_of_credits` | the code |
| the reason | the `error` of the failed step's own run | its code when it starts with one (`tests_failed: 3 of 40`), else the whole text, letter for letter |

Text is never compared loosely: no trimming, no "close enough". Genba keeps
the first 300 characters of a step's error, so a longer one is compared by
those. A failure with no reason has only its station and its kind, and the
sentence says that Sensei gave no reason. A failure with a reason and one
without are not the same failure.

**Three in a row** means the line's three newest finished items. Tries and
cancelled items are left out. An item that came out or was sent back breaks
the row.

**Only new items count.** Each time a line is turned on or resumed, here or
on Sensei, Genba notes the newest item Sensei has for it (its `created_at`,
Sensei's clock). Only items made after that count. A stop also keeps the ids
of its three items, and a line is never stopped for a row that shares an item
with its last stop.

**When Genba was closed.** The rule runs only while a Genba is open. Sensei's
own limits (an item's money, a day's, a month's, how many at once) hold
always. When Genba opens and finds the row, it stops the line then, and the
sentence says the failures happened while Genba was closed. A command in a
terminal counts as opening: `genba needs` stops such a line before it lists
it. Genba knows the failures were unseen because the newest of the three had
already ended the first time this Genba read it.

**What is left alone.** A line that is off. A line that is paused already, by
anyone. A line whose rule or schedule is gone from Sensei: nothing more
starts there, so there is nothing to pause, and the line says part of it is
gone from Sensei.

**What it keeps.** In `.genba/state.json`, for each line: `paused` (who, when,
why), `failures_after` (the note above), and `stops`, the last 20 stops, each
with when, the station and the step as Sensei names it, the kind, the
reason's code, what the reason was compared by (`code`, `text` or `none`),
how many, the three items (id and issue number), whether Genba was closed,
and the sentence. The reason's words are not kept. `history.jsonl` gets a
line too.

**Starting it again.** One action, `Resume`, at the station on the floor, in
Needs you, on the line's page, or `genba resume <line>`. It is the resume
Stage 1 has: it resumes the rule on Sensei and notes the newest item.

**What it asks Sensei for.** Nothing new to decide: the three items are read
with the reads Stage 1 already makes (at most 4 single runs a round). To stop:
one `POST /v1/rules/{id}/pause` or one `PATCH /v1/schedules/{id}`. To note the
newest item on a resume: one `GET /v1/runs?agent=...&limit=1`.

## 2. What a line may do

**The levels**, lowest first. They come from what the line's file already
says, so there is no new key.

| Level | On the page | In the file | On Sensei |
| --- | --- | --- | --- |
| `proposes` | Only proposes | `may: propose_only` | the request's `dry_run: true` |
| `asks` | Asks before it pushes | a person station after the station that changes the repository | that step's `approve_before_push: true`, and `draft: false` unless the file says `draft: true` |
| `draft` | Opens a draft pull request | no person station, `draft: true` | the step's `draft: true` |
| `opens` | Opens a pull request | no person station, `draft: false` | the step's `draft: false` |

A file that leaves `draft` out is read by who looks first. When the station
right after the one that opens the pull request is a person, that person
approves the change before it is pushed, so the pull request opens ready for
review: GitHub merges no draft. When nobody looks first it opens as a draft.
`draft: true` or `draft: false` written in the file is obeyed. With two
stations that change the repository the first one opens the pull request, and
the person a line at `asks` has comes after the last. The first change is
pushed unseen, so its pull request opens as a draft unless the file says
`draft: false` or has a person right after the first station too. Lowering a
line to `asks` takes out the `draft` a higher level wrote, when the line has
one station that changes the repository.

A line that is on and whose file did not change is sent to Sensei again by
Genba itself when a newer Genba reads the same file differently, as it does
here. Genba does that once, on its next round, only while Sensei has the line
as Genba last sent it. Nobody has to turn the line on again.

On a line that takes an issue, the step that opens the pull request also
carries `closes: $input.issue.number` and `title: $input.issue.title`: the
pull request closes the issue, and it and its commit are called what the issue
is called. A Sensei from before `title` refuses a line that has the key.
Genba then sends the line once more without it, and leaves it out while the
server runs. Nothing of that is shown, and the pull request has the title
Sensei gives it by itself. Started again on a Sensei that has the key since,
Genba sends a line that is on with it on its next round. An issue started by
hand on a Sensei that cannot read the repository is handed on by its number
alone, so there is no title to give and the pull request has Sensei's.

Of the three keys of Sensei's step policy, Genba writes two:
`approve_before_push` and `draft`. It never writes `open_pr`, so Sensei opens
the pull request as it does by default on every level above the lowest.
Above these four is `merge`, written in `docs/merging.md`. It means the merge
of each pull request is offered to a person in Needs you, never that the line
merges by itself. Toward Sensei it is a line that opens pull requests: the
step lives in Genba's line. A line with no station that changes a repository
has no levels. A level word in the data file that this Genba does not know, from
a newer one, is not shown: the page goes by the line's file.

**The offer.** Genba offers the next level when the line's newest finished
items hold a row of `offer_after` items (20 unless Settings says otherwise)
that each came out without a correction. The page says the rule in those
words. An item breaks the row when it failed, was sent back at or after the
station that changes the repository, was asked about more often than the line
has person stations, or has a pull request that was closed without merging or
whose checks fail. Cancelled items, tries, and items an earlier station sent
back are skipped. Only items made after the line reached its level count.

No offer is made while the line is off, paused, out of step with Sensei (the
file changed, or someone changed the line there), from `proposes`, at the top,
or on a Sensei that cannot take a station's own rules. The offer of `merge`
has its own row to count: pull requests in a row that a person merged, with
none reverted. On a Sensei that does
not say how often a person was asked, nothing can be counted, and the page
says so.

The offer comes with the line's numbers: how many came out, how many needed a
correction, and pull requests merged, closed and open when Sensei says.

Nothing is raised by itself. A person accepts or declines. After a no the
count starts again. An offer whose row breaks before it is answered is taken
back. A person can lower a line at any time, by one step or more. From
`proposes` a person can step up to `asks` by hand, because every change still
waits for a person there. Every other step up needs an offer, and goes one
step at a time.

**The number.** `OFFER_AFTER` is 20. Settings, under Limits, changes it to a
whole number from 5 to 50, for every line. Changing it looks at every line
again: an offer whose row is now too short is taken back, and a line whose
row is now long enough gets one. The stop's number, 3, is shown there and
cannot be changed.

**Where it shows.** The steps with the one the line is on, on the line's own
page under "What it may do", with what it was allowed and why below. The
offer there, at the line on the floor, and in Needs you, after everything
that holds a line up.

**How a change is made.** The same way a line change already is: Genba shows
the plan for the changed file, and only on a yes writes the file and pushes
it. If the push fails after the file was written, the line shows "changed
here" and the plan finishes it.

**What it keeps.** In `state.json`: for each line `level` (as last pushed),
`level_after` (only items made after this count), `offer` (the open one, with
its numbers and when it was first shown), and `levels`, the last 50 changes,
each with when, from, to, who (an offer, a person, the file) and the numbers.
At the top, `rules.offer_after`.

**What it asks Sensei for.** Nothing to decide an offer: it is counted from
items already read. A change is one plan and one push, as in Stage 1, and one
`GET /v1/runs?agent=...&limit=1`.

## 3. A pull request's fate

**What it does.** Reads `pull_request` from a run when Sensei gives it: on
the run, on a list's entry, and on each step. An item's pull request is the
run's own, else that of the last step that has one. The item page says the
fate in one line (open, merged, closed without merging, checks failing).
Numbers counts merged, closed without merging and still open, for each line.

**What it tolerates.** The key missing, `null`, not an object, or with fields
missing. `state: "unread"` and `checks: "unread"` are "not known yet". Any
other word Genba does not know is shown as not known. Nothing is guessed.

**What it keeps.** Nothing on disk. In memory: the pull request on the item,
and three more counts in a day's numbers (`closed`, `open`, `checks_failing`).
Numbers shows the four lines with the most pull requests and says how many
more there are.

**What it asks Sensei for.** Nothing new for the newest 200 items: the list
Stage 1 already reads carries the key. For an item with an open or unread
pull request that the list no longer holds, one `GET /v1/runs/{id}` every
tenth round at most, the least lately read first, and none older than 30 days.
A fate that moved does not make Genba read the item's stations again.

## 4. The commands

What the pages do to a line, in a terminal, through the same code.

| Command | Does |
| --- | --- |
| `genba needs` | lists what waits for a person: items, lines that stopped, offers |
| `genba answer <item> approve\|correct\|reject [words]` | answers an item |
| `genba resume <line>` | starts a line again, also one that stopped itself |
| `genba plan <line>` | checks the line's file against Sensei and prints the plan |
| `genba push <line>` | prints the plan, asks, then pushes it |
| `genba try <line> <issue>...` | says what it may cost, asks, tries, prints what came of it |
| `genba numbers <line>` | the line's numbers |
| `genba may <line>` | what the line may do, and the offer if there is one |
| `genba may <line> accept\|decline` | answers the offer |
| `genba may <line> lower [level]` | lowers it, one step or to the level named |
| `genba may <line> raise` | steps up from `proposes` to `asks`, the one step a person takes by hand |

A command that changes something prints the plan and asks first, unless
`--yes`. Without a terminal to ask in, it refuses and says to pass `--yes`.
A refusal is one sentence and a non-zero exit. No command prints the key.
The commands before this piece have no `--json`, so these have none either.

An item is named by its id, or by its issue number when one waiting item has
it. A line is named by its id or its name.

**What it keeps.** Nothing of its own. **What it asks Sensei for.** One round
of the watcher, two more at most when a line's last items failed and it is
to be stopped, then what the action itself asks.

## Bounds

A round of the watcher makes no more calls than in Stage 1, with two
additions: one pause when a line is stopped (asked again once a round while
Sensei refuses it), and at most one single run every tenth round for an old
open pull request. Deciding a stop or an offer reads nothing from Sensei and
looks at a line only when one of its items finished. Each line keeps its last
60 finished items in view, 20 stops and 50 level changes.

Tested with 1,500 items on one line and with 300 lines: ten quiet rounds are
ten lists of runs, the rules five times and the four other lists twice at
most, the same as in Stage 1 with forty items. Sensei allows a project 20
rules, so hundreds of lines are lines started by hand or on a schedule.

## Usage events

Only counts, codes and ids, as in Stage 1. `docs/telemetry.md` has each one.
`line.stopped_itself`, `level.offered`, `level.accepted`, `level.declined`,
`level.lowered`, `level.raised`, and `command.used` (which command and
whether it went through, never what was typed after it). `line.resumed` says
who had paused the line and for how long. `limit.changed` says the new number
of the offer's rule.

## The demo

The demo shows each new state right after it starts, at any hour: a line that
stopped itself an hour ago, a line with an offer, and pull requests that
merged, closed without merging, and have failing checks. The demo's Genba
looks at its fake Sensei while the past is made, so the stop is one it saw.

## Pressure tests

Each row has a test in `test/pressure.test.ts` whose name starts with the
row's words.

| What happens | How the design closes it |
| --- | --- |
| Genba closed for a week | On opening, the line's past items are read once. A row of three stops the line then, and the sentence says Genba was closed. An offer is counted from the same items. |
| Two Genbas open on the same folder | `state.json` is read again before every change, under a lock file. A stop is recorded once (its item ids are checked under the lock), an offer is made once and answered once. Both may pause the rule on Sensei, which does no harm. |
| Sensei unreachable, or answering 429 or 500, in the middle of pausing | The pause goes to Sensei first and is written down only after Sensei took it. Until then the line stays in line to be stopped, Genba asks again each round, and the floor says so. |
| The line changed on Sensei by someone else | Resumed there: Genba drops its note and counts from the newest item. Paused there: Genba does not stop it again. Its rule gone: there is nothing to pause, no pause is asked for again, and the line says part of it is gone from Sensei. A step Genba does not know: the stop names the step's id. |
| A line with thousands of items | A stop looks at 3 items and an offer at 60 at most, both from memory. The calls of a round do not grow with the items or with the lines. A line is looked at once when its past is first read, then only when one of its items finished. |
| The clock moved | Which items are new is told by Sensei's `created_at`, never by this machine's clock. How long an offer waited is never below zero. A resume made on Sensei is seen by order, not by a clock: a list of rules is believed over a pause written down here only when the pause was there before the list was asked for. |
| A data file from Stage 1 that has none of the new fields | Every new field has a default. `failures_after` is read as before. |
| A data file written by a newer Genba | What this Genba does not know is kept as it is and written back, its version too. Settings says the file is from a newer Genba. A level it does not know is not shown as one. |
| A failure whose reason is missing | The station and the kind decide. The sentence says Sensei gave no reason. |
| A person starting the line again at the moment Genba decides to stop it | Stopping and resuming a line take turns, and the stop is decided again once it has its turn. Whichever comes second sees what the first did. |
| The same offer shown twice | An offer is one record on the line with one id. Looking again makes no second one and records no second event. |
| An offer accepted in two tabs | The second answer finds no open offer of that id and is refused in one sentence. The line is raised once. A yes and a no at once: one of them counts. |

**Not fully closed.** Two Genbas on one folder, where a person resumes a line
in one at the moment the other stops it: the two do not take turns across
programs. The line can end paused on Sensei with no note here. It then shows
as paused by a person and is resumed with one action. It is seen, not hidden.
