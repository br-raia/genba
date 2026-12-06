# Asking someone else about an item that waits

A person hands a waiting item's question to a named person of the account.
Sensei tells that person the way it tells anyone that an item waits, when its
notices are on. Genba says the person was asked. It never says how they were
told, because it cannot know that they were.

Everything here is tested against the fake Sensei in `src/fake/`. None of it
has run against a real Sensei: the two routes it needs are not on a server
yet.

**The words here.** This page was written before the pages changed their
words. What it calls an item is an issue a line works on, a station is a
step of a line, and the floor is Home. The API and a line's file keep the
older names. A sentence this page quotes may read a little differently on
the pages now: `docs/first-use.md` has the old words beside the new.

A line's file can also name who is asked, so that nobody has to hand each
item on. "A line that names who is asked" below has that.

Not in this piece: asking an address outside the account.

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

## A line that names who is asked

A line's file names a person with `asks:`, on the line or on a station, by
name or by id (`docs/stage-2.md`). It counts on a server. There
are two ways the person gets asked, and for one wait it is always one of
them, never both.

**Sensei asks.** Sensei has a policy word for it: `asks`, the id of a person
of the account. On a run, on a rule, or on a step of a definition. When a
run with it begins to wait, Sensei writes `asked` right after `waiting`
(`by: "policy"`) and tells the person. Nobody has to have Genba open.

Genba writes it on the step. A line compiles to one definition with a step
for each station (`src/lines/compile.ts`), and the step that can wait is the
one that changes the repository. Its policy gets `asks: <id>`: the person
the file names on the station an item shows at while it waits (the person
station right after it, else the step's own), else the person the line
names. The id is written out, never a name and never an expression.
Nothing goes on the rule or on a run: a schedule takes no policy, a run
started by hand would need it again each time, and a person named on a run
who has left makes Sensei refuse the whole run. The step is one place for
every way a line starts.

**Genba asks.** On a Sensei without the word, Genba does what it did before:
when its server sees an item wait, it hands the question on with
`POST /v1/runs/{id}/ask`. That happens only while the server runs and reads.

**How Genba tells.** The ability `asks_policy`, read when Genba connects,
like the others.

- When the project has a rule, the rule shows it: on a Sensei with the word
  every rule carries `asks`, null where nobody is named.
- When it has none, Genba asks Sensei to check one definition whose step
  names a person (`POST /v1/agents/check`). A check saves nothing, starts no
  run and asks nobody. Taken, or refused for who the person is: the word is
  there. Refused as an unknown key, with the keys Sensei does know: it is
  not.
- When neither could be read, it is not known. Genba sends nothing about who
  is asked and asks as before.

Telling costs no run, and it is done before a line is sent, so no line is
ever half made over it.

**Never both.** The run says which it is. A step that carries a person
makes a run whose policy carries `asks`, and Genba reads that on the run
that waits. Such a wait is Sensei's to ask about, and Genba hands nothing on
for it, whoever the file names by then. Every other wait is Genba's, once.
The hand-on by a person ("Ask someone") is as it was, on either Sensei.

What Genba does in each case, each held by a test in
`test/asks-policy.test.ts`:

| Case | What happens |
| --- | --- |
| Sensei has the word | The id goes on the step when the line is turned on. Sensei asks the person when an item starts to wait. Genba makes no call to the ask route and records no `line.asked` event. |
| Nobody has Genba open | Sensei asks all the same. |
| Sensei does not have the word | Nothing about who is asked is sent, and the line compiles exactly as before. The plan says "This Sensei cannot ask the person a line names by itself yet, so Genba asks them, which it does only while it runs." Genba hands the question on. |
| Genba could not tell | A line turned on then is sent as without the word, and the plan says "Genba could not check whether this Sensei asks the person a line names by itself, so Genba asks them, which it does only while it runs." A line that is on already keeps what it sent last: it does not read as changed because Sensei could not be asked, and a wait whose run carries a person is still Sensei's. |
| The file names nobody Sensei has, two people, or someone whose role cannot answer | The file says so at that line as soon as it is saved, in the sentences it had before. That step is sent without a person. The line can still be turned on. Nobody is asked by name there, and the wait is the starter's. |
| An id from another account, in a file someone copied | The same: nobody of this project has the id, the file says so at its line, and the id is never sent. Sensei would refuse it too, and says why in the same way. |
| The person leaves after the line is on | Sensei reads the person again when a run begins to wait. It asks nobody by policy, and the wait is the starter's as before. Genba does not ask in their place. Once Genba has read the people again, the file says so at its line and the line reads "Sensei does not have who this line asks as it is now. Turn it on again to send it." The line keeps working meanwhile. |
| The person leaves between the reading of the people and the send | Genba reads the people again right before a line is sent. If they left before that, the plan is not the one shown and the send is refused (`plan_changed`). If they left in the moment after, Genba's check of the definition catches it before anything is saved: 409 `cannot_ask`, "Sensei cannot ask someone this line names: they left the project, or their role can no longer answer. The line on Sensei is as it was. Look at the plan again." |
| A line that compiles to a batch | No line of Genba does: every line is a definition with steps. Sensei takes no `asks` for a batch, on a run or on a step, because a batch never stops to ask. Genba never writes `asks` on a run. |
| Several stations that name different people | Each step that can wait carries its own person: the one named on the station an item shows at while it waits, else the line's. A station that names someone who cannot be asked asks nobody; the line's person is not put in their place. It is the same reading Genba's own hand-on uses, and a test holds the two against each other. |
| The line is changed while its runs wait | A run that waits keeps who it was made with. Genba asks nobody a second time for it. Until the line is turned on again it reads "Sensei does not have who this line asks as it is now. Turn it on again to send it." After that, new items ask the new person. Where the lines are kept in a repository, the server sends the change by itself. |
| A line that was on before Sensei had the word | Its runs carry no person, so Genba hands their waits on as before, once each. The line reads as changed until it is turned on again, and from then on Sensei asks. |
| A try of a line | A try pushes nothing, so no change of it waits for a person, and nobody the line names is asked. Its runs are the person's who tried. A line that is on and whose asks moved is not tried until it is turned on again, and one sentence says so. |
| Genba on one machine | A name does nothing there, as the file already says. Nothing about who is asked is sent, whatever Sensei can do. |
| Genba's own ask after Sensei's | There is none. Sensei's ask is one of the five of a wait, so four are left for people to hand the question on. Genba spends none of them. |

**Not fully closed.**

A try asks nobody because nothing of a try waits: a station of Genba has no
tools, and a change is never pushed in a dry run. Sensei drops the person a
rule names for a try, and does not drop the one a step names. If stations
get tools one day, a try's wait would ask the person the step names.

No usage event says that Sensei asked by policy. `line.asked` counts only
what Genba handed on, so on a Sensei with the word it stays at nothing.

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
cannot, one with no name. On the floor with four lines, #485 of "Issues to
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
