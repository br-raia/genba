# Merging and reverts

A line can be set so that the merge of each pull request it opens is offered
to a person in Needs you. The person allows it, and GitHub merges it once
the branch's own checks pass. A change that was merged can be taken back the
same way. When a change a line made is taken back, the line loses the step.

Nothing merges by itself. A line never merges, Genba never merges, and
Sensei never merges without a person having allowed that pull request at
that commit.

None of it
has run against a real Sensei: Sensei's side is built beside this one, and
every test here runs against the fake in `src/fake/`.

## What the owner decided

1. A person allows each merge. A line set to `may: merge` is one where the
   merge is offered in Needs you.
2. Only into repositories an admin switched on in Sensei, and only where the
   base branch has required checks on GitHub. GitHub does the merge when its
   rules are met. Never with no checks.
3. Admins and developers may allow a merge and may set a line to `merge`.
   Viewers may not.
4. Sensei marks a draft ready for review when its merge is allowed.
5. The person's name is written in the merge commit: "Allowed by Ana Lima
   through Sensei".

## The step

`may: merge` is the fifth step of what a line may do, above "Opens a pull
request". Its name on the pages is **Offers the merge**.

| Step | In the file | What the line does |
| --- | --- | --- |
| `proposes` | `may: propose_only` | Only proposes |
| `asks` | a person station after the change | Asks before it pushes |
| `draft` | `draft: true` on the change | Opens a draft pull request |
| `opens` | `may: open_pull_requests` | Opens a pull request |
| `merge` | `may: merge` | Opens a pull request, and its merge is offered in Needs you |

Toward Sensei a line that may merge is a line that opens pull requests: the
same agents, the same rule, the same policy. The step lives in Genba. Only
the line's digest differs, so Genba sees a file that was changed by hand and
asks for the line to be turned on again.

A file can say `may: merge` together with a person station or `draft: true`.
The pull request then opens as those say, and its merge is offered after.

**How a line gets there.** As every other step: Genba offers it, with the
line's own numbers, and a person says yes. The numbers are not the ones of
the steps below. The last step is earned by what people did with the line's
pull requests:

- the row counts pull requests **merged by a person, with none taken back**,
  newest first, of the items made since the line reached its step;
- a pull request that is still open neither adds to the row nor breaks it;
- one that was closed without merging, whose checks fail, or whose change
  was taken back breaks it, and so does an item that failed, was sent back
  or needed a correction;
- the offer is made after as many in a row as Settings says (20 unless
  changed), and only where a merge could be allowed: this Sensei merges,
  says what became of pull requests, and has not said the repository is
  switched off.

The offer says: "The last 20 pull requests of this line were merged by a
person, and none was taken back. Offer the merge of this line's pull
requests in Needs you? A person still allows each one."

**Who may set it.** On one machine, the person. On a server, an admin or a
developer: the three routes of the step (`/api/lines/:line/merge-level/...`)
need the level "answers", and do this one step whatever the body says.
Every other step stays an admin's. The server checks it. The page only
hides the button. A line whose file is kept in a repository gets the step
by a pull request there, as every other change to it.

**Lowering it** is any person who may change lines, at any time, as before.

## What Sensei and GitHub must have

| What | Where it is set | What Genba says without it |
| --- | --- | --- |
| A Sensei that merges | Told by the key `merge` being on a run | "This Sensei cannot merge yet, so a line that may merge opens pull requests and a person merges them on GitHub." |
| Merging switched on for the repository | An admin, in Sensei, under Runs, Connections | "No admin has allowed merging into this repository. An admin allows it in Sensei, under Runs, Connections." |
| A connection Sensei can merge through | Sensei's GitHub App | "Sensei is not connected to this repository in a way it can merge through. Connect it with Sensei's GitHub App, under Runs, Connections." |
| Required checks on the base branch | A branch rule on GitHub | "The base branch has no required checks on GitHub, so nothing would hold a merge back. Add a rule with required checks to the branch on GitHub, then allow the merge again." |
| Auto-merge allowed | The repository's settings on GitHub | "The repository does not allow auto-merge on GitHub. Turn on "Allow auto-merge" in its settings on GitHub, then allow the merge again." |

