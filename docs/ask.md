# Asking someone else about an item that waits

A person hands a waiting item's question to a named person of the account.
Sensei tells that person the way it tells anyone that an item waits, when its
notices are on. Genba says the person was asked. It never says how they were
told, because it cannot know that they were.

Everything here is tested against the fake Sensei in `src/fake/`. None of it
has run against a real Sensei: the two routes it needs are not on a server
yet.

Not in this piece: naming in a line's file who is asked by default, roles
deciding what a person may do in Genba, a team server, asking an address
outside the account.

## What Sensei gives

| Route | What Genba uses it for |
| --- | --- |
| `GET /v1/people` | Who is on the account, who can answer an item, and who made the key. No address is in it. |
| `POST /v1/runs/{id}/ask` | Hands the question of the run that waits to a person, with a note of up to 500 characters. |

Whether a Sensei has them is found by reading the people when Genba
connects. Nothing is written to find out. When the list is not there, the
ability `ask_someone` is false: the action is on no page, the commands say so
in one sentence, and Genba asks Sensei for nothing more about it.

## Who an item waits for

Sensei defines it, and Genba reads it the same way from the events of the
run that waits: the person of the newest `asked` event after the newest
`waiting` event, else the person who started the run. A new wait of the same
run starts clean.

Genba keeps of an `asked` event who and when. The note is never kept.

"You" is the person who made the key, as the list of people says. When Sensei
does not say who that is, every item counts and sorts as before, and an item
that was handed on still names who was asked.

| What Genba knows | What the pages say |
| --- | --- |
| It waits for you, nobody handed it on | `#316 waits for you at Review.` |
| You handed it to Dara Okafor | `#316 waits for Dara Okafor at Review.` and `Dara Okafor was asked` with the time |
| Someone handed it to you | `#316 waits for you at Review.` and `You were asked` with the time |
| It waits for a person with no name on Sensei | `a person with no name` |
| It waits for a person the list does not hold | `someone else`, until the people are read again |

An item that waits for someone else stays in Needs you, since it can still be
answered here. It is marked, it comes after what waits for you and after
offers, and it is not counted in the navigation or on the floor. A station
that asks says who it waits for when nothing on it waits for you: a name, or
a name and how many others.

## The dialog and the commands

"Ask someone" is a second action beside the answers, on an item in Needs you
and on the item's page. The dialog lists the people who can answer, by name,
with a mark for you and for the person asked now. People who cannot answer
are not listed. Above eight people there is a search box. The note has its
count to 500, counted as Sensei counts it.

![Asking someone else about an item that waits](pictures/ask-dialog.png)

| Where | Words |
| --- | --- |
| The action | Ask someone |
| The dialog's title | Ask someone about #482 |
| Its first line | It waits for you now. / It waits for Dara Okafor now. / Nobody else on this account can answer items. / This question was handed on five times. It must be answered now. |
| The list | Who to ask, with the tip "Only people who can answer items on Sensei are listed. 1 person on this account cannot." |
| Beside a person | you / it waits for you / asked now / it waits for them |
| The search box | Find a person by name, and "Nobody of that name can be asked." |
| A list that is not whole | This list is not whole. Sensei lists the first 200 people of the account. |
| The note | A note for them, if you want one, with "62 of 500" |
| The buttons | Not now, and Ask Sam Reed. Beside them: You can still answer it yourself. |
| After asking | Sam Reed was asked. |
| After taking it back | It waits for you again. |
| On the item | Sam Reed was asked, 14:05. You can still answer it. |
| The item's heading | Waits for Sam Reed |
| Needs you | 3 things wait for you. 1 waits for someone else. The handed-on items come under "Waiting for someone else". |
| A station on the floor | asks Sam Reed |

![Needs you with an item that waits for someone else](pictures/ask-needs-you.png)

