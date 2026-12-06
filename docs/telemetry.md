# Usage events

Genba records what is done in it: a line was turned on, a question was answered, a page was viewed. It sends these events to Sensei, so the people who build Genba can see which parts are used and which are not.

An event says what was done. It never says what it was done to.

Usage events are on unless you turn them off. This page says exactly what is in them, where they go, and how to turn them off.

## Turning them off

Any one of these turns them off:

- Set `GENBA_TELEMETRY=off` when you start Genba.
- Set `DO_NOT_TRACK=1`.
- Turn off the switch in Settings, under Usage events. It is kept in Genba's data folder, so it holds for this folder until you turn it on again. The same page lists every event that was recorded and whether it was sent.

When they are off, nothing is recorded and nothing is sent. Turning the switch off also lets go of the events that were still waiting to be sent.

Genba prints one line about usage events each time it starts, so you always know which it is.

In a demo (`genba --demo`) events are recorded so that you can look at them, and they are never sent.

### On a server

A Genba that runs on a server for a team (`genba serve`) has one switch for everyone.

- Whoever runs the server turns events off for good with `GENBA_TELEMETRY=off` or `DO_NOT_TRACK=1` in its environment.
- An admin of the project turns them off or on in Settings, under Usage events. Everyone else sees the switch and the list of events, and cannot change the switch.

Events are sent with the server's own key, never with the key of a person who signed in. An event of a server does not say who did a thing: not their id, not their name, not their session. It says at most which of the three levels they have.

## What is in an event

Every event has the same eight fields.

| Field | What it holds |
| --- | --- |
| `id` | A random id for the event. |
| `at` | The time. |
| `kind` | One of the kinds listed below. |
| `line` | The line's id, which is the name of its file without `.yaml`. |
| `rule_id` | The id Sensei gave the rule that starts the line. |
| `run_id` | The id Sensei gave the run that works on the issue. |
| `station` | The id of the line's step, as the line's file names it. |
| `data` | A few numbers, yes or no values, and short words from Genba's own lists. |

A field that does not apply is `null`.

Two of these come from what you wrote: the line's id is made from the name you gave the line, and a step's id is the one in the line's file. If a line's name should stay private, turn usage events off.

The names of the fields and of the kinds are older than the words on the pages. A step of a line is `station` here, an issue a line works on is `item`, and Home is the page `floor`. They keep their names so that events recorded before and after can be counted together.

A batch of events also carries Genba's version and an install id. The install id is a random id that Genba makes the first time it starts in a folder. It is not made from anything about you or your machine.

## Every kind of event