Against a Sensei without merging nothing breaks and nothing is refused when
a line is read: a line set to `merge` works as one that opens pull requests,
its page says the one sentence above, and no merge is offered anywhere.

## Allowing a merge

For an item of a line that may merge whose pull request is open, Needs you
shows one card: the pull request, its checks in words, its branch, and what
will happen. One button: **Allow the merge**.

What will happen, as the card says it:

- GitHub merges it once its checks pass.
- Sensei marks the draft ready for review. (Only on a line whose change
  opens as a draft.)
- The allowance is for this commit and ends in 24 hours.
- Your name is written in the merge commit.

| State | What the page says | What can be done |
| --- | --- | --- |
| Not allowed yet | "Nobody has allowed the merge yet." | Allow the merge |
| Waiting for its checks | "Ana Lima allowed the merge. GitHub merges it once its checks pass." | Take it back |
| Merged | "GitHub merged it. Ana Lima allowed it." | Take it back (the change, see below) |
| GitHub refused | "GitHub would not merge it." with GitHub's words | Allow the merge again |
| Lapsed | "The allowance ended before GitHub merged it. It is asked again." with which of the two reasons | Allow the merge again |
| Allowance taken back | "Ana Lima allowed the merge, and it was taken back before GitHub merged it." | Allow the merge again |
| Not known | "Sensei says something about this merge that this Genba does not know." | Nothing |

One that waits for its checks is not in Needs you: nothing about it waits
for a person. It shows on the item, with "Take it back". Refused, lapsed
and taken back are in Needs you again, with the reason.

What GitHub says of the pull request comes before what was allowed. A pull
request merged by hand on GitHub reads "It was merged on GitHub." One
closed by hand reads "The pull request was closed without merging, so there
is nothing to merge." and offers nothing.

GitHub's words are other people's text. Sensei gives them on one line.
Genba takes out control characters, keeps at most 2000 characters, and a
card shows 160 of them with "Read it all".

**A person who may not allow** (a viewer on a server) sees the same card
with the state and "An admin or a developer can allow this." in place of
the button. Such a card sorts with what waits for someone else and is not
counted for them.

**A merge nobody can allow here yet** (the repository is not switched on)
shows the card with the reason and no button, sorts last, and is counted
for nobody.

**How it is drawn.** A merge is a path of three stops, each with a word
beside it: a person allows it, its checks pass, GitHub merges it. Under the
path are labelled lines (the pull request, its checks, its branch, who
allowed it and when, and how long the allowance still holds), then what
will happen, then one sentence and one button. Allowing has no dialog in
front of it: the card already says what will happen, and an allowance can
be taken back. In the list of Needs you a merge is drawn as an item that
went through every station, with a last dot that asks, or one that stopped
when GitHub refused, and under its name the line and the state in a word.

**On the item's page** the same card sits under the journey, side by side
so its button is in view. It says who allowed the merge, also after the
change was taken back.

**On the floor** a line says how many of its merges wait for a person
("3 pull requests wait for a person to allow their merge."), with one
button to the one that waited longest. With many lines its tile says
"3 merges to allow".

## Refusals

Every code of the contract has its own sentence. Genba says its own, so a
refusal reads the same wherever it shows. Genba answers `409` with Sensei's
code, and `502` for `github_did_not_answer`: here `403` only ever means
that the person's level in this Genba is too low.

| Code | What the person reads |
| --- | --- |
| `key_cannot_merge` | Sensei takes a merge only from a key a person made for themselves, and this key is not one. Sign in to Sensei as yourself, then try again. |
| `role_cannot_merge` | Your role on Sensei cannot allow a merge. An admin or a developer can. |
| `repository_does_not_allow_merging` | No admin has allowed merging into this repository. An admin allows it in Sensei, under Runs, Connections. |
| `no_pull_request` | This item has no pull request to merge. |
| `not_open` | The pull request is not open any more. It was merged or closed on GitHub. |
| `conflicts` | The pull request has conflicts with its base branch. Resolve them on GitHub, then allow the merge again. |
| `connection_cannot_merge` | Sensei is not connected to this repository in a way it can merge through. Connect it with Sensei's GitHub App, under Runs, Connections. |
| `branch_has_no_rules` | The base branch has no required checks on GitHub, so nothing would hold a merge back. Add a rule with required checks to the branch on GitHub, then allow the merge again. |
| `auto_merge_is_off` | The repository does not allow auto-merge on GitHub. Turn on "Allow auto-merge" in its settings on GitHub, then allow the merge again. |
| `github_did_not_answer` | GitHub did not answer Sensei, so nothing was allowed. Try again in a moment. |
| `not_waiting` | This merge is not waiting any more, so there is nothing to take back. |
| `not_merged` | This change is not merged, so there is nothing to take back. |
| `already_reverted` | This change was taken back already. |

