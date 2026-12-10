# Merging and reverts

A line can be set so that the merge of each pull request it opens is offered
to a person in Needs you. The person allows it, and GitHub merges it once
the branch's own checks pass. A change that was merged can be reverted the
same way. When a change a line made is reverted, the line loses the step.

Nothing merges by itself. A line never merges, Genba never merges, and
Sensei never merges without a person having allowed that pull request at
that commit.

Two words, for two things. **Take it back** is for an allowance that still
waits. **Revert this change** is for a change that was merged.

**The words here.** This page was written before the pages changed their
words. What it calls an item is an issue a line works on, a station is a
step of a line, the floor is Home, and an item's journey is the issue's
story. What it calls a step of what a line may do is a level on the pages
("the top level"). The sentences in quotes and in the tables are the ones
the pages say now.

None of it
has run against a real Sensei: Sensei's side is built beside this one, and
every test here runs against the fake in `src/fake/`. The fake is lined up
with Sensei's code as it was built, read on its branch, and with the two
changes agreed after it (`because`, and the word "revert").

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
   through Sensei". A repository that merges by rebase has no merge commit,
   so there the name is kept by Sensei only, and Genba says so.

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

- the row counts pull requests **merged by a person, with none reverted**,
  newest first, of the items made since the line reached its step;
- a pull request that is still open neither adds to the row nor breaks it;
- one that was closed without merging, whose checks fail, or whose change
  was reverted breaks it, and so does an item that failed, was sent back
  or needed a correction;
- the offer is made after as many in a row as Settings says (20 unless
  changed), and only where a merge could be allowed: this Sensei merges,
  says what became of pull requests, and has not said the repository is
  switched off.

The offer says: "The last 20 pull requests of this line were merged by a
person, and none was reverted. Offer the merge of this line's pull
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
| Merging switched on for the repository | An admin, in Sensei, under Runs, Connections | "Sensei does not merge into acme/app yet. Sensei says:" with what Sensei says of it (`merge_why`), or "Sensei does not merge into acme/app yet. An admin allows it in Sensei, under Runs, Connections." when it says nothing |
| A connection Sensei can merge through | Sensei's GitHub App | "Sensei cannot merge through its connection to this repository: it is connected with a token or a runner, the GitHub App was removed, or the repository is no longer connected. Connect it with Sensei's GitHub App, under Runs, Connections." |
| Required checks on the base branch | A branch rule on GitHub | "The base branch has no required checks on GitHub, so nothing would hold a merge back. Add a rule with required checks to the branch on GitHub, then allow the merge." |
| Auto-merge allowed | The repository's settings on GitHub | "The repository does not allow auto-merge on GitHub. Turn on "Allow auto-merge" in its settings on GitHub, then allow the merge again." |

Against a Sensei without merging nothing breaks and nothing is refused when
a line is read: a line set to `merge` works as one that opens pull requests,
its page says the one sentence above, and no merge is offered anywhere.

A Sensei where merging is turned off for the whole deployment is the same
Sensei to Genba: a run has neither key, the four routes are not there, and
`GET /v1/repos` has no `can`. Nothing is offered, no merge route is called,
and a route called anyway answers `no_merge`.

## Allowing a merge

For an item of a line that may merge whose pull request is open, Needs you
shows one card: the pull request, its checks in words, its branch, and what
will happen. One button: **Allow the merge**.

### The read before allowing

When a person opens the card, Genba asks Sensei what allowing would allow
at this moment (`GET /v1/runs/{id}/merge`). Sensei asks GitHub, and writes
nothing. The card then says, without a press:

- the commit, by its first seven letters ("Commit 00000e4");
- the branch and where it goes ("sensei/000000e4 into main");
- that it is a draft, when it is: "It is a draft. Sensei marks it ready for
  review.";
- whether it can be allowed right now. When it cannot, the card has no
  button and says the sentence of Sensei's code, as the table under
  Refusals has it, with "Read it again".

While it is read the card says "Reading the pull request…" and has no
button. Nothing can be allowed from a card that was not read: when Sensei
or GitHub does not answer, the card says "Genba could not read the pull
request from Sensei just now, so it shows what it last knew and allows
nothing from here. Read it again in a moment." with "Read it again".