`genba people` lists the account's people. `genba ask <item> <person> [note
words]` takes a whole name or an id. Both come through the same code as the
page (`src/actions/ask.ts`).

Each refusal has one sentence that says what to do:

| When | Sentence |
| --- | --- |
| This Sensei has no such routes | This Sensei cannot hand a waiting item's question to someone else yet. |
| Nobody was picked | Pick who to ask. |
| The note is longer than 500 characters | The note is too long. Keep it to 500 characters. |
| The item was answered or ended, and Genba knows | This item is not waiting for an answer any more. |
| Sensei says the item does not wait | This item is not waiting for an answer now. If it only just began to wait, ask again in a moment. |
| Sensei does not have the item | Sensei does not have this item. |
| The person is gone from the account | Sensei does not have this person any more. Pick someone else. |
| The person's role cannot answer | This person cannot answer items on Sensei. Pick someone who can. |
| The question was handed on five times in this wait | This question was handed on five times. It must be answered now. |
| A name given to the command fits two people | 2 people who can be asked are named Sam Reed. Give the id of one instead: genba people lists them. |
| A name given to the command fits nobody | Nobody who can be asked is named sa. It could be Sam Reed and Sara Lind: give the whole name. |

Asking the person an item already waits for changes nothing, and the answer
says so: `It already waits for Dara Okafor.`

## Bounds

The people are read once when Genba connects (the same call that finds out
whether Sensei has the routes), once each time the dialog opens or a command
needs them, and by the watcher at most once a minute, with the other lists.
A reading that fails is tried again a minute later, not sooner. At most 200
people are kept, with names cut at 120 characters, and at most 50 names of
people beyond the list who were asked from here. Nothing about people is
written to disk.

Who an item waits for comes with the item's own reading, which Genba already
makes once when an item starts to wait. On top of that: one call for the
item's events when the dialog opens, one after asking, and, to see a question
handed on from somewhere else, one call every tenth round for one waiting
item, the one looked at least lately. That one call does not grow with the
number of items that wait. On a Sensei without the routes none of these
calls is made.

`test/ask.test.ts` holds these under "how often Sensei is asked", and
`test/memory.test.ts` still holds the bounds of a quiet round unchanged.

## Usage events

`item.asked`, with how long the item had waited, whether a note went with
it, how often this wait was handed on, and how many people could have been
asked. Nothing about who or what: no name, no id of a person, no word of
the note. `docs/telemetry.md` has the fields.

## The demo

The demo's account has a few made-up people: some who can answer, one who
cannot, one with no name. On the floor with three lines, #485 of "Issues to
pull requests" waits at Triage and was handed to Dara Okafor four minutes
before the demo opens, so the state is seen right away, at any hour.
`npm run shots` takes the pictures of it.

## Pressure tests

Each row has a test in `test/ask-pressure.test.ts` whose name starts with the
row's words.

| What happens | How the design closes it |
| --- | --- |
| Sensei unreachable, or answering 429 or 500, in the middle of asking | The question is sent once. When Sensei does not take it, nothing is written down here, no usage event is recorded, the dialog stays open with the sentence every write gives, and asking again is safe. When Sensei took it and only the reading after it failed, the person Sensei named stands until the next round reads the events. |
| Asked in two tabs at once | The hand-ons of one item take turns in this Genba. Two different people: both are written on Sensei, the later one is who it waits for, and both tabs read that. The same person twice: Sensei writes nothing the second time, the second tab is told it already waits for them, and one usage event is recorded. |
| The item answered while the dialog is open | Sensei refuses with `run_not_waiting`. Genba reads the item again, says in one sentence that it is not waiting, and the item moves on. Nothing is written. On the page the dialog then offers only to close. When Genba sees the answer before the person presses the button, the item moves on and the dialog goes with it. |
| The person removed while the dialog is open | Sensei refuses with `person_not_found`. Genba says to pick someone else and reads the people again, so the list no longer holds that person. The same for a person whose role changed so that they cannot answer. |
| A Sensei without the routes | The action is on no page, the item reads and counts as before, the commands and the local routes refuse in one sentence, and no call about people or who is asked is made. A Sensei that loses the routes while Genba runs is seen at the first refusal: the sentence is said once, and the action goes away. |
| A key with no person | Sensei says nobody is you. Every item counts and sorts as before, nobody in the list is marked as you, a question can still be handed on, and the item then names who was asked. |
| 200 people, truncated | The list holds the 200 Sensei gives, the answer says it is not whole, and the search finds a person among them. A person beyond the list can be asked by id with the command, and is named by what Sensei answers. |
| Two people with the same name | The list shows both with a short piece of the id beside each. The command refuses the name in one sentence and takes an id. |
| A name that is null | The person is listed last as "A person with no name", can be asked, and the item then waits for "a person with no name". Two of them are told apart by the piece of the id. The command takes their id. |
| A note with odd characters or 501 characters | The note is cleaned and counted as Sensei does it: a NUL and half a surrogate pair are replaced, whitespace is collapsed, a letter outside the basic plane counts once. 500 goes through, 501 is refused here before Sensei is called. A note of only spaces is no note. The note is in no event and no file. |
| The wait ended and a new one began | The new wait is nobody's but the starter's: it reads "waits for you" again, counts again, and can be handed on five more times. Genba sees it in the reading it already makes when an item starts to wait. |

**Not fully closed.**

Sensei took the question and the answer was lost on the way back: Genba says
it could not reach Sensei, and shows who the item waits for at the next
reading of the item, which it asks for at the next round. For that moment
the page is behind Sensei.

A question handed on from another Genba, or from another tool, is seen when
the dialog opens and otherwise within ten rounds for one waiting item, so
with many waiting items it can take longer. Until then the item reads as it
did.

A person removed from the account after being asked: Sensei's events still
name them. Genba then says the item waits for someone else and does not count
it as yours. It can be answered here or handed to another person. Whether
Sensei should move the wait is for Sensei to decide.

"That person is already the one asked" means, on Sensei and in the fake, the
person the newest `asked` event of this wait names. The person who started
the run is not that until an event names them: asking them first writes an
event, and it counts as one of the five. Genba does not lean on either
reading: it reads who an item waits for from the events.
