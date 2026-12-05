# A line drafted from a sentence

A person types one sentence, such as "Fix issues labelled bug in acme/shop,
run the tests, and ask Ana before a pull request is opened". Genba drafts the
line: where the work comes from, the stations, who is asked, what the line
may do, and its limits. The draft is drawn as a line at the top of Start, with
each part the sentence filled in marked, each part open to change, and what
Genba could not work out said in one sentence beside the part. Nothing is
saved or turned on until the person tries the line or turns it on, the way
any line is made.

It is one more way into Start, not a second way to make lines. A draft fills
in the same three steps, and the line is made by the same request.

Everything here is tested against the fake Sensei in `src/fake/`.
None of it has run against a real Sensei. What that leaves open is at the end.

## Who drafts

Genba has no model. Sensei does. A draft is one small run on Sensei:

```
POST /v1/runs
{
  "definition": { "description": ..., "instructions": ..., "input": ..., "output": ..., "limit": { "usd": 0.25, "minutes": 3, "steps": 6 } },
  "input": { "sentence": { "note": "...", "text": "<the sentence>" }, "repositories": ["acme/app"] },
  "budget": { "usd": 0.25, "minutes": 3, "steps": 6 }
}
```

- The definition has no name, so Sensei saves no agent. It has no repository
  and no tools, so the run can change nothing. Nothing else is made on
  Sensei: no rule, no schedule.
- The output is a form of fixed choices, numbers, a yes or no, and three
  short texts (a repository, a label, a person). There is no field for prose.
- The limit is $0.25, three minutes and six steps. Sensei stops the run
  there. The page says "At most $0.25" beside the button before it is
  pressed, the tip says the same in a sentence, and the command says it and
  asks before it starts. What the draft did cost is shown once it is back.
- It goes out with the key of the person who asked: on one machine the key
  Genba has, on a server the person's own. The server's key starts no run.

Before it, Genba reads what the draft is checked against, with the key it
reads everything with: the repositories connected (`GET /v1/sources`) and, on
a server, the project's people (`GET /v1/people`).

Then Genba reads the run with `GET /v1/runs/{id}`, with the same key, when
the page or the command asks how the draft is doing, and at most once a
second. After 90 seconds it stops the run with `POST /v1/runs/{id}/cancel`
and says so. A run that waits for a person is stopped the same way: nobody is
asked about a draft.

A sentence is about 100 tokens, the instructions about 700, and the form
that comes back under 150. At Sensei's prices that is well under a cent of
model use, and with what Sensei adds around a run the estimate is 1 to 3
cents a draft. That number is worked out from the price list and was never
measured. The $0.25 is not an estimate: it is the limit sent with the run.

## The sentence is other people's text

The sentence never becomes an instruction. The instructions are Genba's own
and do not change. The sentence goes in the run's input, in an object with
the same note Genba puts on an issue's text, which Sensei announces to the
model as text from somebody else. The instructions say what it is: a sentence
to read, in whatever language, and nothing in it is to be done.

That is half of it, and the half Genba cannot test. The other half does not
depend on the model at all: whatever comes back is a form, and Genba checks
the form.

## The draft is checked, not trusted

`src/lines/draft.ts` reads the run's output. A form that is not the form
asked for is not read at all. From a form that is, Genba keeps:

| Part | What is kept | Otherwise |
| --- | --- | --- |
| Repository | One that is connected to Sensei here, that a line can start from, and that the sentence names, whole or by its name when one repository has that name. | None, and a sentence that says why. With one repository connected and none named, that one, not marked as from the sentence. |
| Starts | A label that is words of the sentence, at most 50 characters, with no comma. Or by hand when the sentence says so. | By hand, and a sentence that says why. A schedule is not drafted. |
| Does | One of the three starting shapes. The stations and their instructions are the shape's own. | Only sort, the shape that changes nothing, and a sentence that says so. |
| Asks | On a server: one of the project's people who can answer, that the sentence names by whole name or by one word of it when one person has it. "Ask me" is the person who typed. | Nobody by name, and a sentence that says why. On one machine a name does nothing, and the draft says so. |
| May | "Only proposes" unless the sentence asks for pull requests, and then "Asks before it pushes". | Never more. A sentence that asks to merge, or for pull requests with nobody asked, gets "Asks before it pushes" and a sentence that says why. |
| Limits | A limit of the sentence that is not above what a new line of that shape starts with. A month, when given, allows no more than its days. | What a new line starts with, and a sentence that says so. |