Genba's own refusals for the same routes:

| Code | When |
| --- | --- |
| `level_too_low` (403) | On a server, a person who only sees. Checked before the body is read. |
| `sign_in_again` (401) | On a server, the person's own key is not there. The server's key is never used in its place. |
| `no_merge` | This Sensei cannot merge. |
| `line_may_not_merge` | The line is not on the step `merge`, so the merge of its own pull requests is not offered. |
| `sensei_unclear` (502) | Sensei answered and did not say what became of it. Nothing is shown as allowed. |
| `sensei_unreachable` (503), `sensei_...` (502) | Sensei did not answer, or answered 5xx. Genba does not know whether Sensei took it, shows nothing as allowed, and reads the item again. |

## Taking a change back

On a merged item, **Take it back** asks first, in a dialog, then asks
Sensei to open the pull request that takes the change back. That pull
request shows in Needs you with its own "Allow the merge", and is merged the
same way: a person allows it, GitHub merges it under the branch's rules.

It is offered on every merged item of a Sensei that merges, whatever the
line may do: taking a change back should not wait for a step.

When Sensei says the change was taken back (`reverted.state` is `done`),
whoever did it and however:

- it is **counted once**: on the item ("This change was taken back."), in
  the line's numbers toward the step, and on Numbers ("1 merged change was
  taken back.");
- a line on the step `merge` **goes down** to what the rest of its file
  says, which is opening pull requests unless the file also has a person
  station or a draft. Its merges are no longer offered;
- the line's page says when and why, and who can raise it again: "The
  change of #482 was taken back, so Genba lowered this line. It opens a
  pull request, and its merges are no longer offered. An admin or a
  developer can raise it again."

Lowering changes only what Genba keeps. The file still says `may: merge`,
and nothing is sent to Sensei: toward Sensei the line opened pull requests
all along. So it works the same for a line kept in a folder and one kept in
a repository, and a line is never left half changed.

**When it is applied.** As Genba reads Sensei: on a server as the server
reads, on one machine when Genba is next open. Genba reads a merged pull
request again now and then for thirty days, one run every tenth round, in
turn with the open ones, so a revert of an item the list no longer holds is
still seen.

**Once.** Each revert is kept by its item's id (the newest 200 of a line).
One that is kept is not counted and not acted on again, however often it is
read, by however many Genbas on the same folder. A revert Sensei dates
before the line was last set to its step is counted and lowers nothing.

**Where it shows.** The line's page, under "What it may do", says when and
why in one line above the numbers, with the numbers the line had when it
was lowered (the count toward the next offer starts again, so those would
read zero). The floor says it at the line, and a tile says "lowered by a
revert", until a person raises the line again or lowers it further.