| Kind | When | What `data` may hold |
| --- | --- | --- |
| `genba.started` | Genba started. | `demo`, `lines` (how many), `version`, `node` (the major version), `platform` |
| `line.created` | A line's file appeared. | `shape`, `stations` (how many), `starts` (label, schedule or by hand) |
| `line.changed` | A line's file changed. | `stations`, `starts`, `problems` (how many) |
| `line.turned_on` | A line was sent to Sensei and turned on. | `stations`, `starts`, `created`, `changed`, `removed` (how many things on Sensei) |
| `line.turned_off` | A line was turned off. | nothing |
| `line.paused` | A line was paused. | `by` (a person, or the line itself), `kept_on` (Sensei or Genba) |
| `line.resumed` | A line was resumed. | `kept_on`, `after` (who had paused it: a person, the line itself, or Sensei), `stopped_s` (how long it stood) |
| `line.stopped_itself` | A line stopped itself. | `kind` (the kind of failure, as Sensei codes it), `code` (the reason's code, when it has one), `reason` (code, text or none: what the reason was compared by, never the reason), `count` (how many in a row), `late` (the failures happened while Genba was closed), `kept_on` |
| `level.offered` | Genba offered to let a line do more. Once for each offer, however often it is looked at. | `from`, `to` (the levels), `in_a_row`, `out`, `corrected`, `merged`, `closed`, `open` (how many) |
| `level.accepted` | A person accepted an offer. | `from`, `to`, `waited_s`, `in_a_row` |
| `level.declined` | A person declined an offer. | `from`, `to`, `waited_s` |
| `level.lowered` | A person lowered what a line may do. | `from`, `to` |
| `level.raised` | A person let a line that only proposed do more. | `from`, `to` |
| `level.merge_set` | A line was set to offer the merge of its pull requests. | `from` (the level before), `by` (offer, person or file) |
| `level.lowered_by_revert` | A merged change of a line was reverted, and Genba lowered the line from offering merges. | `from`, `to` |
| `merge.allowed` | A person allowed a merge. | `of` (change or revert), `again` (whether an earlier allowance had lapsed, been refused or taken back), `already` (whether somebody had allowed it already) |
| `merge.taken_back` | A person took an allowance back before GitHub merged. | `of`, `waited_s` (how long it had waited) |
| `merge.merged` | Genba saw that GitHub merged what a person allowed, at the press or later. | `of`, `waited_s` (from the allowance to the merge) |
| `merge.refused` | Genba saw that GitHub refused a merge a person allowed, at the press or later. | `of` (never GitHub's words) |
| `merge.lapsed` | Genba saw that an allowance ended before GitHub merged. | `of`, `because` (the code Sensei gave for why it ended, or that it gave none; never Sensei's or GitHub's words) |
| `revert.asked` | A person asked for the pull request that reverts a merged change. | `already` (whether one was open already) |
| `revert.seen` | Genba saw that a merged change was reverted. Once for each change. | `asked_here` (whether it was asked for through Sensei), `lowered` (whether the line was lowered for it) |
| `command.used` | A command was run in a terminal. | `command` (its name from Genba's own list, such as push or may.accept, never what was typed after it), `ok` (whether it went through) |
| `line.tried` | A try started or finished. | `phase`, `items`, `would_open`, `stopped`, `failed` (how many), `usd`, `seconds` |
| `line.drafted` | A line was drafted from a sentence: it was asked for, it came back, or a line was made from it. Never the sentence. | `phase` (asked, drafted or kept), `result` (how it went), `code` (why a draft was stopped, as a short code), `filled`, `noted` (how many parts), `usd`, `seconds` |
| `item.sent` | A line was given an issue by hand. | `by` |
| `item.answered` | An issue that waited for a person was answered. | `decision` (approve, correct or reject), `waited_s` |
| `item.asked` | The question of an issue that waited was handed to someone else. | `waited_s` (how long the issue had waited), `with_note` (whether a note went with it, yes or no, never the note), `handed` (how often this wait was handed on), `people` (how many people could have been asked) |
| `line.asked` | On a server, Genba handed an issue's question to the person the line's file names. Not sent where Sensei asks that person by itself. | `from` (where in the file the person is named, one of the two values under this table, never who) |
| `item.said` | Something was said to Sensei while it worked on an issue. | nothing |
| `item.cancelled` | The work on an issue was cancelled. | nothing |
| `item.outcome` | A person said how a pull request turned out. | `turned_out` (merged or closed) |
| `stop_all` | Stop all lines was pressed. | `paused`, `could_not`, `still_working` (how many) |
| `limit.changed` | A limit of a line was changed, or the number of a rule in Settings. | `limit` (which one), `value` (the new number) |
| `shape.picked` | A starting shape was picked. | `shape` |
| `page.viewed` | A page was opened. | `page` (its name, one of those under this table) |
| `error.shown` | A page showed an error. | `code` (the error's code, never its sentence) |
| `team.signed_in` | On a server, a person signed in with Sensei. | `level` (see, answer or change), `people` (how many people this Genba holds now) |
| `team.signed_out` | On a server, a person signed out. | `reached` (whether Sensei could be told) |
| `team.sign_in_refused` | On a server, a sign-in was refused. | `code` (the code of the reason, such as other_account, never its sentence) |
| `team.level_lowered` | On a server, an admin changed what a developer may do here. | `to` (see when lowered, answer when put back) |
| `team.refused` | On a server, something was refused because the person's level was too low. | `needs` (the level it takes), `has` (the level the person has) |
| `lines.read` | On a server, the lines were read from their repository and something had changed, or the reading failed. | `ok`, `lines`, `changed`, `problems`, `sent` (how many lines were sent to Sensei as the repository has them) |

The name of a page is one of: `floor` for Home, `needs_you`, `work`, `lines`, `station` for a line or one of its steps, `item` for an issue, `try`, `start` for the setup of a line, `numbers`, `sources` for the repositories, `settings`, `team`.

Where the person a line asks is named is `line` or `station`: for the whole line, or for one of its steps.

## What is never in an event

- The text or title of an issue or a pull request.
- Code, a change, or the name of a file in your repository.
- The instructions of a step.
- Anything you typed: an answer, what you said to Sensei about an issue, a note, a search.
- An email address, anyone's name, or the id of a person. When a question is handed to someone, the event does not say to whom.
- The Sensei key, or on a server anyone's key, token or session.
- The address of a server, or of the repository its lines are kept in.

This is not left to care. `data` is built from the list above: a field that is not on the list for its kind is left out, and a value is kept only when it is a number, a yes or no, or a short word made of small letters, digits and a few marks. A sentence cannot pass, and neither can anything that looks like a key. The list is `ALLOWED` in `src/telemetry/telemetry.ts`, and the tests check it.

## Where they go

Events are kept in Genba's data folder first, in `.genba/telemetry-events.json`. At most 1,000 are kept, and the oldest goes when there are more. The counts and the switch are in `.genba/telemetry.json`. Both are plain JSON that you can open.

Genba sends what waits to Sensei, with your Sensei key (on a server, with the server's key), in batches of at most 200:

```
POST /v1/client-events
{"client": "genba", "version": "0.1.0", "install": "<the install id>", "events": [ ... ]}
```

They go to the same Sensei that Genba is signed in to, and nowhere else. Genba talks to no other service.

Sending never holds anything up.

- When Sensei has no place for events yet, or cannot be reached, they stay in the data folder and Genba tries again later. It waits a minute first and twice as long each time, up to an hour.
- When Sensei refuses a batch, those events are dropped.
- Genba makes at most five of these calls a minute. A backlog goes in full batches. A few events wait half a minute for more to go with.
- On Sensei, who sent an event is read from the key, never from what Genba sends. Sensei keeps events for 90 days.
- An account can have usage events off on Sensei. Sensei then keeps none, Settings shows them as not kept, and Genba asks again after an hour.
- Nothing is shown and nothing fails when events cannot be sent.

## Seeing them

Every event that is kept is at `GET /api/telemetry` while Genba runs, with whether it was sent, and how many were recorded, sent, dropped and still wait. The Settings page shows the same, under Usage events.

They are also in the two files named above. What you see there is exactly what is sent: there is no second list.