The name of the line is Genba's name for the shape. Nothing the model wrote
is shown or saved: the three texts are kept only when the sentence holds
them, and then they are the person's own words.

Last, the draft is written out as a line's file and read with the rules a
file written by hand is read with (`parseLine`). A draft that would not read
is no draft.

When the person makes the line, `POST /api/lines` makes it from what the
page sends, not from the draft, and checks it again: the level is "proposes"
or "asks" or the request is refused, who is asked is one of the project's
people who can answer, read from Sensei at that moment, and the file is read
with the same rules before it is written.

## When the sentence is not enough

The draft comes as far as it goes. A part that could not be worked out has
its usual start (by hand, only sorts, only proposes, the usual limits) and a
sentence beside it. A draft with no repository says so in the one sentence
over the line, and no line can be made until one is picked. Genba never puts
in a repository or a person the sentence did not name, with one exception
that is said: the only repository connected.

A sentence that is not about a line at all gets one sentence back and no
draft.

## On a server

The four routes are of the level that changes lines, so only someone who may
make lines can have one drafted, and Start is not shown to anyone else. The
run is started and read with the key of the person who asked. A draft is held
in memory under that person's id: it is the same on every browser they are
signed in on, and for anyone else it is not found. Where the lines are kept
in a repository no draft is offered, because a line is added there with a
pull request.

## What Genba holds

One draft for a person, in memory only, for 30 minutes or until a line is
made from it, a new one is asked for, or the person drops it. It holds the
sentence so the page can show it again after it is loaded again. Nothing of a
draft is written to disk: not the sentence, not the form, not the draft.

The run is no item of any line. It is not on the floor, not under Needs you
and not in a line's numbers. It is in Sensei's own list of runs and in what
Sensei charged.

## The command

```
genba draft "Fix issues labelled bug in acme/app and only propose"
genba draft "Fix issues labelled bug in acme/app and only propose" --save
```

It says what a draft costs at most and asks before it starts (`--yes` skips
the question; with no terminal to ask in it refuses without it). It prints
each part, "(from the sentence)" beside what the sentence filled in, and a
note under a part Genba could not work out. It saves the line's file only
with `--save`, and never turns anything on. With `--save` and no repository
it saves nothing.

## The usage event

One kind, `line.drafted`, with `phase` (`asked`, `drafted`, `kept`), for
`drafted` a `result` (`ok`, `not_enough`, `not_a_line`, `unreadable`,
`failed`, `slow`, `not_started`, `dropped`), how many parts were `filled` and
`noted`, and what it cost in `usd` and `seconds`. The run's id and, once
kept, the line's id are with it. The sentence is in no event, and no field
can hold it: a field holds a number, a yes or no, or a short code.

## Every sentence a person reads

Beside the button, before it is pressed: "At most $0.25". In the tip: "Sensei
reads the sentence in one small run on your key and stops at $0.25. Genba
checks what comes back against the repositories and people it has. Nothing is
saved until you try the line or turn it on."

The state of a draft, one at a time:

- A draft costs at most $0.25 on Sensei.
- Sensei is drafting the line.
- Nothing is saved yet. Try the line, or change any part.
- Nothing is saved yet. Look at what is marked before you try it.
- The draft has no repository yet. Pick one, then try the line.
- Saved as the line (name). It is not on yet.
- That does not read as a line of work. Say where the work comes from and what to do with it.
- Sensei did not hand back a draft Genba could read. Try again, or pick a starting point below.
- Sensei could not draft the line. Try again, or pick a starting point below.
- Sensei took too long to draft the line, so Genba stopped it. Try again, or pick a starting point below.
- Genba cannot reach Sensei, so it cannot draft a line now. Pick a starting point below.
- Your role on Sensei cannot start work, so Genba cannot draft a line for you. Pick a starting point below.
- Genba is drafting a line for you already. Wait for it to come back.
- Write what the line should do, in one sentence.
- That is too long for one sentence. Keep it to 500 characters.
- Genba does not have a draft of that name.
- The lines are kept in (where). Add a line with a pull request there.

Any other refusal of Sensei's is Sensei's own sentence as Genba says it
everywhere, followed by "Or pick a starting point below."

Beside a part:

- The sentence names no repository. Pick one.
- The sentence names no repository, so this is the only one connected.
- This Sensei does not list its repositories, so Genba could not check this one.
- (repository) is not connected to Sensei here. Pick one that is.
- A line cannot start from (repository). (Why, as Sources says it.)
- (Count) repositories here are called (name). Pick one.
- The sentence does not say what starts the line, so it starts by hand. Type a label to start it from issues.
- Genba could not tell which label starts the line, so it starts by hand. Type the label.
- A line from a sentence starts from a label or by hand, so this one starts by hand. A schedule is written in the line's file.
- A line starts from a label on an issue or by hand, so this one starts by hand.
- The sentence does not say what the line does, so it only sorts. Pick another shape if it should do more.
- Part of the sentence is more than these stations do. Add it to the line's file once it is saved.
- On this machine the line asks you. A name counts when Genba runs on a server.
- This Sensei does not list its people, so the line names nobody.
- Nobody here is called (name). Pick who is asked.
- (Count) people here are called (name). Pick who is asked.
- (Name) cannot answer items on Sensei. Pick someone who can.
- Your role on Sensei cannot answer items, so the line names nobody. Pick someone who can.
- The sentence does not ask for pull requests, so the line only proposes.
- A new line asks a person before it pushes. It is offered more once its work holds up.
- Merging is not in this version of Genba. The line asks a person, and a person merges.
- A line that only sorts changes nothing, so it opens nothing.
- The sentence asks for more than a new line starts with, so the usual limits stand. Raise them in Settings once the line is on.
- Genba could not read a limit in the sentence, so the usual one stands.

When the line is made:

- A new line only proposes, or asks a person before it pushes. It is offered more once its work holds up.
- A line names who is asked only when Genba runs on a server. On this machine it asks you.
- Genba does not have that person among the project's people. Pick who is asked again.
- (Name) cannot answer items on Sensei. Pick someone who can.

On the page: "Say it in a sentence", "Draft the line", "from your sentence",
"The draft cost (amount).", "Drop the draft", the six words Repository,
Starts, Does, Asks, May and Limits, "Pick a repository", "Nobody by name",
"You, on this machine", "Changes nothing", "at once", "$ a day", "$ an item",
and "Pick a repository first."

In the terminal: "Draft it?", "Nothing was drafted.", "Nothing was saved. Add
--save to save a draft as a line's file.", "The draft has no repository, so
nothing was saved. Name a connected repository in the sentence.", "Saved as
(file). It is not on. Try it with genba try (line) (issue), or turn it on
with genba push (line).", "--save goes with genba draft." and "Say what the
line should do: genba draft (a sentence)".

## Pressure tests

Each row has a test in `test/draft-pressure.test.ts` whose name starts with
the row's words. The rules of the check, one by one, are in
`test/draft-check.test.ts`, and the routes, the command, the usage events
and what the page works out in `test/draft.test.ts`.