**Raising it again.** A person raises the line again from its page ("Raise
it again"), with no offer to wait for, or by a new offer: the count starts
again after the revert. The same revert read again does not lower it.
Turning the line on again, or the file being sent again from a repository,
does not raise it: only a person does. A file that no longer says `merge`
ends the hold.

## Whose key

Allowing a merge, taking an allowance back and asking for a revert go to
Sensei with the key of the person who pressed the button, so Sensei records
them and writes their name. On a server that is the person's own key and
never the server's: when it is not there, the action is refused with "Sign
in to do this." On one machine it is the person's key, as everything else.

## No command

The `genba` command has no command that allows a merge, takes an allowance
back or opens a revert, and Sensei offers no MCP tool or command for it
either. A merge is allowed by a person at a page. `genba may <line>` shows
the step and answers an offer, as for every step.

## What Genba reads of Sensei

Everything that touches Sensei's shapes is in `src/sensei/merge.ts` and the
three methods of `src/sensei/client.ts`. The fake is `src/fake/merge.ts`.

On a run (`GET /v1/runs`, `GET /v1/runs/{id}`):

- the key `merge` being there at all: whether this Sensei merges;
- `merge.state`, `merge.of`, `merge.allowed_by.id`, `merge.allowed_by.name`,
  `merge.allowed_at`, `merge.sha`, `merge.merged_at`, `merge.why`.
  `merge.method` is read and shown nowhere;
- `reverted.state`, `reverted.pull_request.url`,
  `reverted.pull_request.number`, `reverted.asked_by.id`,
  `reverted.asked_by.name`, `reverted.at`;
- `pull_request`, as before.

Routes:

- `POST /v1/runs/{id}/merge` with `{}` or `{"of": "revert"}`. Genba never
  sends `method`. It reads `merge` and `pull_request` of the answer, and
  takes 200 and 202 alike;
- `DELETE /v1/runs/{id}/merge`: reads `merge`;
- `POST /v1/runs/{id}/revert` with `{}`: reads `reverted`;
- `GET /v1/repos`: `can.merge` and `merge_why` of each repository, read once
  this Sensei is known to merge, then every tenth round, and after a
  refusal about the repository.

Codes: the thirteen of the table above. A 404 or 405 on one of the three
routes that is not `run_not_found` is read as a Sensei that cannot merge.

Events: none. `merge_allowed`, `merged`, `merge_refused`, `merge_lapsed`,
`merge_taken_back`, `revert_proposed` and `reverted` say what the two keys
say, so Genba does not read them.

## Where the contract and the plan said nothing

- **The step is the fifth level**, named "Offers the merge".
- **What earns it**: pull requests merged by a person with none taken back,
  counted as above. Open ones wait. The number is the one Settings has.
- **A revert lowers by Genba's record alone**, never by rewriting the file.
- **A revert dated before the step was last set** is counted and lowers
  nothing.
- **Raising again needs no offer** while a revert holds the line.
- **A developer sets only this step**, through routes of its own.
- **Anyone who may allow may take an allowance back**, not only the person
  who gave it.
- **Taking a change back is offered whatever the line may do.**
- **Waiting is not in Needs you.** Refused, lapsed and taken back are.
- **The checks of the pull request that takes a change back** are not
  known to Genba: Sensei gives its address and number only. The card says
  "Its checks show on GitHub."
- **The branch** is read from the item's change when its stations were
  read. It is left out when they were not.
- **Sensei's 403s are 409 here**, with Sensei's code.
- **Which reason made an allowance lapse** is told from `why` by its words,
  for the usage event only. The page shows `why` as it came.
- **Usage events for merged, refused and lapsed** are recorded when Genba
  sees the state move in front of it, not for what it finds already so when
  it opens.
- **When an allowance ends** is worked out here: 24 hours after
  `allowed_at`. Sensei gives no time for it. It is shown only while the
  allowance waits ("ends in 21 h"), and Sensei's `lapsed` is what ends it.
- **Who allowed a change, once it is being taken back.** Sensei's `merge`
  is the latest allowance, so it turns to the pull request that takes the
  change back when that one is allowed. Genba keeps the change's own
  allowance it saw, in memory.
- **The numbers at a lowering** are kept with it, since the count toward
  the next offer starts again there.
- **Allowing has no dialog, taking a change back has one.** An allowance
  can be taken back until GitHub merges. A revert opens a pull request.
- **On the floor a lowered line says so before its merges.** A line a
  revert holds offers no merges of its own. A pull request that takes a
  change back still shows in Needs you.

## The demo and the pictures

`--demo` has a fourth line, Dependency updates, that may merge. Its pull
requests wait to be allowed, wait for their checks, have failing checks,
were refused with long words from GitHub, or lapsed. Some were merged with
a name in the commit, and one merged change has a pull request open that
takes it back. `--demo=many` has one line that may merge, one a revert
lowered, and one on its way to the offer. A line that may merge gets no new
issue while six of its pull requests are open, so what waits stays what a
person saw until they allow some. The made-up GitHub merges an allowed pull
request twenty seconds after its checks pass.

`node scripts/shots-merging.mjs` (after `npm run build`) takes the pictures
of every state at 1280 by 800 and 1024 by 640, against the fake Sensei, and
ends with an error when a page scrolls sideways. `npm run e2e` walks one
merge: allowed in Needs you, merged, and its change asked to be taken back.

## Pressure tests

Each row has a test in `test/merge-pressure.test.ts` whose name starts with
the row's words.

| What happens | How the design closes it |
| --- | --- |
| A viewer presses through the API directly | Each of the six routes has the level "answers", checked on the server before the body is read. A person who only sees is answered 403 `level_too_low` with who can, and Sensei is not called. |
| The person's key is missing on the server | The three actions go out only with the person's own key. With none, the answer is 401 "Sign in to do this." or "sign in again", the server's key makes no call to the route, and nothing is shown as allowed. |
| Two people allow at once | Sensei keeps the first and answers the second with the same allowance. Genba takes turns for one item, shows who allowed it, tells the second person so, and the commit carries the first name. |
| Allow pressed twice | The second press is answered with the allowance there is. One allowance, one name, and the page says it was already allowed. |
| Sensei without the ability | A line set to `merge` turns on and works as one that opens pull requests. Its page says the one sentence. Nothing is offered in Needs you, no merge route is called, and the actions refuse with `no_merge`. A Sensei that loses the routes is seen at the first 404. |
| The repository not switched on | The offer of the step is not made. On a line already set, the card shows the reason and no button, sorts last and counts for nobody. Pressed anyway through the API, Sensei refuses and the sentence names where an admin allows it. |
| Each refusal code | Each of the thirteen codes reaches the person as its own sentence under its own code, and nothing is shown as allowed. |
| The head moves while waiting | Sensei turns the allowance into `lapsed` and says why. The item is in Needs you again with the reason, and allowing again is for the new commit. |
| 24 hours pass | The same, with the other reason. Nothing merges after the allowance ended. |
| Taken back twice | The second is refused with `not_waiting` in a sentence, the item is read again, and one usage event is recorded. |
| The item's pull request closed or merged by hand on GitHub meanwhile | What GitHub says comes first: the card goes from Needs you, the item says merged on GitHub or closed, and allowing is refused with `not_open`. |
| A revert asked twice | Sensei answers the second with the pull request that is open. One pull request, one card in Needs you. |
| A revert seen that Genba did not ask for | It is counted and lowers the line exactly as one asked through Genba. |
| A revert of an item on a line whose level is already lower | It is counted, and the step and its history do not move. |
| Two reverts on one line | Both are counted. The first lowers the line, the second finds it lower: one change in its history. |
| A level raised after a revert and the same revert read again | The revert is known by its item's id, so it is not counted or acted on again: the line stays where the person put it. |
| Genba closed while it happened and opened later | The first reading after opening finds the change taken back, counts it once and lowers the line, on a Genba that kept its folder. Opening again changes nothing more. |
| A line with hundreds of items | Needs you is read in pages from an index of open pull requests, sorted as before, and the count for the bar is the same number. |
| Sensei answering 5xx or not at all | The call is sent once. The person reads that Genba does not know whether Sensei took it, nothing is shown as allowed, and the item is read again. |
| Odd characters in GitHub's words | Control characters and line ends are taken out, the text is cut to 2000 characters, the card shows 160 with the rest one press away, and nothing of it reaches a usage event. |

**Not fully closed.**

Sensei took an allowance and the answer was lost on the way back: Genba
says it does not know, and shows the allowance at the next reading of the
item. Until then the page shows the merge as not allowed while GitHub may
merge it.

Genba counts a revert when it reads it. On one machine that is closed for
longer than Sensei lists a line's items (the newest 200) and longer than
the thirty days a merged pull request is read again, a revert can go unseen.

A revert Sensei gives no date for lowers the line also when it happened
before the step was set: Genba cannot tell.

Who allowed a change is kept in memory once Sensei speaks of the pull
request that takes it back. A Genba opened after that shows the change as
merged, and the card of its merge is left out: it does not say who allowed
it, and does not say nobody did.

Whether the base branch has required checks is known only when a merge is
asked for. A line can be on the step with every card refused by
`branch_has_no_rules` until the rule is added on GitHub.