**The cost.** Each read is a call from Sensei to GitHub, so Genba reads for
the one card that is open and never for a list:

- the page asks 250 ms after a card is opened, so moving down a list with
  the keys asks for none of the cards passed on the way;
- only where the person looking could allow the merge as far as Genba
  knows. A viewer's card, one that waits for its checks, a merged one and
  one whose repository is not switched on are drawn from what Genba holds;
- the server keeps what it read for 15 seconds, for that item, that pull
  request and that person, so two tabs or a second look ask once;
- a list of hundreds of merges asks nothing until one card is opened.

What the read cannot tell: whether the repository allows auto-merge. GitHub
says that only when Sensei asks for the merge, so such a card reads as
allowable and the press is refused with `auto_merge_is_off`.

### The press

What will happen, as the card says it:

- "Its checks pass, so GitHub can merge it at once." or "GitHub merges it
  once its checks pass."
- "It is a draft. Sensei marks it ready for review." (Only for a draft.)
- "The allowance is for commit 00000e4 and ends in 24 hours."
- "Your name is written in the merge commit." For a repository that merges
  by rebase: "It is merged by rebase, so no merge commit carries your name.
  Sensei keeps who allowed it."

Genba sends the commit it showed (`sha`). When the pull request got a new
commit between the look and the press, Sensei allows nothing and answers
`head_moved`: the person reads "The pull request got a new commit since you
looked at it, so nothing was allowed. Look at the new commit, then allow
the merge.", and the card reads again and shows the new commit.

What the press can come back with:

| Sensei answers | What the person reads | What the card shows |
| --- | --- | --- |
| waiting | "The merge is allowed. GitHub merges it once its checks pass." | Waiting for its checks |
| merged (the branch's rules were met already) | "GitHub merged it at once: the branch's rules were met." For a revert, also: "The change is reverted." | Merged, at once |
| `202` with the state `refused` | "GitHub would not merge it, so nothing is allowed. What it said is on the card." | GitHub refused, with GitHub's words |
| an allowance someone else gave | "Dara Okafor allowed this merge already. GitHub merges it once its checks pass." | Waiting, with their name |

**The method.** Sensei merges by squash when no method is sent (its
`merging.py`: the default is `squash`). Genba sends no method while the
repository allows a squash. Where it does not, Genba sends the first the
repository allows of `merge` and `rebase`, as the read said, so an
allowance is not refused for the method alone.

### The states

| State | What the page says | What can be done |
| --- | --- | --- |
| Not allowed yet | "Nobody has allowed the merge yet." | Allow the merge |
| Waiting for its checks | "Ana Lima allowed the merge. GitHub merges it once its checks pass." | Take it back |
| Merged | "GitHub merged it. Ana Lima allowed it." | Revert this change (see below) |
| GitHub refused | "GitHub would not merge it." with GitHub's words | Allow the merge again |
| Lapsed | One sentence for why it ended, below | Allow the merge again |
| Allowance taken back | "Ana Lima allowed the merge, and the allowance was taken back before GitHub merged it." | Allow the merge again |
| Not known | "Sensei says something about this merge that this Genba does not know." | Nothing |

One that waits for its checks is not in Needs you: nothing about it waits
for a person. It shows on the item, with "Take it back". Refused, lapsed
and taken back are in Needs you again, with the reason.

### Why an allowance ended

Sensei says why as a code (`because`), and Genba says one sentence for each
code. It never reads the words of `why` to know which.

| `because` | What the card says | After the need's sentence |
| --- | --- | --- |
| `expired` | The allowance ended after 24 hours without a merge. It is asked again. | The last allowance ended after 24 hours. |
| `head_moved` | The pull request got a new commit, so the allowance ended. Look at the new commit, then allow the merge again. | It got a new commit after it was last allowed. |
| `sensei_pushed` | Sensei pushed a new commit, so the allowance ended. Look at the new commit, then allow the merge again. | Sensei pushed a new commit after it was last allowed. |
| `closed` | The pull request was closed without merging, so the allowance ended. | (The card leaves Needs you.) |
| `base_changed` | The branch it goes into was changed, so the allowance ended. Look at where it goes now, then allow the merge again. | The branch it goes into changed after it was last allowed. |
| `repository` | An admin switched merging off for this repository, or it was disconnected, so the allowance ended. An admin switches it on in Sensei, under Runs, Connections. | Merging into its repository was switched off after it was last allowed. |
| `person` | You allowed the merge and are no longer able to, so the allowance ended. An admin or a developer allows it again. For someone else: "Ana Lima allowed the merge and is no longer able to, so the allowance ended. It is asked again." | The person who last allowed it is no longer able to. |
| `github` | GitHub would not merge it. (With GitHub's words, cut, and "Read it all".) | GitHub refused it last time. |
| none sent | The allowance ended before GitHub merged it. It is asked again. (With what Sensei says, as "Sensei says".) | The last allowance ended. |

After `repository`, Genba reads what Sensei says of the repositories again,
so the card then shows the reason and no button.

Words of others are shown where they say what Genba cannot: GitHub's when
it refused, Sensei's when it sent no code for a lapse, and Sensei's on a
merge. Where a code says why, Sensei's words are kept and not shown: the
sentence says it.

What GitHub says of the pull request comes before what was allowed. A pull
request merged by hand on GitHub reads "It was merged on GitHub." One
closed by hand reads "The pull request was closed without merging, so there
is nothing to merge." and offers nothing.

GitHub's words are other people's text. Sensei gives them on one line, cut
at 300 characters. Genba takes out control characters, keeps at most 2000
characters, and a card shows 160 of them with "Read it all".

**A person who may not allow** (a viewer on a server) sees the same card
with the state and "An admin or a developer can allow this." in place of
the button. Such a card sorts with what waits for someone else and is not
counted for them. Nothing is read from Sensei for it.

**A merge nobody can allow here yet** (the repository is not switched on)
shows the card with the reason and no button, sorts last, and is counted
for nobody.

**How it is drawn.** A merge is a path of three stops, each with a word
beside it: a person allows it, its checks pass, GitHub merges it. Under the
path are labelled lines (the pull request, its checks, its branch and where
it goes, the commit, who allowed it and when, and how long the allowance
still holds), then what will happen, then one sentence and one button.
Allowing has no dialog in front of it: the card already says what will
happen, and an allowance can be taken back. In the list of Needs you a
merge is drawn as an item that went through every station, with a last dot
that asks, or one that stopped when GitHub refused, and under its name the
line and the state in a word.

**On the item's page** the same card sits under the journey, side by side
so its button is in view. It says who allowed the merge and for which
commit, also after the change was reverted.

**On the floor** a line says how many of its merges wait for a person
("3 pull requests wait for a person to allow their merge."), with one
button to the one that waited longest. With many lines its tile says
"3 merges to allow".

## Refusals

Every code Sensei refuses with has its own sentence. Genba says its own, so
a refusal reads the same wherever it shows. Genba answers `409` with
Sensei's code, and `502` for what Sensei answers 502 or 503
(`github_did_not_answer`, `merging_unavailable`, `role_not_read`): here
`403` only ever means that the person's level in this Genba is too low.

| Code | What the person reads |
| --- | --- |
| `key_cannot_merge` | Sensei takes a merge only from a key a person made for themselves, and this key is not one. Sign in to Sensei as yourself, then try again. |
| `role_cannot_merge` | Your role on Sensei cannot allow a merge, or you are no longer on the account. An admin or a developer can. |
| `repository_does_not_allow_merging` | No admin has allowed merging into this repository. An admin allows it in Sensei, under Runs, Connections. |
| `no_pull_request` | This issue has no pull request to merge. |
| `not_open` | The pull request is not open any more. It was merged or closed on GitHub. |
| `conflicts` | The pull request has conflicts with its base branch. Resolve them on GitHub, then allow the merge again. |
| `connection_cannot_merge` | Sensei cannot merge through its connection to this repository: it is connected with a token or a runner, the GitHub App was removed, or the repository is no longer connected. Connect it with Sensei's GitHub App, under Runs, Connections. |
| `branch_has_no_rules` | The base branch has no required checks on GitHub, so nothing would hold a merge back. Add a rule with required checks to the branch on GitHub, then allow the merge again. |
| `merge_queue` | The base branch has a merge queue on GitHub, and Sensei does not merge into a queue. Add the pull request to the queue on GitHub. |
| `auto_merge_is_off` | The repository does not allow auto-merge on GitHub. Turn on "Allow auto-merge" in its settings on GitHub, then allow the merge again. |
| `head_moved` | The pull request got a new commit since you looked at it, so nothing was allowed. Look at the new commit, then allow the merge. |
| `invalid_sha` | Sensei could not read the commit Genba sent, so nothing was allowed. Look at the issue's page again, then allow the merge. |
| `github_did_not_answer` | GitHub did not answer Sensei, so nothing was allowed. Try again in a moment. |
| `merging_unavailable` | Merging is not ready on this Sensei yet, so nothing was done. Try again in a moment. |
| `role_not_read` | Sensei could not read who your key belongs to, so nothing was done. Try again in a moment. |
| `not_waiting` | This merge is not waiting any more, so there is nothing to take back. |
| `not_merged` | This change is not merged, so there is nothing to revert. |
| `already_reverted` | This change was reverted already. |
| `revert_refused` | GitHub would not open the pull request that reverts this change. Revert it on GitHub instead. |

The same code can ask for something else, by what was asked. Then it reads:

| Code | When | What the person reads |
| --- | --- | --- |
| `github_did_not_answer` | Reading the pull request | GitHub did not answer Sensei, so Genba could not read the pull request. Try again in a moment. |
| `merging_unavailable` | Reading the pull request | Merging is not ready on this Sensei yet, so Genba could not read the pull request. Try again in a moment. |
| `role_not_read` | Reading the pull request | Sensei could not read who your key belongs to, so Genba could not read the pull request. Try again in a moment. |
| `conflicts`, `branch_has_no_rules`, `auto_merge_is_off` | Reading the pull request | The same sentence, ending "then allow the merge." Nothing was allowed before. |
| `github_did_not_answer` | Taking an allowance back | GitHub did not answer Sensei, so the allowance still waits. Try again in a moment. |
| `role_cannot_merge` | Taking an allowance back | Your role on Sensei cannot take an allowance back, or you are no longer on the account. An admin or a developer can. |
| `github_did_not_answer` | Reverting | GitHub did not answer Sensei, so Genba does not know whether the pull request that reverts the change was opened. If it was, it shows here within a few minutes. |
| `role_cannot_merge` | Reverting | Your role on Sensei cannot revert a change, or you are no longer on the account. An admin or a developer can. |
| `key_cannot_merge` | Reverting | Sensei takes a revert only from a key a person made for themselves, and this key is not one. Sign in to Sensei as yourself, then try again. |
| `no_pull_request` | Allowing the pull request that reverts a change | No pull request that reverts this change is open any more. Revert the change again from its issue's page. |
| `not_open` | Allowing the pull request that reverts a change | The pull request that reverts this change is not open any more. It was merged or closed on GitHub. |

With `revert_refused` the dialog also shows what Sensei said, which holds
GitHub's words: cut, as other people's text, with "Read it all".

After `head_moved`, `not_open`, `not_waiting`, `not_merged`,
`already_reverted`, `no_pull_request` and `conflicts`, what Genba holds of
the item is old, and the item is read again.

Genba's own refusals for the same routes:

| Code | When |
| --- | --- |
| `level_too_low` (403) | On a server, a person who only sees. Checked before the body is read. |
| `sign_in_again` (401) | On a server, the person's own key is not there. The server's key is never used in its place. |
| `bad_request` (400) | `of` is neither `change` nor `revert`, or `sha` is not a whole commit: "Say sha as the commit the page showed, in full, or leave it out." |
| `no_merge` | This Sensei cannot merge. |
| `line_may_not_merge` | The line is not on the step `merge`, so the merge of its own pull requests is not offered. |
| `sensei_unclear` (502) | Sensei answered and did not say what became of it. Nothing is shown as allowed. |
| `sensei_unreachable` (503), `sensei_...` (502) | Sensei did not answer, or answered 5xx. Genba does not know whether Sensei took it, shows nothing as allowed, and reads the item again. |

## Reverting a change

On a merged item, **Revert this change** asks first, in a dialog ("Revert
#482?", with the change, when it was merged, what happens, and who asks),
then asks Sensei to open the pull request that reverts the change. Nothing
is reverted by that: the pull request shows in Needs you with its own
"Allow the merge", is read before it is allowed as any other, and is merged
the same way. A person allows it, and GitHub merges it under the branch's
rules. When those are met already it merges at once, and the person reads
"GitHub merged it at once: the branch's rules were met. The change is
reverted."

It is offered on every merged item of a Sensei that merges, whatever the
line may do: reverting a change should not wait for a step.

When GitHub will not open that pull request (`revert_refused`), the dialog
stays open and says so, with what Sensei said, and nothing is shown as
reverted.

When Sensei says the change was reverted (`reverted.state` is `done`),
whoever did it and however:

- it is **counted once**: on the item ("This change was reverted."), in
  the line's numbers toward the step ("reverted"), and on Numbers
  ("1 merged change was reverted.");
- a line on the step `merge` **goes down** to what the rest of its file
  says, which is opening pull requests unless the file also has a person
  station or a draft. Its merges are no longer offered;
- the line's page says when and why, and who can raise it again: "The
  change of #482 was reverted, so Genba lowered this line. It opens a
  pull request, and its merges are no longer offered. You can raise it
  again." On a server the last words are "An admin or a developer can raise
  it again."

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
read zero). The floor says it at the line ("The change of #398 was
reverted, so this line opens pull requests again and its merges are not
offered."), and a tile says "lowered by a revert", until a person raises
the line again or lowers it further.

**Raising it again.** A person raises the line again from its page ("Raise
it again"), with no offer to wait for, or by a new offer: the count starts
again after the revert. The same revert read again does not lower it.
Turning the line on again, or the file being sent again from a repository,
does not raise it: only a person does. A file that no longer says `merge`
ends the hold.

## Whose key

Reading what a merge would allow, allowing it, taking an allowance back and
asking for a revert go to Sensei with the key of the person at the page, so
Sensei records them and writes their name. On a server that is the
person's own key and never the server's: when it is not there, the action
is refused with "Sign in to do this." On one machine it is the person's
key, as everything else.

## No command

The `genba` command has no command that allows a merge, takes an allowance
back or opens a revert, and Sensei offers no MCP tool or command for it
either. A merge is allowed by a person at a page. `genba may <line>` shows
the step and answers an offer, as for every step.

## What Genba reads of Sensei

Everything that touches Sensei's shapes is in `src/sensei/merge.ts` and the
four methods of `src/sensei/client.ts`. The fake is `src/fake/merge.ts`.

On a run (`GET /v1/runs`, `GET /v1/runs/{id}`):

- the key `merge` being there at all: whether this Sensei merges;
- `merge.state`, `merge.of`, `merge.allowed_by.id`, `merge.allowed_by.name`,
  `merge.allowed_at`, `merge.sha`, `merge.merged_at`, `merge.why`,
  `merge.because`. `merge.method` is read and shown nowhere;
- `reverted.state`, `reverted.pull_request.url`,
  `reverted.pull_request.number`, `reverted.asked_by.id`,
  `reverted.asked_by.name`, `reverted.at`;
- `pull_request`, as before.

`merge.because` is one of `expired`, `head_moved`, `sensei_pushed`,
`closed`, `base_changed`, `repository`, `person`, `github`. Anything else,
or nothing, is read as no code. This one field is taken from the contract
page, since Sensei's code did not have it yet when Genba was lined up.

Routes:

- `GET /v1/runs/{id}/merge`, with `?of=revert` for the pull request that
  reverts a change. Genba reads `now.sha`, `now.base`, `now.draft` and
  `now.methods`. `now.of`, `now.number`, `now.url` and `now.title` are read
  and shown nowhere. A `now` without a whole commit in `sha` is taken as not
  read. When the merge cannot be allowed, Sensei answers this route with the
  refusal `POST` would give, as an error: Genba turns that into "cannot be
  allowed now" with the code's sentence;
- `POST /v1/runs/{id}/merge` with `sha` (the commit the card showed),
  `of: "revert"` for the pull request that reverts a change, and `method`
  only where the repository does not squash. It reads `merge` and
  `pull_request` of the answer, takes 200 and 202 alike, and goes by
  `merge.state`: `waiting`, `merged` or `refused`;
- `DELETE /v1/runs/{id}/merge`: reads `merge`;
- `POST /v1/runs/{id}/revert` with `{}`: reads `reverted`;
- `GET /v1/repos`: `can.merge` and `merge_why` of each repository, read once
  this Sensei is known to merge, then every tenth round, after a refusal
  about the repository, and after an allowance ended with `repository`.
  `can` holds `merge` and nothing else, and Genba reads no other key of it.

Codes: the nineteen of the table above. Of an error Genba reads the code,
the status, and for `revert_refused` the message, shown as what Sensei
said. `invalid_method` and `invalid_of` cannot come from what Genba sends,
and read as any refusal Genba has no sentence for. A 404 or 405 on one of
the four routes that is not `run_not_found` is read as a Sensei that cannot
merge.

Events: none. `merge_allowed`, `merged`, `merge_refused`, `merge_lapsed`,
`merge_taken_back`, `revert_proposed` and `reverted` say what the two keys
say, so Genba does not read them.

## Where the contract and the plan said nothing

- **The step is the fifth level**, named "Offers the merge".
- **What earns it**: pull requests merged by a person with none reverted,
  counted as above. Open ones wait. The number is the one Settings has.
- **A revert lowers by Genba's record alone**, never by rewriting the file.
- **A revert dated before the step was last set** is counted and lowers
  nothing.
- **Raising again needs no offer** while a revert holds the line.
- **A developer sets only this step**, through routes of its own.
- **Anyone who may allow may take an allowance back**, not only the person
  who gave it.
- **Reverting a change is offered whatever the line may do.**
- **Waiting is not in Needs you.** Refused, lapsed and taken back are.
- **The checks of the pull request that reverts a change** are not
  known to Genba: Sensei gives its address and number only. The card says
  "Its checks show on GitHub."
- **The branch** is read from the item's change when its stations were
  read. Where it goes is read from Sensei for the open card.
- **Sensei's 403s are 409 here**, with Sensei's code, and its 503s are 502.
- **Usage events for merged, refused and lapsed** are recorded when Genba
  sees the state move in front of it, not for what it finds already so when
  it opens. One merged or refused at the press is recorded then.
- **When an allowance ends** is worked out here: 24 hours after
  `allowed_at`. Sensei gives no time for it. It is shown only while the
  allowance waits ("ends in 21 h"), and Sensei's `lapsed` is what ends it.
- **Who allowed a change, once it is being reverted.** Sensei's `merge`
  is the latest allowance, so it turns to the pull request that reverts the
  change when that one is allowed. Genba keeps the change's own allowance
  it saw, in memory.
- **The numbers at a lowering** are kept with it, since the count toward
  the next offer starts again there.
- **Allowing has no dialog, reverting a change has one.** An allowance
  can be taken back until GitHub merges. A revert opens a pull request.
- **On the floor a lowered line says so before its merges.** A line a
  revert holds offers no merges of its own. A pull request that reverts a
  change still shows in Needs you.

Decided when Genba was lined up with Sensei as built:

- **A refusal of the read is an answer.** Sensei answers the read with an
  error when the merge cannot be allowed. Genba answers its own page 200
  with `now.can: "no"`, the code and the sentence, so a card that cannot be
  allowed is a card and not a failure.
- **Nothing is allowed from a card that was not read.** The button comes
  with the commit. Through the API a press without `sha` is still taken, as
  Sensei takes it.
- **The read is kept 15 seconds** for one item, one pull request and one
  person, and asked 250 ms after the card opens.
- **The method**, as said above: none while the repository squashes, else
  one it allows. The contract says Genba sends no method. Sending none into
  a repository that does not squash would have every allowance refused.
- **The name line for rebase** says the name is not written in the
  repository and that Sensei keeps it.
- **Sensei's words are not shown where a code says why.** They are kept.
  They are shown for a lapse without a code, as "Sensei says".
- **`closed` names nothing to do.** The pull request is closed, so the card
  leaves Needs you and the item says what happened.
- **`person`, for the person themselves,** says who can allow it again.
- **A usage event for a lapse** carries the code (`because`), or
  `not_said`, and never Sensei's or GitHub's words.
- **What Sensei said with `revert_refused`** is shown beside Genba's
  sentence, cut at 400 characters, with the rest one press away.
- **A viewer's read is refused** (403) like the other three routes: the
  page does not ask for one.

## The demo and the pictures

`--demo` has a fourth line, Dependency updates, that may merge. Its pull
requests wait to be allowed, wait for their checks, have failing checks,
were refused with long words from GitHub, or lapsed after a new commit.
Some were merged with a name in the commit, and one merged change has a
pull request open that reverts it. `--demo=many` has one line that may
merge, one a revert lowered, and one on its way to the offer. A line that
may merge gets no new issue while six of its pull requests are open, so
what waits stays what a person saw until they allow some. The made-up
GitHub merges at once when the checks pass already, and else twenty seconds
after they pass.

`node scripts/shots-merging.mjs` (after `npm run build`) takes the pictures
of every state at 1280 by 800 and 1024 by 640, against the fake Sensei, and
ends with an error when a page scrolls sideways. It takes a group when one
is named: `floor`, `now`, `ended`, `cannot`, `many`, `team`. `npm run e2e`
walks one merge: read and allowed in Needs you, merged at once, its change
asked to be reverted, and a press after the head moved.

## Pressure tests

Each row has a test in `test/merge-pressure.test.ts` whose name starts with
the row's words. The first twenty are the ones the piece was first asked to
hold against. The fourteen after them came with Sensei as built.

| What happens | How the design closes it |
| --- | --- |
| A viewer presses through the API directly | Each of the seven routes has the level "answers", checked on the server before the body is read. A person who only sees is answered 403 `level_too_low` with who can, and Sensei is not called. |
| The person's key is missing on the server | The four calls go out only with the person's own key. With none, the answer is 401 "Sign in to do this." or "sign in again", the server's key makes no call to the route, and nothing is shown as allowed. |
| Two people allow at once | Sensei keeps the first and answers the second with the same allowance. Genba takes turns for one item, shows who allowed it, tells the second person so, and the commit carries the first name. |
| Allow pressed twice | The second press is answered with the allowance there is. One allowance, one name, and the page says it was already allowed. |
| Sensei without the ability | A line set to `merge` turns on and works as one that opens pull requests. Its page says the one sentence. Nothing is offered in Needs you, no merge route is called, and the actions refuse with `no_merge`. A Sensei that loses the routes is seen at the first 404. |
| The repository not switched on | The offer of the step is not made. On a line already set, the card shows the reason and no button, sorts last and counts for nobody. Pressed anyway through the API, Sensei refuses and the sentence names where an admin allows it. |
| Each refusal code | Each of the nineteen codes reaches the person as its own sentence under its own code, and nothing is shown as allowed. |
| The head moves while waiting | Sensei turns the allowance into `lapsed` with `head_moved`. The item is in Needs you again with the sentence of that code, and allowing again is for the new commit. |
| 24 hours pass | The same, with `expired`. Nothing merges after the allowance ended. |
| Taken back twice | The second is refused with `not_waiting` in a sentence, the item is read again, and one usage event is recorded. |
| The item's pull request closed or merged by hand on GitHub meanwhile | What GitHub says comes first: the card goes from Needs you, the item says merged on GitHub or closed, and allowing is refused with `not_open`. |
| A revert asked twice | Sensei answers the second with the pull request that is open. One pull request, one card in Needs you. |
| A revert seen that Genba did not ask for | It is counted and lowers the line exactly as one asked through Genba. |
| A revert of an item on a line whose level is already lower | It is counted, and the step and its history do not move. |
| Two reverts on one line | Both are counted. The first lowers the line, the second finds it lower: one change in its history. |
| A level raised after a revert and the same revert read again | The revert is known by its item's id, so it is not counted or acted on again: the line stays where the person put it. |
| Genba closed while it happened and opened later | The first reading after opening finds the change reverted, counts it once and lowers the line, on a Genba that kept its folder. Opening again changes nothing more. |
| A line with hundreds of items | Needs you is read in pages from an index of open pull requests, sorted as before, and the count for the bar is the same number. No pull request is read from Sensei for the list. |
| Sensei answering 5xx or not at all | The call is sent once. The person reads that Genba does not know whether Sensei took it, nothing is shown as allowed, and the item is read again. |
| Odd characters in GitHub's words | Control characters and line ends are taken out, the text is cut to 2000 characters, the card shows 160 with the rest one press away, and nothing of it reaches a usage event. |
| Each reason an allowance ended | Each of the eight codes has its own sentence with what a person can do, the need's sentence says it in a few words, and the usage event carries the code. A code Sensei adds has no row in the test, which then fails. |
| A Sensei that sends no reason | A lapsed or refused merge gets one plain sentence, with what Sensei said beside it. Genba guesses nothing from the words. |
| Sensei changes its words | The sentence is the same, since it comes from the code. The words are kept and not shown. |
| The card is opened | Sensei is asked once what allowing would allow. The card says the commit, where it goes, that it is a draft, and that it can be allowed. A second look within 15 seconds asks nothing, a viewer's card asks nothing, and a list asks nothing. The pull request that reverts a change is read the same way. |
| The pull request cannot be allowed right now | The card says so with the sentence of Sensei's code and has no button, without a press. What only the press can tell (`auto_merge_is_off`) is said at the press. |
| Sensei or GitHub does not answer the read | The card says it was not read, shows what Genba last knew, allows nothing from there, and reads again when asked. |
| The head moves between the look and the press | Genba sends the commit it showed. Sensei allows nothing and answers `head_moved`, the person reads why, the reading is dropped, and the card reads again with the new commit. |
| GitHub merges at once | The answer says `merged`, and the page shows it merged and never as waiting. A revert allowed so is reverted with the same press. |
| GitHub refuses when asked | A `202` whose state is `refused` is shown as refused with GitHub's words, in Needs you again, and never as allowed. |
| A repository that merges by rebase | Genba asks for a way the repository allows, and the card says no merge commit carries the name and that Sensei keeps who allowed it. |
| Taking back or reverting while GitHub does not answer | The person reads what is known in a sentence for each: the allowance still waits, and no revert is shown until Sensei says there is one. |
| GitHub will not open the revert | The person reads that it did not, with what Sensei said beside it, cut. Nothing is shown as reverted, and the line is not lowered. |
| Merging turned off for the deployment | Sensei has neither key and none of the four routes. Genba works as against a Sensei without merging: one sentence on the line, nothing offered, no route called. |
| A repository's can holds only merge | Genba reads that one key and `merge_why`. Nothing it shows needs another. |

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
request that reverts it. A Genba opened after that shows the change as
merged, and the card of its merge is left out: it does not say who allowed
it, and does not say nobody did.

Whether the base branch has required checks is known when the card is read
or a merge is asked for. A line can be on the step with every card saying
`branch_has_no_rules` until the rule is added on GitHub.

Whether the repository allows auto-merge is known only at the press. A
card can read as allowable and the press be refused with
`auto_merge_is_off`.

The read is up to 15 seconds old when the button is pressed. A commit
pushed in that time is caught by Sensei, since Genba sends the commit it
showed: nothing is allowed, and the card reads again.

Through the API a press without `sha` is taken, as Sensei takes it, and is
for whatever the head is then. The page always sends the commit.

Everything here is held against the fake only: the words of `because`, the
shape of the read, a merge at once, a `202` that says refused, the methods,
`revert_refused`, and the switch for a whole deployment.