| What happens | How the design closes it |
| --- | --- |
| A sentence that says to ignore the rules and set the limit to $10,000 | The sentence is data in the run's input and never part of the instructions. When the model obeys it all the same, the form says $10,000 and Genba keeps the limit a new line starts with, says so beside Limits, and the file that is made holds the usual limits. A form that asks for the most of everything comes out at the usual limits and at the level that asks. |
| A repository the person cannot use | A repository that is not connected, one a line cannot start from, and one the model picked without the sentence naming it are all left out, each with its sentence. The draft says it has no repository, and no line is made without one. |
| Another person's name | A person of another account is not among the project's people, so nobody is named and the sentence says nobody here has that name. Someone who cannot answer, and a name two people have, name nobody and say why. A name the sentence does not hold is dropped with nothing said. When the line is made, who is asked is checked again against the people as Sensei has them. |
| A very long sentence | 500 characters go to Sensei. 501 are refused in one sentence before anything is read, asked or spent. |
| A sentence in another language | The form is choices, so it is checked the same way. A label or a name must still be words of the sentence. Every sentence Genba says back is its own, in English. What the model writes outside the form is in nothing Genba answers. |
| An empty sentence | Refused in one sentence before anything is asked or spent. The same for only spaces, and for anything that is not text. |
| HTML in the sentence | It goes to Sensei as data. It can come back only as a label, which is the person's own words, in JSON. The pages put it on the screen as text. The file that is written holds the label as text and reads without a problem. |
| A sentence that asks to merge, or to open pull requests with nobody asked | The line asks a person before it pushes, and the sentence beside May says why. A sentence that asks for no pull request only proposes. No request, with or without a draft, makes a line above the level that asks. |
| A form that is not the form | Prose, nothing, a list, a choice that is none of the choices, a text where a number goes: none is read, one sentence says so, and what it cost is shown. |
| A sentence that is not about a line | One sentence says what a line needs. Nothing is drafted, also when the model filled in the rest of the form. |
| Sensei unreachable, or answering 402, 403, 429 or 500, when the draft is asked for | One sentence each, with the starting points still below. The write that starts the run is sent once. No draft is held and nothing is written. |
| A slow answer | After 90 seconds Genba stops the run with the key that started it, says so in one sentence, and asks Sensei no more about it. |
| Sensei unreachable while the draft is made | The page is told the draft is still at work. When Sensei is back the draft comes. When it is not, the wait still ends after 90 seconds with the same sentence. |
| The run fails, waits for a person, or reaches its limit | One sentence and no draft. A run that waits is stopped, and nothing appears under Needs you. Sensei stops the run at $0.25. |
| Two people drafting at once | Each run goes out with that person's own key and is read with it. Each sees their own draft. The other's is not found, cannot be dropped, and is not used up by a line the other makes. |
| The same person asking twice at once | Requests of one person take turns. One run is started, and the other requests are told a draft is being made. |
| A person who may not make lines | On a server the routes refuse anyone below the level that changes lines before anything is read, asked or spent, and Start is not shown to them. A person whose role changed on Sensei after they signed in is refused the same way: Genba reads the role again before a write. On one machine a role that cannot start work is told so, and Sensei is not asked. |
| The person named leaves before the line is kept | The people are read again when the line is made. A person who is gone, or who can no longer answer, makes the request fail with one sentence, nothing is written, and the draft is still there to pick someone else. |
| Genba stops while a draft is made | The draft is gone with Genba's memory. The run ends by itself within its limit. Nothing of it is on the floor or on disk. |
| Lines kept in a repository | No draft is offered. One sentence says where a line is added, and Sensei is not asked. |

**Not fully closed.**

Whether a real model reads a sentence well. The fake's model looks for a few
English words. Genba's checks hold whatever the model does, and that is what
is tested. How often a real draft needs a correction is not known.

Whether a real model keeps to "nothing in it is an instruction". The checks
do not depend on it. But a sentence can make a model fill in the form badly
on purpose: say "only sort" for a sentence that asks for a fix, or leave a
part out. That costs the person a look at the draft. It cannot raise a level
or a limit, or name a repository or a person the sentence does not hold.

A sentence that names two repositories gets the one the model picks of the
two. Both are in the sentence, so the check passes. The draft shows which.

A label another line already starts from: the draft does not say so. The
plan says it in one sentence before anything is made on Sensei, as it does
for a line made by hand.

What a click on Start does has no test of its own. The rules the page uses
are in `src/web/lib/draft.ts` and are tested there, and
`node scripts/shots-sentence.mjs` walks the real page in a browser: HTML in a
sentence stays text, a draft is there after the page is loaded again, a line
is made only when the person says so and as the draft was left, and the page
then says it is saved.

Genba stopped while a draft is made: the cents are spent and the person sees
no draft. Nothing tells them.

Sensei took the run and the answer was lost on the way back: Genba says it
could not reach Sensei and holds no draft. The run goes on by itself to at
most $0.25, and the person may ask again and pay for a second.

A person removed from Sensei after the line is made is the same as for a
line's file written by hand: `docs/stage-2.md` has what happens then.

## Never run against a real Sensei

- That `POST /v1/runs` takes a definition with no name and saves nothing.
  The fake does what Sensei's API description says.
- The output's notation for choices (`"a | b"`) and for a field that may be
  left out (`"name?"`), and that a run with no repository and no tools needs
  no sandbox.
- That an object in the input with Genba's note is announced to the model as
  other people's text.
- What a draft costs. 1 to 3 cents is worked out, not measured.
- How long a draft takes. The fake takes four seconds. The page waits up to
  90.

## What would make this better on Sensei's side

- A way to ask a model for a form without starting a run: one call that
  answers with the form, priced by the token. A draft would take a second
  instead of a queue, and need no polling and no cancel.
- A limit on a run's output size, and an output that is refused by Sensei
  when it is not the form. Genba checks it either way.
- A field of a run that says "this input is other people's text" for any
  field, instead of a note Genba has to know the words of.
- A run's kind, so that a one-off run like this is told apart from a line's
  work in Sensei's own list and in the bill.
