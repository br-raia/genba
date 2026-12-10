# The API between the pages and the engine

Genba's pages talk to Genba's engine over HTTP, under `/api`. This page lists every route and shows an example of every answer.

The API is for Genba's own pages. It is not a public API: it can change in any version, and nothing else should call it.

The types of every request and answer are in `src/shared/api.ts`. The routes are one table in `src/server/routes.ts`. A test fails when a route is missing from this page.

**The words here.** The names in the API are older than the words on the pages, and they keep their names so that nothing that reads them breaks. An `item` is an issue a line works on, a `station` is a step of a line, `floor` is Home, `out` is finished, and `sent_back` is stopped. This page uses the API's names where it speaks of fields and routes. The sentences inside the answers are the ones the pages say now.

The examples are real answers. They were taken from Genba in front of its fake Sensei, with one line and four made-up issues. Long lists are cut to their first three entries and long text is cut with `...`. The examples of a line that stopped itself, of what a line may do and of what became of a pull request were taken from the demo, so their lines have the demo's names.

## What holds for every request

**Where.** Genba listens on `127.0.0.1` only. The default port is 4747, and the next free one is taken when it is in use.

**Who may ask.** Genba holds a Sensei key and can spend money with it, so every request is checked first.

- The `Host` header must be `localhost` or `127.0.0.1`. Anything else is refused with 403 `wrong_host`.
- A request the browser says comes from another site (`Sec-Fetch-Site`, `Origin`) is refused with 403 `other_site`. Genba sends no CORS headers, so another site's page cannot read an answer either.
- A write (`POST`, `PUT`, `PATCH`, `DELETE`) must also send `content-type: application/json` and the header `x-genba-token`. The token is new at every start and comes from `GET /api/session`. Without JSON the answer is 415 `not_json`, and without the token 403 `no_token`.
- A body is a JSON object of at most 1 MB. A larger one is refused with 413 `too_large`.

**Answers.** Every answer is JSON, except the stream. A request that worked answers 200. Answers are never cached (`cache-control: no-store`). In a demo every answer carries the header `x-genba-demo: 1`.

**Sentences.** Every state comes with one plain `sentence` that a page can show as it is. A page should not write its own.

**Other people's text.** `title`, `body`, `summary`, `evidence`, `not_sure`, `why` and the text of a change come from issues, pull requests and stations. Show them as text, never as HTML.

**What is not known.** What Sensei cannot tell is `null` or `"not_known"`, with a sentence that says why. Genba never guesses.

**The key.** No answer ever holds the Sensei key.

### On a server

Started with `genba serve`, Genba is for a team. [server.md](server.md) says how to run one. What is above holds, with these differences.

**Where.** It listens on the host and port it is given and answers only at its own address, `GENBA_URL`: any other `Host` is refused with 403 `wrong_host`. It speaks plain HTTP, and a reverse proxy in front of it ends TLS. Told that it sits behind one (`GENBA_BEHIND_PROXY=1`), it believes `X-Forwarded-Proto` and `X-Forwarded-For`, sends a page that came in the clear to `https`, and refuses anything else that did with 400 `not_https`. Not told so, it ignores both headers.

**Who may ask.** Everyone signs in with Sensei. Nobody has a password in Genba.

- `GET /auth/sign-in` sends the browser to Sensei, and `GET /auth/callback` is where Sensei sends it back. Both answer with a redirect, never with JSON. A sign-in that was refused comes back to the page the person was going to, with `sign_in=<code>` added to its address (`/?sign_in=<code>` when they were going nowhere, or the answer was not for this browser's sign-in), and `GET /api/session?sign_in=<code>` gives the sentence for the code in `server.problem`. For `other_project` and `no_project` the address also carries `note`, which Genba sealed for ten minutes and which holds the name of the project the key was for: `GET /api/session?sign_in=<code>&note=<note>` then names both projects. Words in an address are never shown. Someone who is signed in already is sent straight on, and Sensei is asked nothing. Each address may start 20 sign-ins a minute, and all of them together 300.
- A person who is signed in holds one cookie, `__Host-genba`: `HttpOnly`, `Secure`, `SameSite=Lax`, signed, and good for 30 days. It holds an id and nothing else. A person has five sessions at most.
- Without the cookie every route but `GET /api/session` answers 401 `signed_out`. The pages then show the sign-in.
- The token for writes is the session's own. It comes from `GET /api/session` as before and holds until the person signs out.
- `GET /healthz` answers `{"ok":true}` to anyone, for the container's health check. It says nothing about the account.

**Three levels.** Each route asks for one. A person's level follows their role on Sensei: an admin changes lines and limits (`change`), a developer answers and sends items (`answer`), and anyone else can only look (`see`). An admin can set a developer to `see` in Genba. Nobody is raised above what Sensei gives.

| Level | Routes |
| --- | --- |
| none | `GET /api/session` |
| `see` | every other `GET` but the three below, `POST /api/session/sign-out`, `POST /api/telemetry/seen`, and the stream |
| `answer` | `POST /api/lines/:line/send`, the three routes under `/api/lines/:line/merge-level`, and under `/api/items/:id`: `POST answer`, `GET ask`, `POST ask`, `POST say`, `POST cancel`, `POST outcome`, `POST merge`, `DELETE merge`, `POST revert` |
| `change` | every other write, `GET /api/lines/:line/plan`, `GET /api/lines/:line/level/plan` |

A request below its route's level is refused with 403 `level_too_low` and a sentence that says who can:

```json
{"error": {"code": "level_too_low", "sentence": "Only an admin of the project on Sensei can do this. Ana Lima is one."}}
```

Genba reads a person's role again every five minutes while they use it, before a `change` when what it knows is older than half a minute, and at once when Sensei refuses them. `POST /api/session/key` and `POST /api/session/look` are for one machine and answer 404 `not_on_a_server`.

**Whose key.** Reading the floor and sending lines to Sensei use the server's key, `SENSEI_API_KEY`. What a person does to an item (answer, say, ask someone, cancel, outcome, send, allow a merge, take an allowance back, ask for a revert) goes to Sensei with that person's own key, which Sensei gave Genba when they signed in. A merge is never allowed with the server's key: without the person's own key the answer is 401 and nothing is sent. When Sensei no longer takes it and a new one cannot be had, the answer is 401 `sign_in_again` and the person signs in again. Nothing of theirs is lost.

**What an answer holds.** Never a key, a token or the secret. Items say what the person who asks may do: for someone who can only see, every `can` is `false`. `GET /api/needs-you` counts what waits for the person who asks in `for_you` and the rest in `for_others`.

**Lines kept in a repository.** With `GENBA_LINES_REPO` the pages do not change a line's text. `POST /api/lines`, `PUT /api/lines/:line/file`, `DELETE /api/lines/:line`, `PATCH /api/lines/:line/limits` and `POST /api/lines/:line/level` answer 409 `kept_in_git` (so does `POST /api/lines/:line/merge-level`, unless the file there says `may: merge` already and the line is raised again after a revert), and `GET /api/lines/:line/file` carries `kept_in`, the sentence that says where to change it.

**Who a line asks.** A line's file can name who is asked, with `asks:` on the line or on a station. On a server `GET /api/lines/:line/file` carries `asks` (who was found) and a name that cannot be found is one of its `problems`, at its line of the file. On one machine `asks:` does nothing, and the same answer says so under `notes`. Where Sensei asks a person by itself (the ability `asks_policy`), the person's id is sent with the line when it is turned on, and Sensei asks them when an item starts to wait. A plan (`GET /api/lines/:line/plan`) says under `notes` when this Sensei cannot, and a line whose file names someone else than Sensei was told reads `file_changed` with "Sensei does not have who this line asks as it is now. Turn it on again to send it." [ask.md](ask.md) has every case.

### Lists

A list comes a page at a time.

| In the query | What it is |
| --- | --- |
| `limit` | How many to give. 50 when left out, 200 at most. |
| `cursor` | What the page before gave as `next`. Left out for the first page. |

Every list answers with `items`, `next` (`null` on the last page) and `total` (how many match in all).

### When Genba says no

An answer that is not 200 has this shape. `sentence` is written for a person.

```
GET /api/lines/issues-to-pull-requests
```

```json
{"error": {"code": "not_found", "sentence": "Genba does not have a line of that name."}}
```

The status is 404.

A line's file with problems also says where they are. `line` is the line of the file, when it is known.

```
PUT /api/lines/issues-to-pull-requests/file
{
  "text": "# Fix it: sort the issue, make the change, and ask a person before anything is pushed.\nname: Issues to pull requests\nrepo: acme\nstarts_when:\n  issue_l ..."
}
```

```json
{
  "error": {
    "code": "line_has_problems",
    "sentence": "The line has problems, so it was not saved.",
    "problems": [{"line": 3, "sentence": "`repo` must be a GitHub repository written as owner/name, such as acme/app."}]
  }
}
```

A refusal whose reason is in someone else's words carries them in `said`, cut to 400 characters. They are other people's text: show them apart from the sentence, as text. Today only `revert_refused` has it, with what Sensei said of GitHub's answer.

```json
{
  "error": {
    "code": "revert_refused",
    "sentence": "GitHub would not open the pull request that reverts this change. Revert it on GitHub instead.",
    "said": "GitHub would not open the pull request that reverts it: The merge commit could not be reverted cleanly."
  }
}
```

The status is 422.

| Status | Means | Codes |
| --- | --- | --- |
| 400 | The request is not right. | `bad_request`, `bad_level`, `bad_asks`, `bad_sentence`, `not_https`, `bad_limit`, `bad_cursor`, `bad_days`, `bad_decision`, `bad_issue`, `bad_items`, `bad_key`, `bad_url`, `bad_name`, `bad_repo`, `bad_shape`, `bad_text`, `bad_outcome`, `bad_line_name`, `missing_text`, `text_too_long`, `not_json`, `key_refused` |
| 401 | On a server: nobody is signed in, or the sign-in to Sensei is over. | `signed_out`, `sign_in_again` |
| 403 | The request is not from Genba's own page. On a server also: the person's level is too low. | `wrong_host`, `other_site`, `no_token`, `level_too_low`, `role_cannot_start` |
| 404 | Genba has nothing of that name. | `not_found`, `not_on_a_server`, `not_a_server` |
| 405 | The address does not take that kind of request. | `not_allowed` |
| 409 | Not now: something else must happen first. | `not_signed_in`, `demo`, `plan_changed`, `cannot_turn_on`, `line_is_on`, `line_is_off`, `line_elsewhere`, `line_is_paused`, `line_is_full`, `line_changed`, `limit_reached`, `may_not_start`, `no_file`, `no_sources`, `not_on_sensei`, `nothing_to_try_on`, `try_not_started`, `already_known`, `no_merge`, `line_may_not_merge`, the codes of a merge Sensei refused (see `POST /api/items/:id/merge`), `off_by_environment`, `kept_in_git`, `not_in_git`, `admin_stays`, `already_sees`, `draft_working`, `cannot_ask` |
| 413 | The body is too large. | `too_large` |
| 415 | A write that is not JSON. | `not_json` |
| 422 | The line's file has problems. | `line_has_problems` |
| 500 | Genba had a problem of its own. | `genba_problem` |
| 502 | Sensei refused. The code is `sensei_` and Sensei's own code. On a server also: the repository of the lines could not be read. | `sensei_label_taken`, `sensei_credits_used_up`, ..., `sensei_unclear`, `github_did_not_answer`, `merging_unavailable`, `role_not_read`, `lines_not_read` |
| 503 | Sensei could not be reached, or too many pages are open. | `sensei_unreachable`, `too_many_pages` |

## Every route

| Route | What it does |
| --- | --- |
| `GET /api/session` | Who is signed in, where Genba runs, and the token for writes. |
| `POST /api/session/sign-out` | On a server: signs the person out, here and on Sensei. |
| `POST /api/session/key` | Saves a Sensei key where the `sensei` command keeps it. |
| `POST /api/session/look` | Looks for the sign-in again, after `sensei login`. |
| `GET /api/abilities` | What this Sensei can do, and what Genba does without. |
| `GET /api/floor` | Every line with its state, its stations and its numbers. |
| `GET /api/home` | Home: what needs you, what is being worked on, what was done lately, and the path. |
| `GET /api/path` | Where a line is on the way from being made to its first pull request, and the one next step. |
| `GET /api/shapes` | The three starting shapes for a new line. |
| `GET /api/shapes/:shape/estimate` | What a try would cost at most on a line of that shape, before the line is made. |
| `POST /api/lines` | Makes a line's file from a starting shape. |
| `GET /api/drafts` | Whether a line can be drafted from a sentence, where Sensei stops a draft, and the draft asked for last. |
| `POST /api/drafts` | Asks Sensei to draft a line from one sentence. |
| `GET /api/drafts/:id` | One draft: still being made, drafted, or why there is none. |
| `DELETE /api/drafts/:id` | Drops a draft. |
| `GET /api/lines/:line` | One line: the floor's view of it, what its file says, and its history. |
| `DELETE /api/lines/:line` | Removes the file of a line that is off. |
| `GET /api/lines/:line/file` | The text of the line's file. |
| `PUT /api/lines/:line/file` | Saves the text of the line's file. |
| `GET /api/lines/:line/stations/:station` | One station: what is on it, what passed, its controls and charts. |
| `GET /api/lines/:line/items` | The items of one line. |
| `GET /api/lines/:line/plan` | What turning the line on would make or change on Sensei. |
| `POST /api/lines/:line/on` | Sends the line to Sensei as the plan said, and turns it on. |
| `POST /api/lines/:line/off` | Takes away what starts the line. |
| `POST /api/lines/:line/pause` | Pauses the line on Sensei. |
| `POST /api/lines/:line/resume` | Lets a paused line run again. |
| `POST /api/lines/:line/send` | Puts one item on the line by hand. |
| `POST /api/lines/:line/try` | Says what a try would cost, or tries the line on up to five items. |
| `PATCH /api/lines/:line/limits` | Changes the line's limits. |
| `GET /api/lines/:line/level/plan` | What changing what the line may do would change on Sensei. |
| `POST /api/lines/:line/level` | Changes what the line may do: accepts its offer, lowers it, or steps up from only proposing. |
| `POST /api/lines/:line/offer/decline` | Says no to the line's offer. |
| `GET /api/lines/:line/merge-level/plan` | What setting the line to offer the merge would change on Sensei: nothing. |
| `POST /api/lines/:line/merge-level` | Sets the line to offer the merge: accepts that offer, or raises the line again after a revert. |
| `POST /api/lines/:line/merge-level/decline` | Says no to the offer of the top step. |
| `GET /api/tries` | The tries Genba keeps, newest first. |
| `GET /api/tries/:id` | How a try is going, and what it found. |
| `GET /api/work` | Everything that ran across the lines, newest first, with the tries marked. |
| `POST /api/stop-all` | Pauses every line. |
| `GET /api/items` | The items of every line. |
| `GET /api/items/:id` | One item: its stations, its question, its change, its pull request. |
| `GET /api/items/:id/change` | The text of the item's change. |
| `POST /api/items/:id/answer` | Answers an item that waits for a person. |
| `GET /api/items/:id/ask` | Who can be asked about an item that waits, and who it waits for now. |
| `POST /api/items/:id/ask` | Hands the item's question to someone else. |
| `POST /api/items/:id/say` | Tells a working item something. |
| `POST /api/items/:id/cancel` | Cancels an item. |
| `POST /api/items/:id/outcome` | Says how a pull request turned out, when Sensei does not know. |
| `GET /api/items/:id/merge` | What allowing the merge would allow at this moment, read from Sensei for the card that is open. |
| `POST /api/items/:id/merge` | Allows the merge of the item's pull request, or of the one that reverts it. |
| `DELETE /api/items/:id/merge` | Takes an allowance back before GitHub merged. |
| `POST /api/items/:id/revert` | Asks Sensei to open the pull request that reverts a merged change. |
| `GET /api/needs-you` | Everything that waits for a person. |
| `GET /api/numbers` | Output, spend, where items go and where the time goes. |
| `GET /api/sources` | Where work comes from: the connected repositories. |
| `GET /api/sources/:id/shape` | The labels and people of a source. |
| `GET /api/sources/:id/items` | The open issues of a source. |
| `GET /api/sources/:id/items/:number` | One issue with its body and comments. |
| `GET /api/team` | On a server: who is signed in, what each may do, who the lines ask, and the server's own state. |
| `POST /api/team/people/:id/level` | On a server: an admin sets a developer to see only, or back. |
| `POST /api/settings/lines/read` | On a server with its lines in a repository: reads the repository now. |
| `GET /api/settings` | Where Genba runs, the sign-in, the limits, the files, the usage events. |
| `PATCH /api/settings/rules` | Changes after how many items in a row a line is offered its next step. |
| `GET /api/telemetry` | Every usage event recorded, and whether each was sent. |
| `PUT /api/telemetry` | Turns usage events on or off. |
| `POST /api/telemetry/seen` | Notes that a page was viewed or an error was shown. |
| `GET /api/events` | The one stream: says what changed, so a page reads it again. |

`:line` is the line's id, which is the name of its file without `.yaml`. `:id` of an item is the id of its run on Sensei.

## Session

### GET /api/session

Read it first. `token` goes back as `x-genba-token` on every write. `sign_in.state` is `ok`, `no_key`, `refused`, `unreachable` or `demo`. `person`, `project` and `credits_usd` are `null` when this Sensei cannot say who you are.

```
GET /api/session
```

```json
{
  "version": "0.1.0",
  "demo": false,
  "where": {
    "kind": "this_machine",
    "address": "http://127.0.0.1:4747",
    "sentence": "Genba runs on this machine. Only this machine can open it."
  },
  "dir": "/Users/ana/work/app/genba-test-dE3KwP",
  "sign_in": {
    "state": "ok",
    "sentence": "Signed in to Sensei as Ana Lima.",
    "key_from": "sensei_command",
    "sensei_url": "https://runs.sense-lab.ai"
  },
  "person": {"name": "Ana Lima"},
  "project": {"name": "Acme", "team": false},
  "credits_usd": 210.44,
  "token": "kJ8...a-new-one-at-every-start...Qw",
  "telemetry": {
    "on": true,
    "sentence": "Usage events are on. They say what was done in Genba, never what was in an issue, a change or the code."
  },
  "needs_you": 0
}
```

Before a key is saved:

```
GET /api/session
```

```json
{
  "version": "0.1.0",
  "demo": false,
  "where": {
    "kind": "this_machine",
    "address": "http://127.0.0.1:4747",
    "sentence": "Genba runs on this machine. Only this machine can open it."
  },
  "dir": "/Users/ana/work/app/genba-test-dE3KwP",
  "sign_in": {
    "state": "no_key",
    "sentence": "Genba has no Sensei key yet. Save a key in Settings.",
    "key_from": null,
    "sensei_url": "https://runs.sense-lab.ai"
  },
  "person": null,
  "project": null,
  "credits_usd": null,
  "token": "kJ8...a-new-one-at-every-start...Qw",
  "telemetry": {
    "on": true,
    "sentence": "Usage events are on. They say what was done in Genba, never what was in an issue, a change or the code."
  },
  "needs_you": 0
}
```

On a server the same route is the only one that answers someone who is not signed in. It then says where it is and nothing about the account: the sign-in page needs no more. `server.problem` is the sentence for the `sign_in` code of the address, or why this browser's sign-in ended when Sensei ended it (for a day), or `null`. `server.sign_in_off` is `null`, or the one sentence that says sign-in is not turned on on this Sensei: the page then shows it in place of the button. It is never an error, and Genba asks Sensei about it at most once in twenty seconds.

```json
{
  "version": "",
  "demo": false,
  "where": {"kind": "server", "address": "https://genba.example.com", "sentence": ""},
  "dir": "",
  "sign_in": {"state": "ok", "sentence": "", "key_from": null, "sensei_url": ""},
  "person": null,
  "project": null,
  "credits_usd": null,
  "token": "",
  "telemetry": {"on": false, "sentence": ""},
  "needs_you": 0,
  "server": {"viewer": null, "problem": null, "sign_in_off": null, "lines_kept_in": null, "cannot": {"answer": "", "change": ""}}
}
```

Signed in, `server.viewer` is the person who asks, with their role on Sensei and their level here. `server.cannot` holds, for each level they lack, the sentence a page shows where an action would be. `needs_you` counts what waits for this person. `server.problem` is the sentence of a refused sign-in, when the address named one.

```json
{
  "version": "0.1.0",
  "demo": false,
  "where": {
    "kind": "server",
    "address": "https://genba.example.com",
    "sentence": "Genba runs on a server. Everyone signs in with Sensei."
  },
  "dir": "",
  "sign_in": {
    "state": "ok",
    "sentence": "Works for Acme on Sensei.",
    "key_from": "environment",
    "sensei_url": "https://runs.sense-lab.ai"
  },
  "person": {"name": "Dara Okafor"},
  "project": {"name": "Acme", "team": false},
  "credits_usd": 211.76,
  "token": "qKh...the-session-s-own...UEE",
  "telemetry": {
    "on": true,
    "sentence": "Usage events are on. They say what was done in Genba, never what was in an issue, a change or the code."
  },
  "needs_you": 1,
  "server": {
    "viewer": {
      "id": "7c1d0c1e-5a4f-4b0e-9d53-0c2e6f3a9b02",
      "name": "Dara Okafor",
      "role": "developer",
      "level": "answer",
      "lowered": false
    },
    "problem": null,
    "sign_in_off": null,
    "lines_kept_in": null,
    "cannot": {"answer": "", "change": "Only an admin of the project on Sensei can do this. Ana Lima is one."}
  }
}
```

### POST /api/session/sign-out

On a server only. Signs the person out: the session is forgotten and its cookie is taken away. When it was the person's last session here, their sign-in is revoked on Sensei too, which switches their key off, and Genba forgets the key. When Sensei cannot be reached Genba still forgets, and the sentence says so: "You are signed out here. Sensei could not be reached, so switch the key off on its Keys page too." On one machine the answer is 404 `not_a_server`.

```
POST /api/session/sign-out
{}
```

```json
{"ok": true, "sentence": "You are signed out, here and on Sensei."}
```

### POST /api/session/key

Saves a key in the file the `sensei` command uses (`~/.config/sensei/config.json`, readable by you only), after Sensei has taken it. The key is not kept anywhere else and is not sent back. Send `key`, and `url` only for a Sensei that is not the usual one.

Refused with 400 `bad_key` or `bad_url`, 400 `key_refused` when Sensei does not take the key, 503 `sensei_unreachable`, and 409 `demo` in a demo.

```
POST /api/session/key
{"key": "amfs_...", "url": "https://runs.sense-lab.ai"}
```

```json
{
  "ok": true,
  "sentence": "Signed in to Sensei as Ana Lima.",
  "sign_in": {
    "state": "ok",
    "sentence": "Signed in to Sensei as Ana Lima.",
    "key_from": "sensei_command",
    "sensei_url": "https://runs.sense-lab.ai"
  }
}
```

A demo takes no key. The demo of the first run (`--demo=first`) is the one exception: it opens before the sign-in, takes any key of the right shape, keeps it nowhere, and goes on with its made-up Sensei.

### POST /api/session/look

Looks for the sign-in again, the way Genba does when it starts. A person who ran `sensei login` in a terminal presses one button and the page goes on. It is never refused: `sign_in` says how it went, with the same states as `GET /api/session`.

```
POST /api/session/look
{}
```

```json
{
  "ok": true,
  "sentence": "Genba has no Sensei key yet. Save a key in Settings.",
  "sign_in": {
    "state": "no_key",
    "sentence": "Genba has no Sensei key yet. Save a key in Settings.",
    "key_from": null,
    "sensei_url": "https://runs.sense-lab.ai"
  }
}
```

### GET /api/abilities

What this Sensei has of the parts Genba uses. `have` is `true`, `false`, or `null` while Genba does not know yet. A part that is missing has one sentence that says what Genba does without it. Add `?again=1` to ask Sensei again.

```
GET /api/abilities
```

```json
{
  "checked_at": "2026-12-04T10:00:00.000Z",
  "abilities": [
    {"id": "step_policy", "have": true, "sentence": ""},
    {"id": "sources", "have": true, "sentence": ""},
    {"id": "rules", "have": true, "sentence": ""},
    {"id": "whoami", "have": true, "sentence": ""},
    {
      "id": "pull_request_fate",
      "have": null,
      "sentence": "Genba will know whether this Sensei says what became of a pull request once a line has worked on an issue."
    },
    {"id": "usage_events", "have": true, "sentence": ""},
    {"id": "ask_someone", "have": true, "sentence": ""},
    {"id": "asks_policy", "have": true, "sentence": ""}
  ]
}
```

On a Sensei that lacks some parts:

```
GET /api/abilities?again=1
```

```json
{
  "checked_at": "2026-12-04T10:08:30.000Z",
  "abilities": [
    {"id": "step_policy", "have": true, "sentence": ""},
    {"id": "sources", "have": true, "sentence": ""},
    {"id": "rules", "have": true, "sentence": ""},
    {"id": "whoami", "have": false, "sentence": "This Sensei cannot say who you are or how much credit is left yet."},
    {
      "id": "pull_request_fate",
      "have": false,
      "sentence": "This Sensei cannot say what became of a pull request yet, so say how it turned out on the issue's page."
    },
    {
      "id": "usage_events",
      "have": false,
      "sentence": "This Sensei does not take usage events yet, so Genba keeps them here and tries again later."
    },
    {
      "id": "ask_someone",
      "have": false,
      "sentence": "This Sensei cannot hand a question that waits to someone else yet."
    },
    {
      "id": "asks_policy",
      "have": false,
      "sentence": "This Sensei cannot ask the person a line names by itself yet, so Genba asks them, which it does only while it runs."
    }
  ]
}
```

## The floor

### GET /api/floor

Every line, lines that need someone first. A station that asks has `waits_for`: null when something on it waits for you, else who it waits for, as `Dara Okafor` or `Dara Okafor and 2 others`. `needs.for_you` is false when the first thing that waits on the line waits for someone else. `needs_you` counts what waits for you. Takes `limit` and `cursor`, `state` (`flowing`, `needs_person`, `stopped`, `quiet`, `off`, `not_pushed`) and `q` (found in the line's name, id or repository).

`counts` counts every line, whatever was searched for. `week` is how many items came out on each of the last seven days, oldest first. `read_at` is when Genba last heard from Sensei, and `stale` is a sentence when it could not.

```
GET /api/floor
```

```json
{
  "items": [
    {
      "id": "issues-to-pull-requests",
      "name": "Issues to pull requests",
      "repo": "acme/app",
      "file": "lines/issues-to-pull-requests.yaml",
      "state": "needs_person",
      "sentence": "#483 waits for you at Review, and 1 more waits.",
      "source": {"kind": "github", "text": "GitHub Issues", "label": "genba", "waiting": 0},
      "stations": [
        {"id": "triage", "name": "Triage", "kind": "agent", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
        {"id": "build", "name": "Build", "kind": "repo", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
        {
          "id": "review",
          "name": "Review",
          "kind": "person",
          "lamp": "asks",
          "on": 2,
          "items": [
            {
              "id": "00000000-0000-4000-8000-000000000008",
              "line": "issues-to-pull-requests",
              "ref": "#483",
              "title": "Timezone on due dates",
              "state": "needs_person",
              "station": "review",
              "since": "2026-12-04T10:05:53.300Z",
              "cost_usd": 0.64,
              "try": false,
              "started_at": "2026-12-04T10:04:00.000Z",
              "finished_at": null
            },
            {
              "id": "00000000-0000-4000-8000-000000000006",
              "line": "issues-to-pull-requests",
              "ref": "#481",
              "title": "Discount rounds wrong on invoice totals",
              "state": "needs_person",
              "station": "review",
              "since": "2026-12-04T10:05:53.300Z",
              "cost_usd": 0.64,
              "try": false,
              "started_at": "2026-12-04T10:04:00.000Z",
              "finished_at": null
            }
          ],
          "waits_for": null
        }
      ],
      "on_the_line": 2,
      "out_today": 0,
      "week": [0, 0, 0, 0, 0, 0, 0],
      "limits": {
        "at_once": {
          "value": 3,
          "kept_by": "sensei",
          "sentence": "Sensei works on at most 3 issues of this line at once. The rest wait in order."
        },
        "a_day": {
          "value": 25,
          "kept_by": "sensei",
          "sentence": "Sensei starts nothing more on this line once $25 is spent in a day.",
          "spent_usd": 0.68,
          "reached": false
        },
        "a_month": {
          "value": null,
          "kept_by": "nobody",
          "sentence": "This line has no limit for a month.",
          "spent_usd": 0.68,
          "reached": false
        },
        "an_item": {"value": 4, "kept_by": "sensei", "sentence": "Sensei stops work on an issue at $4."}
      },
      "sync": {
        "state": "in_sync",
        "sentence": "Sensei has this line as the file says it.",
        "pushed_at": "2026-12-04T10:04:00.000Z"
      },
      "may": "open_pull_requests",
      "paused": null,
      "needs": {
        "item": {
          "id": "00000000-0000-4000-8000-000000000008",
          "line": "issues-to-pull-requests",
          "ref": "#483",
          "title": "Timezone on due dates",
          "state": "needs_person",
          "station": "review",
          "since": "2026-12-04T10:05:53.300Z",
          "cost_usd": 0.64,
          "try": false,
          "started_at": "2026-12-04T10:04:00.000Z",
          "finished_at": null
        },
        "station": "review",
        "since": "2026-12-04T10:05:53.300Z",
        "sentence": "#483 waits for you at Review.",
        "for_you": true
      },
      "problems": []
    }
  ],
  "next": null,
  "total": 1,
  "demo": false,
  "counts": {"all": 1, "flowing": 0, "needs_person": 1, "stopped": 0, "quiet": 0, "off": 0, "not_pushed": 0},
  "needs_you": 2,
  "read_at": "2026-12-04T10:08:05.000Z",
  "stale": null
}
```

With a search:

```
GET /api/floor?state=needs_person&q=issues&limit=1
```

The answer has the same shape.

A line that stopped itself has `paused.by` of `itself` and `stopped`: when, at which station, why in one sentence, how many failed in a row, the reason's code when it has one, whether the failures happened while Genba was closed (`late`), and the items. `stopping` is true while Genba is stopping the line and Sensei has not taken the pause yet. These are the fields of such a line that differ:

```json
{
  "id": "fix-failing-checks",
  "state": "stopped",
  "sentence": "This line stopped itself: Fix failed the same way three times. Look at the last issue, then resume the line.",
  "paused": {
    "by": "itself",
    "since": "2026-12-04T18:18:34.594Z",
    "sentence": "This line stopped itself: Fix failed the same way three times. Look at the last issue, then resume the line."
  },
  "stopped": {
    "at": "2026-12-04T18:18:34.594Z",
    "station": "fix",
    "sentence": "Fix failed the same way three times.",
    "count": 3,
    "code": null,
    "late": false,
    "items": [
      {
        "id": "00000000-0000-4000-8000-0000000000ed",
        "ref": "#440"
      },
      {
        "id": "00000000-0000-4000-8000-0000000000df",
        "ref": "#431"
      },
      {
        "id": "00000000-0000-4000-8000-0000000000d0",
        "ref": "#424"
      }
    ]
  },
  "stopping": false
}
```

`merges` is set on a line that has merges a person can allow: how many (`to_allow`), the id of the one that waited longest as Needs you lists it (`first`), since when, and a sentence. `for_other` is who can allow them when this person cannot. It is `null` when none wait. `lowered` is one sentence while a revert holds the line below the top step, and `null` otherwise.

```json
{
  "id": "dependency-updates",
  "state": "flowing",
  "merges": {
    "to_allow": 3,
    "first": "merge:00000000-0000-4000-8000-00000000001a",
    "since": "2026-12-04T10:18:35.600Z",
    "sentence": "3 pull requests wait for a person to allow their merge."
  },
  "lowered": null
}
```

```json
{
  "id": "translations",
  "state": "flowing",
  "merges": null,
  "lowered": "The change of #228 was reverted, so this line opens pull requests again and its merges are not offered."
}
```

`offer` is the open offer to let the line do more, with the line's numbers at the time it was made. `merged`, `closed` and `open` are `null` when this Sensei does not say what became of a pull request.

```json
{
  "id": "bugs-reproduced-first",
  "state": "flowing",
  "offer": {
    "id": "bugs-reproduced-first-o1",
    "line": "bugs-reproduced-first",
    "from": "asks",
    "to": "draft",
    "at": "2026-12-04T16:06:34.594Z",
    "sentence": "The last 21 issues finished without a correction. Let this line open a draft pull request without asking first?",
    "rule": "Offered after 20 issues in a row finished without a correction.",
    "numbers": {
      "in_a_row": 21,
      "looked_at": 21,
      "out": 21,
      "corrected": 0,
      "merged": 15,
      "closed": 0,
      "open": 6
    }
  }
}
```

### GET /api/path

The path of a line from being made to its first pull request: made, tried, turned on, given an issue, decided by a person, pull request open. Genba reads it from what it already keeps (the line, its tries, its issues), so every tab and every person sees the same place. It asks Sensei nothing.

`path` is the whole path of the line in setup that moved last, or of the line named with `line`. It is `null` when no line is in setup. With no line at all it is the path at its first step. `others` lists up to three more lines in setup, one row each, and `more` counts the rest. A line leaves the path a day after its first pull request, or when nothing moved on it for fourteen days. With `line` the path of that line is given wherever it is, and an id that is not a line is answered with 404.

`at` is where the line is: `no_line`, `problems`, `elsewhere`, `made`, `trying`, `tried`, `tried_none`, `on`, `held`, `working`, `waiting`, `waiting_other`, `stopped` or `done`. `headline` says it in one sentence and `means` says what it means, and what happens by itself when there is nothing to do. `action` is the one thing to do, with what pressing it does in `does`. It is `null` when there is nothing to do. `do` is `go` (follow `to`) or `turn_on` (show the plan of turning the line on, and go to `to` once it is on: the setup for a line that is new, the line's own page for one that was on before). `needs` is the level a person needs for it. `second` is a smaller way on. `to` names a page: `setup` with a line or `null`, `try`, `item`, `line`, `needs_you`, or `url` with an address outside Genba.

`elsewhere` is a line whose name Sensei already has and this Genba did not send: another Genba sent it, or the data folder here is new. It may be on and working there. Genba does nothing to it until a person takes it over, which is turning it on from here: its action is `turn_on` with the label "Take it over". A try of it is refused with 409 `line_elsewhere`, because a try saves the line's steps on Sensei under its name. What Sensei's line did is not said as steps this line took. A line made here never gets into this place: it is given a name Sensei does not have yet.

A step is `done`, `now`, `ahead` or `skipped`. A step that is done says what came of it in `said`, and `to` leads to its result. `next` is one short line for the strip under the top bar. `item` is the issue the path is about now, `pull` the first pull request once it is open, and `after` says how to use the line once the path is complete. `key` names the place, so a browser can remember that a person hid it.

After a try that worked:

```
GET /api/path
```

```json
{
  "path": {
    "line": "issues-to-pull-requests",
    "line_name": "Issues to pull requests",
    "at": "tried",
    "headline": "The try worked on 1 of 2 issues.",
    "means": "Nothing changed on GitHub: a try is a rehearsal. Turn the line on to have Sensei work for real.",
    "action": {
      "label": "Turn the line on",
      "does": "From then on Sensei works for real on each issue you give it, and asks you before it opens a pull request.",
      "do": "turn_on",
      "to": {"page": "setup", "line": "issues-to-pull-requests"},
      "needs": "change"
    },
    "second": {
      "label": "See the try",
      "does": "Opens the try, with what Sensei did on each issue.",
      "do": "go",
      "to": {"page": "try", "id": "b4d04f2e-1094-4fbf-b649-798ac4e730b8"},
      "needs": null
    },
    "next": "Next: turn on Issues to pull requests.",
    "item": null,
    "pull": null,
    "after": [],
    "steps": [
      {"id": "make", "name": "Make a line", "state": "done", "said": "Issues to pull requests is saved.", "to": {"page": "setup", "line": "issues-to-pull-requests"}},
      {"id": "try", "name": "Try it", "state": "done", "said": "Tried on 2 issues: 1 of 2 worked.", "to": {"page": "try", "id": "b4d04f2e-1094-4fbf-b649-798ac4e730b8"}},
      {"id": "turn_on", "name": "Turn it on", "state": "now", "said": null, "to": null},
      {"id": "give", "name": "Give it an issue", "state": "ahead", "said": null, "to": null},
      {"id": "decide", "name": "You decide", "state": "ahead", "said": null, "to": null},
      {"id": "result", "name": "Pull request", "state": "ahead", "said": null, "to": null}
    ],
    "key": "issues-to-pull-requests:tried"
  },
  "others": [],
  "more": 0
}
```

With no line yet:

```
GET /api/path
```

```json
{
  "path": {
    "line": null,
    "line_name": null,
    "at": "no_line",
    "headline": "There is no line yet.",
    "means": "A line takes an issue from your repository, has Sensei make the change and run the tests, and asks you before it opens a pull request.",
    "action": {
      "label": "Set up a line",
      "does": "You choose a repository and what Sensei does with an issue. Nothing runs until you say so.",
      "do": "go",
      "to": {"page": "setup", "line": null},
      "needs": "change"
    },
    "second": null,
    "steps": [
      {"id": "make", "name": "Make a line", "state": "now", "said": null, "to": null},
      {"id": "try", "name": "Try it", "state": "ahead", "said": null, "to": null},
      {"id": "turn_on", "name": "Turn it on", "state": "ahead", "said": null, "to": null},
      {"id": "give", "name": "Give it an issue", "state": "ahead", "said": null, "to": null},
      {"id": "decide", "name": "You decide", "state": "ahead", "said": null, "to": null},
      {"id": "result", "name": "Pull request", "state": "ahead", "said": null, "to": null}
    ],
    "next": "Next: set up a line.",
    "item": null,
    "pull": null,
    "after": [],
    "key": "none:no_line"
  },
  "others": [],
  "more": 0
}
```

### GET /api/home

Home in one answer, in the order the page asks its three questions: what needs you, what is being worked on, and what was done lately. It carries the path as `GET /api/path` gives it (`path`, `others`, `more`), and `lines`, the count of lines. Like the path it is built from what Genba keeps and asks Sensei nothing.

`needs` counts what waits for you and for others, and lists the first three that wait for you, as `GET /api/needs-you` gives them. `working` lists up to six issues being worked on, the ones at work first, with the step each is at, what that step says it is doing, and when it began. An issue of a try has `try_id`. `did` lists the last eight that ended, tries among them, newest first: `result` is `pull_request`, `done`, `stopped`, `failed` or `cancelled`, `words` says it, and `why` is the reason of one that was stopped or failed. Each part has `idle`, the sentence shown when it is empty: why nothing is there, and what will put something there.

While the first issue of a line waits for you (the three rows of `did` are cut to one here):

```
GET /api/home
```

```json
{
  "path": {
    "line": "issues-to-pull-requests",
    "line_name": "Issues to pull requests",
    "at": "waiting",
    "headline": "#474 is waiting for you.",
    "means": "Sensei made a change and stopped before opening anything. Nothing happens until you answer.",
    "action": {
      "label": "Look at #474",
      "does": "Opens the issue with what was done, the proof and the three answers.",
      "do": "go",
      "to": {"page": "item", "id": "00000000-0000-4000-8000-000000000009"},
      "needs": "answer"
    },
    "second": null,
    "next": "#474 is waiting for you.",
    "item": {
      "item": {
        "id": "00000000-0000-4000-8000-000000000009",
        "line": "issues-to-pull-requests",
        "ref": "#474",
        "title": "Search ignores accents",
        "state": "needs_person",
        "station": "review",
        "since": "2026-12-06T02:00:15.074Z",
        "cost_usd": 1.05,
        "try": false,
        "started_at": "2026-12-06T01:59:54.774Z",
        "finished_at": null
      },
      "line_name": "Issues to pull requests",
      "step": "Review",
      "doing": null,
      "since": "2026-12-06T02:00:15.074Z",
      "try_id": null,
      "sentence": "It waits for you."
    },
    "pull": null,
    "after": [],
    "steps": [
      {"id": "make", "name": "Make a line", "state": "done", "said": "Issues to pull requests is saved.", "to": {"page": "setup", "line": "issues-to-pull-requests"}},
      {"id": "try", "name": "Try it", "state": "done", "said": "Tried on 2 issues: 1 of 2 worked.", "to": {"page": "try", "id": "b4d04f2e-1094-4fbf-b649-798ac4e730b8"}},
      {"id": "turn_on", "name": "Turn it on", "state": "done", "said": "It is on.", "to": {"page": "line", "id": "issues-to-pull-requests"}},
      {"id": "give", "name": "Give it an issue", "state": "done", "said": "It started on #474.", "to": {"page": "item", "id": "00000000-0000-4000-8000-000000000009"}},
      {"id": "decide", "name": "You decide", "state": "now", "said": null, "to": null},
      {"id": "result", "name": "Pull request", "state": "ahead", "said": null, "to": null}
    ],
    "key": "issues-to-pull-requests:waiting"
  },
  "others": [],
  "more": 0,
  "lines": 1,
  "needs": {
    "for_you": 1,
    "for_others": 0,
    "items": [
      {
        "kind": "item",
        "id": "00000000-0000-4000-8000-000000000009",
        "line": "issues-to-pull-requests",
        "line_name": "Issues to pull requests",
        "since": "2026-12-06T02:00:15.074Z",
        "sentence": "#474 waits for you at Review.",
        "dots": ["done", "done", "asks"],
        "item": {
          "id": "00000000-0000-4000-8000-000000000009",
          "line": "issues-to-pull-requests",
          "ref": "#474",
          "title": "Search ignores accents",
          "state": "needs_person",
          "station": "review",
          "since": "2026-12-06T02:00:15.074Z",
          "cost_usd": 1.05,
          "try": false,
          "started_at": "2026-12-06T01:59:54.774Z",
          "finished_at": null
        },
        "question": {
          "kind": "approval",
          "text": "Open the pull request?",
          "why": null,
          "action": null,
          "station": "review",
          "since": "2026-12-06T02:00:15.074Z",
          "choices": [
            {"decision": "approve", "label": "Open it", "key": "A", "needs_text": false, "does": "Sensei opens a pull request on GitHub with this change."},
            {"decision": "correct", "label": "Say what to change", "key": "C", "needs_text": true, "does": "Sensei works on it again with your words, then asks you again."},
            {"decision": "reject", "label": "Do not open it", "key": "R", "needs_text": false, "does": "The change is dropped and nothing is opened. The issue stays as it is."}
          ]
        },
        "waits_for": {"you": true, "name": null, "asked_at": null, "sentence": null},
        "can_ask": true
      }
    ],
    "idle": "Sensei asks here when a change is ready and it needs your answer."
  },
  "working": {
    "items": [],
    "more": 0,
    "idle": "Nothing is being worked on. Issues to pull requests starts when an issue gets the label genba, or when you give it one."
  },
  "did": {
    "items": [
      {
        "item": {
          "id": "00000000-0000-4000-8000-000000000004",
          "line": "issues-to-pull-requests",
          "ref": "#472",
          "title": "Export misses the last row",
          "state": "sent_back",
          "station": "triage",
          "since": "2026-12-06T01:56:55.074Z",
          "cost_usd": 0.04,
          "try": true,
          "started_at": "2026-12-06T01:56:32.774Z",
          "finished_at": "2026-12-06T01:56:55.074Z"
        },
        "line_name": "Issues to pull requests",
        "try_id": "b4d04f2e-1094-4fbf-b649-798ac4e730b8",
        "at": "2026-12-06T01:56:55.074Z",
        "why": "The issue does not say what the right total is.",
        "pull": null,
        "result": "stopped",
        "words": "A try: stopped at Triage"
      }
    ],
    "idle": "Nothing has ended yet. Pull requests, stopped issues and tries are listed here."
  }
}
```


## Lines

### GET /api/shapes

`label` is the label a line of that shape waits for unless the person picks another, and `limits` are the limits it starts with.

```
GET /api/shapes
```

```json
[
  {
    "id": "fix-it",
    "name": "Fix it",
    "sentence": "Sorts the issue, makes the change with its tests, and asks a person before anything is pushed.",
    "stations": [{"name": "Triage", "kind": "agent"}, {"name": "Build", "kind": "repo"}, {"name": "Review", "kind": "person"}],
    "may": "open_pull_requests",
    "label": "genba",
    "limits": {"at_once": 3, "a_day": 25, "a_month": null, "an_item": 4}
  },
  {
    "id": "reproduce-first",
    "name": "Reproduce it first",
    "sentence": "Writes down how to see the bug, proves it with a failing test, fixes it, and asks a person.",
    "stations": [{"name": "Reproduce", "kind": "agent"}, {"name": "Fix", "kind": "repo"}, {"name": "Review", "kind": "person"}],
    "may": "open_pull_requests",
    "label": "bug",
    "limits": {"at_once": 3, "a_day": 25, "a_month": null, "an_item": 4}
  },
  {
    "id": "only-sort",
    "name": "Only sort it",
    "sentence": "Says what kind of issue it is and which labels would fit. It changes nothing.",
    "stations": [{"name": "Triage", "kind": "agent"}, {"name": "Advise", "kind": "agent"}],
    "may": "propose_only",
    "label": "triage",
    "limits": {"at_once": 5, "a_day": 5, "a_month": null, "an_item": 0.5}
  }
]
```

### GET /api/shapes/:shape/estimate

What trying a line of that shape on `items` issues (1 to 5) would cost at most, so the page can say it before the line is made. It is the same ceiling `POST /api/lines/:line/try` gives for a line made from the shape with its limits unchanged. `about_usd` is always `null` here: a line that does not exist has no past to go by.

Refused with 404 `not_found` for a shape Genba does not have, and 400 `bad_items`.

```
GET /api/shapes/fix-it/estimate?items=3
```

```json
{
  "items": 3,
  "at_most_usd": 12,
  "about_usd": null,
  "sentence": "At most $12 for 3 issues: Sensei stops each at $4."
}
```

### POST /api/lines

Makes `lines/<id>.yaml` from a starting shape. The id is made from the name. Nothing is sent to Sensei. `starts_when` is `{"issue_labeled": "<label>"}`, `{"schedule": "<when, in words>", "timezone": "<zone>"}` or `{"by_hand": true}`. `limits` may be given too.

Three more fields may be given, and a line that came from a draft gives them:

- `level`: `proposes` or `asks`, what the line may do from the start. Left out, the line is as its shape has it. Any other level is refused with 400 `bad_level`: a line is offered more once its work holds up, and merging is not a level.
- `asks`: on a server, the id of the person who is asked. They must be one of the project's people who can answer, read from Sensei at that moment, or the request is refused with 400 `bad_asks`. The file names them by name, or by id when two people have the name. On one machine it is refused: there the line asks whoever sits at it.
- `draft`: the id of the draft the line came from. It is used for the usage event and to let go of the draft, and for nothing else: the line is made from what the request holds. An id Genba does not hold is ignored.

The file is read with the rules a file written by hand is read with before it is written. One that would not read is refused with 422 `line_has_problems`.

Answers with the line, as `GET /api/lines/:line` does. Refused with 400 `bad_shape`, `bad_name` or `bad_repo`.

```
POST /api/lines
{"shape": "fix-it", "name": "Issues to pull requests", "repo": "acme/app", "starts_when": {"issue_labeled": "genba"}}
```

```json
{
  "id": "issues-to-pull-requests",
  "name": "Issues to pull requests",
  "repo": "acme/app",
  "file": "lines/issues-to-pull-requests.yaml",
  "state": "not_pushed",
  "sentence": "This line has not been turned on yet. Try it on a few issues, then turn it on.",
  "source": {"kind": "github", "text": "GitHub Issues", "label": "genba", "waiting": null},
  "stations": [
    {"id": "triage", "name": "Triage", "kind": "agent", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
    {"id": "build", "name": "Build", "kind": "repo", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
    {"id": "review", "name": "Review", "kind": "person", "lamp": "idle", "on": 0, "items": [], "waits_for": null}
  ],
  "on_the_line": 0,
  "out_today": 0,
  "week": [0, 0, 0, 0, 0, 0, 0],
  "limits": {
    "at_once": {
      "value": 3,
      "kept_by": "sensei",
      "sentence": "Sensei works on at most 3 issues of this line at once. The rest wait in order."
    },
    "a_day": {
      "value": 25,
      "kept_by": "sensei",
      "sentence": "Sensei starts nothing more on this line once $25 is spent in a day.",
      "spent_usd": 0,
      "reached": false
    },
    "a_month": {
      "value": null,
      "kept_by": "nobody",
      "sentence": "This line has no limit for a month.",
      "spent_usd": 0,
      "reached": false
    },
    "an_item": {"value": 4, "kept_by": "sensei", "sentence": "Sensei stops work on an issue at $4."}
  },
  "sync": {"state": "not_pushed", "sentence": "This line is not on Sensei yet. Turn it on to send it.", "pushed_at": null},
  "may": "open_pull_requests",
  "paused": null,
  "needs": null,
  "problems": [],
  "definition": {
    "id": "issues-to-pull-requests",
    "file": "lines/issues-to-pull-requests.yaml",
    "name": "Issues to pull requests",
    "repo": "acme/app",
    "starts_when": {"kind": "issue_labeled", "label": "genba"},
    "stations": [
      {
        "kind": "agent",
        "id": "triage",
        "name": "Triage",
        "instructions": "Read the issue and decide whether it is ready to be worked on.\n\nIt is ready when you can say, from the issue alone:\n- what is wrong or what is wanted, ...",
        "passes_when": "the issue says what is wanted and how to tell it is done",
        "changes_repo": false,
        "input": null,
        "output": {"plan": "text", "test": "text", "question": "text"},
        "check": null,
        "draft": true,
        "branch": null
      },
      {
        "kind": "agent",
        "id": "build",
        "name": "Build",
        "instructions": "Make the change the issue asks for, and nothing else.\n\nRead the code around the change and the tests that cover it before you write anything.\nFollow t ...",
        "passes_when": "the tests pass",
        "changes_repo": true,
        "input": null,
        "output": null,
        "check": null,
        "draft": true,
        "branch": null
      },
      {"kind": "person", "id": "review", "name": "Review"}
    ],
    "limits": {"at_once": 3, "a_day": 25, "a_month": null, "an_item": 4},
    "may": "open_pull_requests"
  },
  "history": []
}
```

### GET /api/drafts

Whether a line can be drafted from a sentence for the one who asks, where Sensei stops a draft (`at_most_usd`: Sensei looks at the limit between two turns of the model, so a draft can end a little past it), the longest sentence taken, and the draft they asked for last, when Genba still holds it. It asks Sensei for nothing. [sentence.md](sentence.md) has how a draft is made and checked.

```
GET /api/drafts
```

```json
{
  "can": true,
  "sentence": "Sensei stops a draft at $0.25.",
  "at_most_usd": 0.25,
  "longest": 500,
  "draft": null
}
```

When no line can be drafted, `can` is false and `sentence` says why: the role on Sensei cannot start work, nobody is signed in, or the lines are kept in a repository.

```json
{
  "can": false,
  "sentence": "Your role on Sensei cannot start work, so Genba cannot draft a line for you. Pick a starting point below.",
  "at_most_usd": 0.25,
  "longest": 500,
  "draft": null
}
```

### POST /api/drafts

Send `{"sentence": "<one sentence>"}`, 1 to 500 characters. Genba starts one small run on Sensei with the key of the person who asks, with a limit of `at_most_usd`, and answers at once with the draft at work. Nothing is saved, here or on Sensei. A person has one draft: a new one takes the place of the one before it.

```
POST /api/drafts
{"sentence": "Fix issues labelled bug in acme/app and ask Ana before a pull request is opened"}
```

```json
{
  "id": "14995f86-3e85-489a-b625-98f45fa55562",
  "state": "working",
  "sentence": "Sensei is drafting the line.",
  "said": "Fix issues labelled bug in acme/app and ask Ana before a pull request is opened",
  "cost_usd": null,
  "line": null,
  "people": null
}
```

Refused before Sensei is asked for anything: 400 `bad_sentence` for no sentence or one that is too long, 409 `draft_working` while a draft is being made for the same person, 403 `role_cannot_start` on one machine when the role on Sensei cannot start work, 409 `kept_in_git` where the lines are kept in a repository.

```json
{"error": {"code": "bad_sentence", "sentence": "That is too long for one sentence. Keep it to 500 characters."}}
```

When Sensei does not take the run the answer is 503 `sensei_unreachable` or 502 `sensei_<code>`, with one sentence that ends with what there is instead, and no draft is held.

```json
{"error": {"code": "sensei_unreachable", "sentence": "Genba cannot reach Sensei, so it cannot draft a line now. Pick a starting point below."}}
```

### GET /api/drafts/:id

The draft of the one who asks. While `state` is `working`, Genba asks Sensei how the run is doing, at most once a second, so a page reads this every second or two until the state changes. After 90 seconds Genba stops the run, and the draft stays `working` with "Genba is stopping the draft." until Sensei says the run has stopped, for 10 seconds at most. A run that waits for a computer for more than 10 seconds says so in `sentence`. Anyone else's draft, and one Genba no longer holds, is 404 `not_found`.

`state` is `working`, `drafted`, `refused` (the sentence is not about a line) or `failed` (Sensei could not draft it, stopped it at its limit, had no computer free, took too long, or handed back something Genba could not read). `sentence` says which, in one sentence. `cost_usd` is what the run cost, once it ended.

`line` is there when `state` is `drafted`. Every value in it passed Genba's checks: `repo` is connected and a line can start from it, or it is null. `label` is the label that starts the line, or null for by hand. `asks` is a person of the project who can answer, or null. `level` is `proposes` or `asks`, or null for a shape that changes no repository. `limits` are never above what a new line of that shape starts with. `filled` lists the parts the sentence filled in, and `notes` what Genba could not work out, one sentence for a part. The parts are `repo`, `starts`, `does`, `asks`, `may` and `limits`.

```
GET /api/drafts/14995f86-3e85-489a-b625-98f45fa55562
```

```json
{
  "id": "14995f86-3e85-489a-b625-98f45fa55562",
  "state": "drafted",
  "sentence": "Nothing is saved yet. Look at what is marked before you try it.",
  "said": "Fix issues labelled bug in acme/app and ask Ana before a pull request is opened",
  "cost_usd": 0.02,
  "line": {
    "shape": "fix-it",
    "name": "Issues to pull requests",
    "repo": "acme/app",
    "label": "bug",
    "asks": null,
    "level": "asks",
    "limits": {"at_once": 3, "a_day": 25, "a_month": null, "an_item": 4},
    "filled": ["repo", "starts", "does", "may"],
    "notes": [
      {"part": "asks", "sentence": "On this machine the line asks you. A name counts when Genba runs on a server."}
    ]
  },
  "people": null
}
```

On a server `people` lists who can be asked, so a page can offer someone else than the draft named. Here the sentence asked to merge and gave a limit below the usual one.

```json
{
  "id": "578a8c62-68e2-4b20-b507-99c8f97b5714",
  "state": "drafted",
  "sentence": "Nothing is saved yet. Look at what is marked before you try it.",
  "said": "Reproduce bugs labelled bug in acme/app, ask Dara, merge them, at most $10 a day",
  "cost_usd": 0.02,
  "line": {
    "shape": "reproduce-first",
    "name": "Bugs reproduced first",
    "repo": "acme/app",
    "label": "bug",
    "asks": {"id": "00000000-0000-4000-8000-000000000002", "name": "Dara Okafor"},
    "level": "asks",
    "limits": {"at_once": 3, "a_day": 10, "a_month": null, "an_item": 4},
    "filled": ["repo", "starts", "does", "asks", "limits"],
    "notes": [
      {"part": "may", "sentence": "Merging is not in this version of Genba. The line asks a person, and a person merges."}
    ]
  },
  "people": [
    {"id": "00000000-0000-4000-8000-00000000a11a", "name": "Ana Lima"},
    {"id": "00000000-0000-4000-8000-000000000002", "name": "Dara Okafor"},
    {"id": "00000000-0000-4000-8000-000000000003", "name": "Sam Reed"}
  ]
}
```

A sentence that is not about a line:

```json
{
  "id": "0b0c6a55-6f0e-4f4b-9d0f-3a1d0a7a2c11",
  "state": "refused",
  "sentence": "That does not read as a line of work. Say where the work comes from and what to do with it.",
  "said": "What is the weather in Lisbon tomorrow?",
  "cost_usd": 0.02,
  "line": null,
  "people": null
}
```

A line is made from a draft with `POST /api/lines`, with the parts as the person left them and the draft's id in `draft`.

### DELETE /api/drafts/:id

Drops the draft of the one who asks. A run still at work on it is stopped. Answers as `GET /api/drafts` does, with no draft.

```
DELETE /api/drafts/14995f86-3e85-489a-b625-98f45fa55562
```

```json
{
  "can": true,
  "sentence": "Sensei stops a draft at $0.25.",
  "at_most_usd": 0.25,
  "longest": 500,
  "draft": null
}
```

### GET /api/lines/:line

The line as the floor shows it, and also `definition` (what its file says) and `history` (what was done to it, newest first).

```
GET /api/lines/issues-to-pull-requests
```

```json
{
  "id": "issues-to-pull-requests",
  "name": "Issues to pull requests",
  "repo": "acme/app",
  "file": "lines/issues-to-pull-requests.yaml",
  "state": "needs_person",
  "sentence": "#483 waits for you at Review, and 1 more waits.",
  "source": {"kind": "github", "text": "GitHub Issues", "label": "genba", "waiting": 0},
  "stations": [
    {"id": "triage", "name": "Triage", "kind": "agent", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
    {"id": "build", "name": "Build", "kind": "repo", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
    {
      "id": "review",
      "name": "Review",
      "kind": "person",
      "lamp": "asks",
      "on": 2,
      "items": [
        {
          "id": "00000000-0000-4000-8000-000000000008",
          "line": "issues-to-pull-requests",
          "ref": "#483",
          "title": "Timezone on due dates",
          "state": "needs_person",
          "station": "review",
          "since": "2026-12-04T10:05:53.300Z",
          "cost_usd": 0.64,
          "try": false,
          "started_at": "2026-12-04T10:04:00.000Z",
          "finished_at": null
        },
        {
          "id": "00000000-0000-4000-8000-000000000006",
          "line": "issues-to-pull-requests",
          "ref": "#481",
          "title": "Discount rounds wrong on invoice totals",
          "state": "needs_person",
          "station": "review",
          "since": "2026-12-04T10:05:53.300Z",
          "cost_usd": 0.64,
          "try": false,
          "started_at": "2026-12-04T10:04:00.000Z",
          "finished_at": null
        }
      ],
      "waits_for": null
    }
  ],
  "on_the_line": 2,
  "out_today": 0,
  "week": [0, 0, 0, 0, 0, 0, 0],
  "limits": {
    "at_once": {
      "value": 3,
      "kept_by": "sensei",
      "sentence": "Sensei works on at most 3 issues of this line at once. The rest wait in order."
    },
    "a_day": {
      "value": 25,
      "kept_by": "sensei",
      "sentence": "Sensei starts nothing more on this line once $25 is spent in a day.",
      "spent_usd": 0.68,
      "reached": false
    },
    "a_month": {
      "value": null,
      "kept_by": "nobody",
      "sentence": "This line has no limit for a month.",
      "spent_usd": 0.68,
      "reached": false
    },
    "an_item": {"value": 4, "kept_by": "sensei", "sentence": "Sensei stops work on an issue at $4."}
  },
  "sync": {
    "state": "in_sync",
    "sentence": "Sensei has this line as the file says it.",
    "pushed_at": "2026-12-04T10:04:00.000Z"
  },
  "may": "open_pull_requests",
  "paused": null,
  "needs": {
    "item": {
      "id": "00000000-0000-4000-8000-000000000008",
      "line": "issues-to-pull-requests",
      "ref": "#483",
      "title": "Timezone on due dates",
      "state": "needs_person",
      "station": "review",
      "since": "2026-12-04T10:05:53.300Z",
      "cost_usd": 0.64,
      "try": false,
      "started_at": "2026-12-04T10:04:00.000Z",
      "finished_at": null
    },
    "station": "review",
    "since": "2026-12-04T10:05:53.300Z",
    "sentence": "#483 waits for you at Review.",
    "for_you": true
  },
  "problems": [],
  "definition": {
    "id": "issues-to-pull-requests",
    "file": "lines/issues-to-pull-requests.yaml",
    "name": "Issues to pull requests",
    "repo": "acme/app",
    "starts_when": {"kind": "issue_labeled", "label": "genba"},
    "stations": [
      {
        "kind": "agent",
        "id": "triage",
        "name": "Triage",
        "instructions": "Read the issue and decide whether it is ready to be worked on.\n\nIt is ready when you can say, from the issue alone:\n- what is wrong or what is wanted, ...",
        "passes_when": "the issue says what is wanted and how to tell it is done",
        "changes_repo": false,
        "input": null,
        "output": {"plan": "text", "test": "text", "question": "text"},
        "check": null,
        "draft": true,
        "branch": null
      },
      {
        "kind": "agent",
        "id": "build",
        "name": "Build",
        "instructions": "Make the change the issue asks for, and nothing else.\n\nRead the code around the change and the tests that cover it before you write anything.\nFollow t ...",
        "passes_when": "the tests pass",
        "changes_repo": true,
        "input": null,
        "output": null,
        "check": null,
        "draft": true,
        "branch": null
      },
      {"kind": "person", "id": "review", "name": "Review"}
    ],
    "limits": {"at_once": 3, "a_day": 25, "a_month": null, "an_item": 4},
    "may": "open_pull_requests"
  },
  "history": [{"at": "2026-12-04T10:04:00.000Z", "what": "turned_on", "sentence": "The line was turned on."}]
}
```

The line's own page is built from five more parts, left out of the example above. `now` says how the line stands and the one thing to do: `headline`, `means`, `action` and `second`, as `GET /api/path` gives them (`action` is `null` when there is nothing to do). `starts` says what starts the line in one sentence. `tries` lists its three newest tries as `GET /api/tries` gives them, and `tried` counts all Genba keeps of it. `recent` lists its six newest issues as `GET /api/work` gives them.

`now` and `starts` are written for whoever asks. Someone who may not give a line an issue is not told they can: for them `starts` ends after the label, and a line that starts by hand "starts when it is given an issue". A line that is not on says so first, and then what will start it.

```json
{
  "now": {
    "headline": "Issues to pull requests is off.",
    "means": "Nothing starts it. What it did before is still listed below.",
    "action": {
      "label": "Turn the line on",
      "does": "From then on Sensei works for real on each issue the line is given.",
      "do": "turn_on",
      "to": {"page": "line", "id": "issues-to-pull-requests"},
      "needs": "change"
    },
    "second": null
  },
  "starts": "It is off, so nothing starts it. Once it is on: it starts when an issue gets the label genba on GitHub.",
  "tries": [],
  "tried": 0,
  "recent": []
}
```

`state` is `not_pushed` for a line that was never turned on, and `off` for one that was on and was turned off. Genba writes down that a line was turned on (`was_on` in its own state file). For a line from before that was written down it goes by the line's issues and by its history.

`level` is what the line may do: the five steps, the one the line is on, the offer, how far the line is from an offer (`toward`), its numbers, and what it was allowed before (`history`, newest first). `can` on a step says what a person can do with it now: `lower`, `accept`, `raise`, or `null`. The top step, `merge`, means the merge of each pull request is offered in Needs you, never that the line merges by itself. `lowered` is set while a revert holds the line below that step: when, why (`sentence`), who can raise it again (`who`) and the item whose change was reverted. `merge_note` is one line when this Sensei cannot merge or the repository is not switched on, and `reverts` counts the changes of this line that were reverted. `numbers.reverted` is that count among the items looked at, and `null` on a Sensei that cannot merge. `level` is `null` for a line that changes no repository. `stops` is when the line stopped itself before, newest first.

```
GET /api/lines/bugs-reproduced-first
```

```json
{
  "level": {
    "now": "asks",
    "steps": [
      {
        "id": "proposes",
        "name": "Only proposes",
        "sentence": "It makes the change and shows it. Nothing is pushed or opened.",
        "at": "below",
        "can": "lower"
      },
      {
        "id": "asks",
        "name": "Asks before it pushes",
        "sentence": "A person looks at each change before anything is pushed. The pull request then opens ready for review.",
        "at": "now",
        "can": null
      },
      {
        "id": "draft",
        "name": "Opens a draft pull request",
        "sentence": "It pushes the change and opens a draft pull request. A person takes it from there.",
        "at": "above",
        "can": "accept"
      },
      {
        "id": "opens",
        "name": "Opens a pull request",
        "sentence": "It pushes the change and opens a pull request that is ready for review.",
        "at": "above",
        "can": null
      },
      {
        "id": "merge",
        "name": "Offers the merge",
        "sentence": "It opens the pull request, and the merge is offered in Needs you. GitHub merges it once a person allows it and its checks pass. The line never merges by itself.",
        "at": "above",
        "can": null
      }
    ],
    "offer": {
      "id": "bugs-reproduced-first-o1",
      "line": "bugs-reproduced-first",
      "from": "asks",
      "to": "draft",
      "at": "2026-12-04T16:06:34.594Z",
      "sentence": "The last 21 issues finished without a correction. Let this line open a draft pull request without asking first?",
      "rule": "Offered after 20 issues in a row finished without a correction.",
      "numbers": {
        "in_a_row": 21,
        "looked_at": 21,
        "out": 21,
        "corrected": 0,
        "merged": 15,
        "closed": 0,
        "open": 6,
        "reverted": 0
      }
    },
    "toward": null,
    "sentence": "The last 21 issues finished without a correction. Let this line open a draft pull request without asking first?",
    "numbers": {
      "in_a_row": 24,
      "looked_at": 24,
      "out": 24,
      "corrected": 0,
      "merged": 17,
      "closed": 0,
      "open": 7,
      "reverted": 0
    },
    "rule": "Offered after 20 issues in a row finished without a correction.",
    "locked": null,
    "history": [
      {
        "at": "2026-11-26T19:16:34.594Z",
        "from": null,
        "to": "asks",
        "by": "file",
        "sentence": "The line was turned on. The line asks before it pushes.",
        "numbers": null
      }
    ],
    "lowered": null,
    "merge_note": null,
    "reverts": 0
  }
}
```

A line that was set to `merge` and that a revert lowered says so. Its top step has `"can": "raise"` for an admin or a developer, and its history has an entry with `"by": "revert"`. `lowered.numbers` are the line's numbers when it was lowered, since the count toward the next offer starts again there (`null` for a line an older Genba lowered):

```json
{
  "level": {
    "now": "opens",
    "lowered": {
      "at": "2026-12-04T10:28:48.000Z",
      "sentence": "The change of #1 was reverted, so Genba lowered this line. It opens a pull request, and its merges are no longer offered.",
      "who": "An admin or a developer can raise it again.",
      "item": {
        "id": "00000000-0000-4000-8000-00000000000b",
        "ref": "#1"
      },
      "numbers": {
        "in_a_row": 0,
        "looked_at": 3,
        "out": 3,
        "corrected": 0,
        "merged": 2,
        "closed": 0,
        "open": 1,
        "reverted": 1
      }
    },
    "merge_note": null,
    "reverts": 1,
    "history": [
      {"at": "2026-12-04T10:28:48.000Z", "from": "merge", "to": "opens", "by": "revert", "sentence": "The change of #1 was reverted, so Genba lowered the line. The line now opens a pull request.", "numbers": null}
    ]
  }
}
```

And of the line that stopped itself:

```json
{
  "stops": [
    {
      "at": "2026-12-04T18:18:34.594Z",
      "station": "fix",
      "sentence": "Fix failed the same way three times.",
      "count": 3,
      "code": null,
      "late": false,
      "items": [
        {
          "id": "00000000-0000-4000-8000-0000000000ed",
          "ref": "#440"
        },
        {
          "id": "00000000-0000-4000-8000-0000000000df",
          "ref": "#431"
        },
        {
          "id": "00000000-0000-4000-8000-0000000000d0",
          "ref": "#424"
        }
      ]
    }
  ]
}
```

### DELETE /api/lines/:line

Removes the file of a line that is off. Refused with 409 `line_is_on` while the line is on.

```
DELETE /api/lines/issues-to-pull-requests
```

```json
{"ok": true, "sentence": "The line's file was removed. What it saved on Sensei is still there and starts nothing."}
```

### GET /api/lines/:line/file

The text of the file, as it is on disk, and the problems Genba finds in it.

```
GET /api/lines/issues-to-pull-requests/file
```

```json
{
  "file": "lines/issues-to-pull-requests.yaml",
  "text": "# Fix it: sort the issue, make the change, and ask a person before anything is pushed.\nname: Issues to pull requests\nrepo: acme/app\nstarts_when:\n  iss ...",
  "problems": []
}
```

### PUT /api/lines/:line/file

Send `{"text": "<the whole file>"}`. A text with problems is not saved: the answer is 422 `line_has_problems` with each problem and its line, as shown above. Answers as `GET /api/lines/:line/file` does.

### GET /api/lines/:line/stations/:station

One station of a line. `waiting` and `on_the_bench` are the items that wait for it and that it works on. An item in `waiting` that waits for a person has `waits_for`, as on the item. `charts` are built from the items Genba has read, and `built_from` says how many.

```
GET /api/lines/issues-to-pull-requests/stations/build
```

```json
{
  "line": {
    "id": "issues-to-pull-requests",
    "name": "Issues to pull requests",
    "state": "needs_person",
    "stations": [
      {"id": "triage", "name": "Triage", "kind": "agent", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
      {"id": "build", "name": "Build", "kind": "repo", "lamp": "idle", "on": 0, "items": [], "waits_for": null},
      {
        "id": "review",
        "name": "Review",
        "kind": "person",
        "lamp": "asks",
        "on": 2,
        "items": [
          {
            "id": "00000000-0000-4000-8000-000000000008",
            "line": "issues-to-pull-requests",
            "ref": "#483",
            "title": "Timezone on due dates",
            "state": "needs_person",
            "station": "review",
            "since": "2026-12-04T10:05:53.300Z",
            "cost_usd": 0.64,
            "try": false,
            "started_at": "2026-12-04T10:04:00.000Z",
            "finished_at": null
          },
          {
            "id": "00000000-0000-4000-8000-000000000006",
            "line": "issues-to-pull-requests",
            "ref": "#481",
            "title": "Discount rounds wrong on invoice totals",
            "state": "needs_person",
            "station": "review",
            "since": "2026-12-04T10:05:53.300Z",
            "cost_usd": 0.64,
            "try": false,
            "started_at": "2026-12-04T10:04:00.000Z",
            "finished_at": null
          }
        ],
        "waits_for": null
      }
    ],
    "source": {"kind": "github", "text": "GitHub Issues", "label": "genba", "waiting": 0}
  },
  "station": {
    "id": "build",
    "name": "Build",
    "kind": "repo",
    "lamp": "idle",
    "does": "Make the change the issue asks for, and nothing else.",
    "passes_when": "the tests pass"
  },
  "waiting": [],
  "on_the_bench": [],
  "passed": {
    "today": 2,
    "recent": [
      {
        "id": "00000000-0000-4000-8000-000000000008",
        "line": "issues-to-pull-requests",
        "ref": "#483",
        "title": "Timezone on due dates",
        "state": "needs_person",
        "station": "review",
        "since": "2026-12-04T10:05:53.300Z",
        "cost_usd": 0.64,
        "try": false,
        "started_at": "2026-12-04T10:04:00.000Z",
        "finished_at": null
      },
      {
        "id": "00000000-0000-4000-8000-000000000006",
        "line": "issues-to-pull-requests",
        "ref": "#481",
        "title": "Discount rounds wrong on invoice totals",
        "state": "needs_person",
        "station": "review",
        "since": "2026-12-04T10:05:53.300Z",
        "cost_usd": 0.64,
        "try": false,
        "started_at": "2026-12-04T10:04:00.000Z",
        "finished_at": null
      }
    ]
  },
  "sent_back": {"today": 0, "recent": []},
  "controls": {
    "running": true,
    "asks_a_person": true,
    "limits": {
      "at_once": {
        "value": 3,
        "kept_by": "sensei",
        "sentence": "Sensei works on at most 3 issues of this line at once. The rest wait in order."
      },
      "a_day": {
        "value": 25,
        "kept_by": "sensei",
        "sentence": "Sensei starts nothing more on this line once $25 is spent in a day.",
        "spent_usd": 0.68,
        "reached": false
      },
      "a_month": {
        "value": null,
        "kept_by": "nobody",
        "sentence": "This line has no limit for a month.",
        "spent_usd": 0.68,
        "reached": false
      },
      "an_item": {"value": 4, "kept_by": "sensei", "sentence": "Sensei stops work on an issue at $4."}
    }
  },
  "charts": {
    "passes": {"typical": 1, "series": [null, null, null, null, null, null, 1]},
    "minutes_for_an_item": {"typical": null, "series": [null, null, null, null, null, null, null]},
    "cost_of_an_item": {"typical": null, "series": [null, null, null, null, null, null, null]},
    "why_it_sends_back": [],
    "built_from": 2
  }
}
```

### GET /api/lines/:line/items

The line's items, newest first. Takes `limit` and `cursor`, `state` (an item's state), `station` (a station's id), `q` (an issue's number or part of its title) and `tries=1` for the items of tries, which are left out otherwise.

```
GET /api/lines/issues-to-pull-requests/items?limit=2
```

```json
{
  "items": [
    {
      "id": "00000000-0000-4000-8000-000000000008",
      "line": "issues-to-pull-requests",
      "ref": "#483",
      "title": "Timezone on due dates",
      "state": "working",
      "station": "triage",
      "since": "2026-12-04T10:04:01.000Z",
      "cost_usd": 0,
      "try": false,
      "started_at": "2026-12-04T10:04:00.000Z",
      "finished_at": null
    },
    {
      "id": "00000000-0000-4000-8000-000000000006",
      "line": "issues-to-pull-requests",
      "ref": "#481",
      "title": "Discount rounds wrong on invoice totals",
      "state": "working",
      "station": "triage",
      "since": "2026-12-04T10:04:01.000Z",
      "cost_usd": 0,
      "try": false,
      "started_at": "2026-12-04T10:04:00.000Z",
      "finished_at": null
    }
  ],
  "next": "2",
  "total": 3
}
```

### GET /api/lines/:line/plan

What turning the line on would do on Sensei. It changes nothing there. `digest` names this plan: send it to `on`. `blockers` are sentences that say why the line cannot be turned on, and `notes` say what a person should know first.

```
GET /api/lines/issues-to-pull-requests/plan
```

```json
{
  "line": "issues-to-pull-requests",
  "digest": "c161ec7a6ac9d885",
  "summary": "Turning this line on makes 4 things on Sensei.",
  "steps": [
    {
      "on": "agent",
      "name": "genba-issues-to-pull-requests--triage",
      "action": "create",
      "sentence": "Sensei will save the step Triage as genba-issues-to-pull-requests--triage.",
      "changes": []
    },
    {
      "on": "agent",
      "name": "genba-issues-to-pull-requests--build",
      "action": "create",
      "sentence": "Sensei will save the step Build as genba-issues-to-pull-requests--build.",
      "changes": []
    },
    {
      "on": "agent",
      "name": "genba-issues-to-pull-requests",
      "action": "create",
      "sentence": "Sensei will save the line as genba-issues-to-pull-requests.",
      "changes": []
    },
    {
      "on": "rule",
      "name": "Issues to pull requests",
      "action": "create",
      "sentence": "Sensei will start this line when an issue of acme/app gets the label genba.",
      "changes": []
    }
  ],
  "blockers": [],
  "notes": [],
  "can_turn_on": true
}
```

When Sensei already has the line as the file says it:

```
GET /api/lines/issues-to-pull-requests/plan
```

```json
{
  "line": "issues-to-pull-requests",
  "digest": "76b80bdf88694f9f",
  "summary": "Sensei already has this line as the file says it. Turning it on changes nothing there.",
  "steps": [
    {
      "on": "agent",
      "name": "genba-issues-to-pull-requests--triage",
      "action": "keep",
      "sentence": "Sensei already has the step Triage as the file says it.",
      "changes": []
    },
    {
      "on": "agent",
      "name": "genba-issues-to-pull-requests--build",
      "action": "keep",
      "sentence": "Sensei already has the step Build as the file says it.",
      "changes": []
    },
    {
      "on": "agent",
      "name": "genba-issues-to-pull-requests",
      "action": "keep",
      "sentence": "Sensei already has the line as the file says it.",
      "changes": []
    },
    {
      "on": "rule",
      "name": "Issues to pull requests",
      "action": "keep",
      "sentence": "Sensei already starts this line as the file says.",
      "changes": []
    }
  ],
  "blockers": [],
  "notes": [],
  "can_turn_on": true
}
```

### POST /api/lines/:line/on

Send `{"digest": "<from the plan>"}`. Genba sends the line to Sensei only when the plan is still the one that was shown.

```
POST /api/lines/issues-to-pull-requests/on
{"digest": "2d9ddfd264d04c9e"}
```

```json
{"ok": true, "sentence": "The line is on. It starts when an issue of acme/app gets the label genba."}
```

When the file or Sensei changed since the plan was read:

```
POST /api/lines/issues-to-pull-requests/on
{"digest": "c161ec7a6ac9d885"}
```

```json
{
  "error": {"code": "plan_changed", "sentence": "The line or Sensei changed since the plan was shown. Look at the plan again."}
}
```

The status is 409.

Also refused with 409 `cannot_turn_on` and the first blocker of the plan, and with 422 `line_has_problems`. A line that names who is asked is refused with 409 `cannot_ask` when Sensei cannot ask that person any more and Genba had not seen it yet: "Sensei cannot ask someone this line names: they left the project, or their role can no longer answer. The line on Sensei is as it was. Look at the plan again."

### POST /api/lines/:line/off

Removes the rule or the schedule that starts the line. The saved agents stay on Sensei, so its items can still be read. No body.

```
POST /api/lines/issues-to-pull-requests/off
```

```json
{"ok": true, "sentence": "The line is off. Nothing starts it."}
```

### POST /api/lines/:line/pause

Pauses what starts the line, on Sensei. No body.

```
POST /api/lines/issues-to-pull-requests/pause
```

```json
{
  "ok": true,
  "sentence": "The line is paused on Sensei. It stays paused when Genba is closed. Issues being worked on finish."
}
```

### POST /api/lines/:line/resume

No body. It also starts a line that stopped itself. Genba then notes the newest item Sensei has for the line, and only failures of items made after it count toward the next stop.

```
POST /api/lines/issues-to-pull-requests/resume
```

```json
{"ok": true, "sentence": "The line runs again."}
```

### POST /api/lines/:line/send

Puts one issue on the line by hand. Send `{"issue": <number>}`, or an empty object for a line that does not work on issues.

```
POST /api/lines/issues-to-pull-requests/send
{"issue": 483}
```

```json
{
  "ok": true,
  "item": {
    "id": "00000000-0000-4000-8000-000000000008",
    "line": "issues-to-pull-requests",
    "ref": "#483",
    "title": "Timezone on due dates",
    "state": "waiting_to_start",
    "station": "triage",
    "since": "2026-12-04T10:04:00.000Z",
    "cost_usd": 0,
    "try": false,
    "started_at": "2026-12-04T10:04:00.000Z",
    "finished_at": null
  },
  "sentence": "#483 is being worked on."
}
```

Refused with 409 when the line is off, paused, full, or has spent what it may:

```
POST /api/lines/issues-to-pull-requests/send
{"issue": 484}
```

```json
{"error": {"code": "line_is_paused", "sentence": "This line is paused. Resume it, then give it an issue."}}
```

The status is 409.

### POST /api/lines/:line/try

Tries the line on one to five real issues. A try works through the stations and opens nothing. Send `{"items": [<numbers>], "estimate_only": true}` first to read what it would cost. `about_usd` is `null` until an item of this line has finished.

```
POST /api/lines/issues-to-pull-requests/try
{"items": [481, 482], "estimate_only": true}
```

```json
{
  "estimate": {"items": 2, "at_most_usd": 8, "about_usd": null, "sentence": "At most $8 for 2 issues: Sensei stops each at $4."},
  "try_id": null,
  "sentence": "At most $8 for 2 issues: Sensei stops each at $4."
}
```

Without `estimate_only` the try starts:

```
POST /api/lines/issues-to-pull-requests/try
{"items": [484]}
```

```json
{
  "estimate": {"items": 1, "at_most_usd": 4, "about_usd": null, "sentence": "At most $4 for 1 issue: Sensei stops each at $4."},
  "try_id": "c9a54f81-fcb4-487c-84d4-8c03a7f454fa",
  "sentence": "The line is trying 1 issue. Nothing will be opened."
}
```

### PATCH /api/lines/:line/limits

Send any of `at_once`, `a_day`, `a_month` and `an_item`. A money limit of `null` takes the limit away. The limits are written into the line's file, and sent to Sensei when the line is on and Sensei has it as the file says.

```
PATCH /api/lines/issues-to-pull-requests/limits
{"a_day": 40, "at_once": 2}
```

```json
{"ok": true, "sentence": "The limit is saved in the line's file and on Sensei."}
```

### GET /api/lines/:line/level/plan

What changing what the line may do would change on Sensei. It changes nothing. Takes `to`: `proposes`, `asks`, `draft` or `opens`. The answer is a plan as `GET /api/lines/:line/plan` gives it, for the line's file as it would be at that level, with `from` and `to`.

```
GET /api/lines/bugs-reproduced-first/level/plan?to=draft
```

```json
{
  "line": "bugs-reproduced-first",
  "digest": "2d215587c43d4177",
  "summary": "Saying yes changes 1 thing on Sensei.",
  "steps": [
    {
      "on": "agent",
      "name": "genba-bugs-reproduced-first--reproduce",
      "action": "keep",
      "sentence": "Sensei already has the step Reproduce as the file says it.",
      "changes": []
    },
    {
      "on": "agent",
      "name": "genba-bugs-reproduced-first--fix",
      "action": "keep",
      "sentence": "Sensei already has the step Fix as the file says it.",
      "changes": []
    },
    {
      "on": "agent",
      "name": "genba-bugs-reproduced-first",
      "action": "change",
      "sentence": "Sensei will save a new version of the line.",
      "changes": [
        {
          "what": "steps.fix.policy.draft",
          "from": "false",
          "to": "true"
        },
        {
          "what": "steps.fix.policy.approve_before_push",
          "from": "true",
          "to": null
        }
      ]
    },
    {
      "on": "rule",
      "name": "Bugs, reproduced first",
      "action": "keep",
      "sentence": "Sensei already starts this line as the file says.",
      "changes": []
    }
  ],
  "blockers": [],
  "notes": [],
  "can_turn_on": true,
  "from": "asks",
  "to": "draft"
}
```

A level Genba does not have is refused with 400. Merging is not a level.

```
GET /api/lines/bugs-reproduced-first/level/plan?to=merges
```

```json
{"error": {"code": "bad_level", "sentence": "Say which level: proposes, asks, draft or opens."}}
```

Other refusals, all 409: `same_level` (the line is there already), `level_locked` (the line is off, not on Sensei, or its file changed since it was sent), `no_levels` (the line changes no repository), `no_step_policy` (this Sensei cannot take the level).

### POST /api/lines/:line/level

Changes what the line may do. Send `to`, the `digest` of the plan that was shown, and `offer` (the offer's id) when this accepts an offer. Genba writes the level into the line's file and sends the line to Sensei as the plan said.

A line goes up only by accepting its open offer, one step at a time. The one exception is from `proposes` to `asks`, which a person takes by hand, because every change still waits for a person there. A line goes down at any time, with no offer.

```
POST /api/lines/bugs-reproduced-first/level
{"to": "draft", "digest": "2d215587c43d4177", "offer": "bugs-reproduced-first-o1"}
```

```json
{"ok": true, "sentence": "This line now opens a draft pull request. It pushes the change and opens a draft pull request. A person takes it from there."}
```

Lowering it:

```
POST /api/lines/bugs-reproduced-first/level
{"to": "asks", "digest": "<the digest of that plan>"}
```

```json
{"ok": true, "sentence": "This line now asks before it pushes. A person looks at each change before anything is pushed. The pull request then opens ready for review."}
```

Going up without an offer is refused with 409:

```json
{"error": {"code": "no_offer", "sentence": "A line is raised only by accepting an offer, and this line has none now."}}
```

So is an offer that was answered already, in another tab or by someone else, or that Genba took back:

```json
{"error": {"code": "offer_answered", "sentence": "This offer was answered already, or taken back. Look at the line again."}}
```

And a digest that is not the plan's now (409 `plan_changed`): the line or Sensei changed since the plan was shown.

### POST /api/lines/:line/offer/decline

Says no to the line's open offer. Send `offer`, its id. Nothing changes on Sensei. Genba counts again from the newest item before it offers more.

```
POST /api/lines/bugs-reproduced-first/offer/decline
{"offer": "bugs-reproduced-first-o1"}
```

```json
{"ok": true, "sentence": "The line still asks before it pushes. Genba counts again from here before it offers more."}
```

An offer that was answered already is refused with 409 `offer_answered`.

### GET /api/lines/:line/merge-level/plan

The plan of the top step alone, `merge`. It is the same reading as `GET /api/lines/:line/level/plan?to=merge`, at the level `answer`, since a developer may set this step too. A line that offers the merge is, for Sensei, a line that opens pull requests: every step of the plan is `keep`.

```
GET /api/lines/issues-to-prs/merge-level/plan
```

```json
{
  "line": "issues-to-prs",
  "digest": "c61fd09a23b8b720",
  "summary": "Sensei already has this line as the file says it. Saying yes changes nothing there.",
  "steps": [
    {"on": "agent", "name": "genba-issues-to-prs--triage", "action": "keep", "sentence": "Sensei already has the step Triage as the file says it.", "changes": []},
    {"on": "rule", "name": "Issues to pull requests", "action": "keep", "sentence": "Sensei already starts this line as the file says.", "changes": []}
  ],
  "blockers": [],
  "notes": ["The merge of each pull request is offered in Needs you. A person allows it, and GitHub merges it once its checks pass. Sensei is told nothing new: the line opens pull requests as before."],
  "can_turn_on": true,
  "from": "opens",
  "to": "merge"
}
```

Two of the four steps are shown.

### POST /api/lines/:line/merge-level

Sets the line to `merge` and nothing else: whatever `to` the body holds is not read. Send the `digest` of the plan, and `offer` when this accepts the offer of that step. Genba writes `may: merge` into the line's file. Nothing is sent to Sensei.

```
POST /api/lines/issues-to-prs/merge-level
{"digest": "c61fd09a23b8b720", "offer": "issues-to-prs-o1"}
```

```json
{"ok": true, "sentence": "This line now offers the merge. It opens the pull request, and the merge is offered in Needs you. GitHub merges it once a person allows it and its checks pass. The line never merges by itself."}
```

Without `offer` it raises a line again that a revert lowered. The file says `may: merge` already, so nothing is written, also where the lines are kept in a repository. On any other line going up without an offer is refused with 409 `no_offer`, as in `POST /api/lines/:line/level`. The other refusals are that route's too.

Lowering a line from `merge` is `POST /api/lines/:line/level`, which an admin does.

### POST /api/lines/:line/merge-level/decline

Says no to the open offer when it is the offer of the top step. Send `offer`, its id. An offer of another step is answered 409 `offer_answered` here: that one is an admin's, through `POST /api/lines/:line/offer/decline`.

```
POST /api/lines/issues-to-prs/merge-level/decline
{"offer": "issues-to-prs-o1"}
```

```json
{"ok": true, "sentence": "The line still opens a pull request. Genba counts again from here before it offers more."}
```

### GET /api/tries

The tries Genba keeps, newest first, at most 200. A try is a rehearsal of a line on a few real issues: it opens nothing. Each has `said`, how it went in one sentence, `running`, and how many of its `issues` `worked`. Takes `line` for the tries of one line. A line Genba does not have is answered 404 `not_found`. The pages use it to find a try by its line, and a line's page lists its own. Nothing here calls Sensei.

```
GET /api/tries?line=issues-to-prs
```

```json
{
  "tries": [
    {
      "id": "5acc2dca-3318-442a-b965-c7fc3556b9da",
      "line": "issues-to-prs",
      "line_name": "Issues to pull requests",
      "at": "2026-12-06T03:52:53.772Z",
      "said": "A try is running on 1 issue.",
      "running": true,
      "worked": 0,
      "issues": 1
    }
  ]
}
```

### GET /api/tries/:id

A try as its page says it. `headline` is the verdict in one sentence and `means` what it means. `did_not` says what a try did not do, once it is done: nothing changed on GitHub. `usual` says how long a try takes, while it runs. `next` is the one next step, with what pressing it does, in the shape `GET /api/path` gives an action. It is `null` while the try runs. `line_on` says whether the line is on by now.

Each station has `said`, what became of the tried issues at it, and `got_through`, how many passed it. The step where a person decides is never reached in a try. Each issue has `steps`, one for each step of the line with its state in `words`. While it is worked on, `doing` is what its step says it is doing and `step_since` when that step began. Once it ended, `did` is what the step that made the change says it did, `why` the reason it was stopped or failed, and `checked` the proof from the step that made the change, else from the step it ended at. For a change it is the sentence Sensei says about its check, when a test shows that the new code works. When the check only shows that the tests that were there still pass, `checked` is `null` and `unproven` has Sensei's sentence instead, so a page can show it as what Sensei is not sure of and not as proof.

Genba keeps what the steps of an ended issue said for the newest few issues, and not across a restart. An ended issue of the try whose steps Genba does not hold is read from Sensei before this is answered, so a try opened a day later says the same as when it ended. That is five reads at most, once. When Sensei cannot be read, the answer has what Genba knows: how each issue ended, with `did`, `checked` and `unproven` null.

While the try works:

```
GET /api/tries/b4d04f2e-1094-4fbf-b649-798ac4e730b8
```

```json
{
  "id": "b4d04f2e-1094-4fbf-b649-798ac4e730b8",
  "line": "issues-to-pull-requests",
  "line_name": "Issues to pull requests",
  "started_at": "2026-12-06T01:56:32.769Z",
  "done": false,
  "estimate": {"items": 1, "at_most_usd": 4, "about_usd": null, "sentence": "At most $4 for 1 issue: Sensei stops each at $4."},
  "cost_usd": 0,
  "seconds": 0,
  "source": {"kind": "github", "text": "GitHub Issues", "label": "genba", "waiting": null},
  "stations": [
    {
      "id": "triage",
      "name": "Triage",
      "kind": "agent",
      "lamp": "working",
      "on": 1,
      "items": [
        {
          "id": "00000000-0000-4000-8000-000000000003",
          "line": "issues-to-pull-requests",
          "ref": "#471",
          "title": "Discount rounds wrong on invoice totals",
          "state": "working",
          "station": "triage",
          "since": "2026-12-06T01:56:33.772Z",
          "cost_usd": 0,
          "try": true,
          "started_at": "2026-12-06T01:56:32.772Z",
          "finished_at": null
        }
      ],
      "waits_for": null,
      "said": "1 here",
      "got_through": 0
    },
    {"id": "build", "name": "Build", "kind": "repo", "lamp": "idle", "on": 0, "items": [], "waits_for": null, "said": "none yet", "got_through": 0},
    {"id": "review", "name": "Review", "kind": "person", "lamp": "idle", "on": 0, "items": [], "waits_for": null, "said": "not asked in a try", "got_through": 0}
  ],
  "items": [
    {
      "number": 471,
      "item_id": "00000000-0000-4000-8000-000000000003",
      "ref": "#471",
      "title": "Discount rounds wrong on invoice totals",
      "station": "triage",
      "change": null,
      "checked": null,
      "unproven": null,
      "doing": "Reading the issue",
      "step_since": "2026-12-06T01:56:34.772Z",
      "did": null,
      "why": null,
      "result": "working",
      "sentence": "Triage is working on it.",
      "steps": [
        {"id": "triage", "name": "Triage", "kind": "agent", "state": "working", "seconds": null, "words": "working"},
        {"id": "build", "name": "Build", "kind": "repo", "state": "ahead", "seconds": null, "words": "ahead"},
        {"id": "review", "name": "Review", "kind": "person", "state": "ahead", "seconds": null, "words": "not asked in a try"}
      ]
    }
  ],
  "summary": "1 still being worked on. Nothing was opened or changed.",
  "from_here": "What an issue costs is known once one has finished.",
  "headline": "Sensei is trying Issues to pull requests on 1 issue.",
  "means": "Nothing changes on GitHub during a try. This page updates by itself.",
  "did_not": null,
  "usual": "A try usually takes a few minutes for each issue.",
  "next": null,
  "line_on": false
}
```

When it is done. `result` of an item is `working`, `would_open`, `stopped`, `failed` or `cancelled`:

```
GET /api/tries/b4d04f2e-1094-4fbf-b649-798ac4e730b8
```

```json
{
  "id": "b4d04f2e-1094-4fbf-b649-798ac4e730b8",
  "line": "issues-to-pull-requests",
  "line_name": "Issues to pull requests",
  "started_at": "2026-12-06T01:56:32.769Z",
  "done": true,
  "estimate": {"items": 2, "at_most_usd": 8, "about_usd": null, "sentence": "At most $8 for 2 issues: Sensei stops each at $4."},
  "cost_usd": 0.79,
  "seconds": 39,
  "source": {"kind": "github", "text": "GitHub Issues", "label": "genba", "waiting": null},
  "stations": [
    {"id": "triage", "name": "Triage", "kind": "agent", "lamp": "idle", "on": 0, "items": [], "waits_for": null, "said": "1 of 2 done, 1 stopped", "got_through": 1},
    {"id": "build", "name": "Build", "kind": "repo", "lamp": "idle", "on": 0, "items": [], "waits_for": null, "said": "1 of 2 done", "got_through": 1},
    {"id": "review", "name": "Review", "kind": "person", "lamp": "idle", "on": 0, "items": [], "waits_for": null, "said": "not asked in a try", "got_through": 0}
  ],
  "items": [
    {
      "number": 471,
      "item_id": "00000000-0000-4000-8000-000000000003",
      "ref": "#471",
      "title": "Discount rounds wrong on invoice totals",
      "station": "review",
      "change": {
        "files": [
          {"path": "src/lib/dates.ts", "added": 33, "removed": 3},
          {"path": "src/lib/dates.test.ts", "added": 8, "removed": 6}
        ],
        "total_files": 2,
        "added": 41,
        "removed": 9,
        "branch": null
      },
      "checked": "222 existing tests pass. 1 new test passes, and fails without the change.",
      "unproven": null,
      "doing": null,
      "step_since": null,
      "did": "Changed the one place the issue names, and added a test for it.",
      "why": null,
      "steps": [
        {"id": "triage", "name": "Triage", "kind": "agent", "state": "passed", "seconds": 4, "words": "done"},
        {"id": "build", "name": "Build", "kind": "repo", "state": "passed", "seconds": 15, "words": "done"},
        {"id": "review", "name": "Review", "kind": "person", "state": "ahead", "seconds": null, "words": "not asked in a try"}
      ],
      "result": "would_open",
      "sentence": "Sensei made the change in 2 files. For real, it would open a pull request."
    },
    {
      "number": 472,
      "item_id": "00000000-0000-4000-8000-000000000004",
      "ref": "#472",
      "title": "Export misses the last row",
      "station": "triage",
      "change": null,
      "checked": null,
      "unproven": null,
      "doing": null,
      "step_since": null,
      "did": null,
      "why": "The issue does not say what the right total is.",
      "steps": [
        {"id": "triage", "name": "Triage", "kind": "agent", "state": "sent_back", "seconds": null, "words": "stopped here"},
        {"id": "build", "name": "Build", "kind": "repo", "state": "skipped", "seconds": null, "words": "skipped"},
        {"id": "review", "name": "Review", "kind": "person", "state": "skipped", "seconds": null, "words": "not asked in a try"}
      ],
      "result": "stopped",
      "sentence": "Triage stopped it."
    }
  ],
  "summary": "1 of 2 would open a pull request. 1 stopped by a step. Nothing was opened or changed.",
  "from_here": "An issue of this line costs about $0.40.",
  "headline": "It worked on 1 of 2 issues.",
  "means": "For 1, Sensei made a change that passed the line's checks. 1 was stopped by a step of the line. Its card says why.",
  "did_not": "Nothing changed on GitHub. No pull request was opened and the issues are as they were. A try is a rehearsal.",
  "usual": null,
  "next": {
    "label": "Turn the line on",
    "does": "From then on Sensei works for real on each issue you give it, and asks you before it opens a pull request.",
    "do": "turn_on",
    "to": {"page": "setup", "line": "issues-to-pull-requests"},
    "needs": "change"
  },
  "line_on": false
}
```

### GET /api/work

Everything that ran, across the lines, newest first: the lines' own work and the issues of tries. It is the page `work`. Takes `limit` and `cursor`, and four ways to narrow it: `line`, the id of a line, `ended`, one of `going`, `finished`, `stopped`, `failed` and `cancelled`, `q`, the number of an issue or words of its title or of its line's name, and `tries=true` for the issues of tries only. Any other `ended` is refused with 400 `bad_ended`.

Each row has the issue as a list shows it in `item`, and `words`, what became of it in a few words. A row of a try has `try_id` and its words begin with `A try:`. `why` is the reason it was stopped or failed, and `pull` its pull request with what became of that. `at` is when it ended, or when it began while it has not.

`total` is how many fit what was asked for and `everything` how many Genba holds in all. `lines` is the lines to filter by. `empty` says why the list is empty in one sentence, and is `null` when it is not. Built from what Genba keeps: it asks Sensei nothing.

```
GET /api/work?ended=stopped&limit=1
```

```json
{
  "items": [
    {
      "item": {
        "id": "00000000-0000-4000-8000-000000000115",
        "line": "bugs-reproduced-first",
        "ref": "#430",
        "title": "Archive action has no way back",
        "state": "sent_back",
        "station": "reproduce",
        "since": "2026-12-06T01:09:27.170Z",
        "cost_usd": 0.13,
        "try": false,
        "started_at": "2026-12-06T01:08:40.870Z",
        "finished_at": "2026-12-06T01:09:27.170Z"
      },
      "line_name": "Bugs, reproduced first",
      "ended": "stopped",
      "result": "stopped",
      "words": "Stopped at Reproduce",
      "why": "It is two pieces of work, not one.",
      "pull": null,
      "try_id": null,
      "at": "2026-12-06T01:09:27.170Z"
    }
  ],
  "next": "1",
  "total": 12,
  "lines": [
    {"id": "bugs-reproduced-first", "name": "Bugs, reproduced first"},
    {"id": "dependency-updates", "name": "Dependency updates"},
    {"id": "fix-failing-checks", "name": "Fix failing checks"},
    {"id": "issues-to-prs", "name": "Issues to pull requests"}
  ],
  "everything": 103,
  "empty": null
}
```

The issue of a try, while the try runs:

```
GET /api/work?tries=true&limit=1
```

```json
{
  "items": [
    {
      "item": {
        "id": "00000000-0000-4000-8000-000000000134",
        "line": "issues-to-prs",
        "ref": "#433",
        "title": "Sign-out leaves the tab open",
        "state": "waiting_to_start",
        "station": "triage",
        "since": "2026-12-06T03:52:53.773Z",
        "cost_usd": 0,
        "try": true,
        "started_at": "2026-12-06T03:52:53.773Z",
        "finished_at": null
      },
      "line_name": "Issues to pull requests",
      "ended": "going",
      "result": "working",
      "words": "A try: waits to start",
      "why": null,
      "pull": null,
      "try_id": "5acc2dca-3318-442a-b965-c7fc3556b9da",
      "at": "2026-12-06T03:52:53.773Z"
    }
  ],
  "next": null,
  "total": 1,
  "lines": [
    {"id": "bugs-reproduced-first", "name": "Bugs, reproduced first"},
    {"id": "dependency-updates", "name": "Dependency updates"},
    {"id": "fix-failing-checks", "name": "Fix failing checks"},
    {"id": "issues-to-prs", "name": "Issues to pull requests"}
  ],
  "everything": 104,
  "empty": null
}
```

### POST /api/stop-all

Pauses every line. Genba reads the rules and schedules from Sensei itself, so a line it has no file for is paused too. `could_not` lists each line that could not be paused, with the reason. No body.

```
POST /api/stop-all
```

```json
{
  "ok": true,
  "sentence": "1 line was paused. The 1 issue being worked on finishes.",
  "paused": [{"line": "issues-to-pull-requests", "name": "Issues to pull requests"}],
  "could_not": [],
  "still_working": 1
}
```

## Items

### GET /api/items

The items of every line, newest first. Takes `limit` and `cursor`, `line`, `state`, `station`, `q` and `tries=1`, as the items of one line do.

```
GET /api/items?state=needs_person&limit=1
```

```json
{
  "items": [
    {
      "id": "00000000-0000-4000-8000-000000000008",
      "line": "issues-to-pull-requests",
      "ref": "#483",
      "title": "Timezone on due dates",
      "state": "needs_person",
      "station": "review",
      "since": "2026-12-04T10:05:53.300Z",
      "cost_usd": 0.64,
      "try": false,
      "started_at": "2026-12-04T10:04:00.000Z",
      "finished_at": null
    }
  ],
  "next": "1",
  "total": 2
}
```

### GET /api/items/:id

One item. `stations` has one entry for each station of the line, in order. A station's `evidence` is what it checked and `not_sure` what it is not sure of. For a station that changed the repository these come from the check Sensei made of the change: its sentence is the first of `evidence` when a test shows that the new code works, and the first of `not_sure` when the tests that were there pass and nothing checks the new code. When the check did not hold, `why` says so with Sensei's sentence, and so does the `why` of the question a person is asked. `question` is set while the item waits for a person, and each of its `choices` says what it does in `does`. `can` says which actions the item takes now.

`headline` says where the item stands in one sentence, `means` what that means, and `after` what happens next or what is left to do (`null` when nothing is). They are written for whoever asks: someone who may only see is not told they can answer. `try_id` is the try an item of a try belongs to, and `null` for the line's own work. `station` is the step the item is at. For an item that is worked on between two steps it is the next one, so the sentence and the list of stations agree. The examples below that are about merging leave these four out.

Sensei shows a run as waiting for a moment after its question was answered. Genba reads the steps, and when none of them waits the item's `state` is `working` and its `question` is `null`, so it is not asked about a second time. After a no the headline is then "A person said no. Sensei is stopping it." until Sensei has ended the run. A step of a cancelled item has the state `cancelled`, also while Sensei still shows that step as running.

`merge` is the merge of the item's pull request, on a line that may merge and on any item an allowance was made for. `null` otherwise. `revert` says whether a merged change was reverted, and is `null` for an item whose pull request is not merged. Both are shown below, after the item that came out.

`waits_for` says who a waiting item waits for: `you` is true when it is you, `name` is the word for whoever else it is, and `sentence` with `asked_at` say that its question was handed on and when. `can.ask` is true when the question can be handed to someone else, and false on a Sensei without that. An item handed to someone else can still be answered here.

An item that waits for a person:

```
GET /api/items/00000000-0000-4000-8000-000000000006
```

```json
{
  "id": "00000000-0000-4000-8000-000000000006",
  "line": "issues-to-pull-requests",
  "ref": "#481",
  "title": "Discount rounds wrong on invoice totals",
  "state": "needs_person",
  "station": "review",
  "since": "2026-12-04T10:05:53.300Z",
  "cost_usd": 0.64,
  "try": false,
  "started_at": "2026-12-04T10:04:00.000Z",
  "finished_at": null,
  "line_name": "Issues to pull requests",
  "sentence": "It waits for you at Review.",
  "headline": "It is waiting for you.",
  "means": "Sensei made a change and stopped before opening anything. It asks first.",
  "after": "Nothing happens until you answer.",
  "try_id": null,
  "source": {"kind": "github", "text": "Issue #481", "url": "https://github.com/acme/app/issues/481"},
  "stations": [
    {
      "id": "triage",
      "name": "Triage",
      "kind": "agent",
      "state": "passed",
      "run_id": "00000000-0000-4000-8000-000000000009",
      "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-000000000009",
      "started_at": "2026-12-04T10:04:02.000Z",
      "finished_at": "2026-12-04T10:04:22.000Z",
      "seconds": 20,
      "cost_usd": 0.04,
      "tries": 1,
      "doing": null,
      "progress": null,
      "summary": null,
      "evidence": [],
      "not_sure": [],
      "why": null
    },
    {
      "id": "build",
      "name": "Build",
      "kind": "repo",
      "state": "passed",
      "run_id": "00000000-0000-4000-8000-00000000000c",
      "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-00000000000c",
      "started_at": "2026-12-04T10:04:23.300Z",
      "finished_at": null,
      "seconds": 90,
      "cost_usd": 0.6,
      "tries": 1,
      "doing": null,
      "progress": null,
      "summary": "Made the change.",
      "evidence": [],
      "not_sure": [],
      "why": null
    },
    {
      "id": "review",
      "name": "Review",
      "kind": "person",
      "state": "asks",
      "run_id": null,
      "on_sensei": null,
      "started_at": "2026-12-04T10:05:53.300Z",
      "finished_at": null,
      "seconds": null,
      "cost_usd": null,
      "tries": 0,
      "doing": null,
      "progress": null,
      "summary": null,
      "evidence": [],
      "not_sure": [],
      "why": null
    }
  ],
  "question": {
    "kind": "approval",
    "text": "Open the pull request?",
    "why": null,
    "action": null,
    "station": "review",
    "since": "2026-12-04T10:05:53.300Z",
    "choices": [
      {"decision": "approve", "label": "Open it", "key": "A", "needs_text": false, "does": "Sensei opens a pull request on GitHub with this change."},
      {"decision": "correct", "label": "Say what to change", "key": "C", "needs_text": true, "does": "Sensei works on it again with your words, then asks you again."},
      {"decision": "reject", "label": "Do not open it", "key": "R", "needs_text": false, "does": "The change is dropped and nothing is opened. The issue stays as it is."}
    ]
  },
  "change": {
    "files": [
      {"path": "src/orders/total.ts", "added": 4, "removed": 1},
      {"path": "src/orders/total.test.ts", "added": 12, "removed": 0}
    ],
    "total_files": 2,
    "added": 16,
    "removed": 1,
    "branch": null
  },
  "pull_request": null,
  "outcome": null,
  "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-000000000006",
  "worked_s": 110,
  "waited_s": 132,
  "read_at": "2026-12-04T10:08:05.000Z",
  "waits_for": {"you": true, "name": null, "asked_at": null, "sentence": null},
  "can": {"answer": true, "ask": true, "say": false, "cancel": true, "say_outcome": false},
  "merge": null,
  "revert": null
}
```

An item that came out. `pull_request.state` is `open`, `merged`, `closed`, `missing` or `not_known`. `checks` is `none`, `pending`, `passed`, `failing`, `failed` or `not_known`. A word Genba does not know in either is given as `not_known`. `fate` is the two read together (`open`, `checks_failing`, `merged`, `closed`, `missing`, `not_known`), `word` says it beside its picture, and `read_at` is when Sensei last read the pull request from GitHub. `draft` is `true` for a pull request that opened as a draft and is not merged or closed: GitHub merges no draft, so the page then says "It opened draft pull request #485." and "What is left is yours: read it, press Ready for review on GitHub, then merge it. The issue closes then." It is `null` when Genba has not read how the pull request opened, and where its merge is offered in Genba, since Sensei marks it ready then. Genba reads it from the step that opened the pull request. Sensei does not say whether a person marked it ready since:

```
GET /api/items/00000000-0000-4000-8000-000000000006
```

```json
{
  "id": "00000000-0000-4000-8000-000000000006",
  "line": "issues-to-pull-requests",
  "ref": "#481",
  "title": "Discount rounds wrong on invoice totals",
  "state": "out",
  "station": "review",
  "since": "2026-12-04T10:08:06.800Z",
  "cost_usd": 0.64,
  "try": false,
  "started_at": "2026-12-04T10:04:00.000Z",
  "finished_at": "2026-12-04T10:08:06.800Z",
  "line_name": "Issues to pull requests",
  "sentence": "A pull request was opened for it.",
  "headline": "It opened pull request #485.",
  "means": "The pull request is open on GitHub.",
  "after": "What is left is yours: read it and merge it on GitHub. The issue closes then.",
  "try_id": null,
  "source": {"kind": "github", "text": "Issue #481", "url": "https://github.com/acme/app/issues/481"},
  "stations": [
    {
      "id": "triage",
      "name": "Triage",
      "kind": "agent",
      "state": "passed",
      "run_id": "00000000-0000-4000-8000-000000000009",
      "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-000000000009",
      "started_at": "2026-12-04T10:04:02.000Z",
      "finished_at": "2026-12-04T10:04:22.000Z",
      "seconds": 20,
      "cost_usd": 0.04,
      "tries": 1,
      "doing": null,
      "progress": null,
      "summary": null,
      "evidence": [],
      "not_sure": [],
      "why": null
    },
    {
      "id": "build",
      "name": "Build",
      "kind": "repo",
      "state": "passed",
      "run_id": "00000000-0000-4000-8000-00000000000c",
      "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-00000000000c",
      "started_at": "2026-12-04T10:04:23.300Z",
      "finished_at": "2026-12-04T10:08:06.500Z",
      "seconds": 90,
      "cost_usd": 0.6,
      "tries": 1,
      "doing": null,
      "progress": null,
      "summary": "Made the change.",
      "evidence": [],
      "not_sure": [],
      "why": null
    },
    {
      "id": "review",
      "name": "Review",
      "kind": "person",
      "state": "passed",
      "run_id": null,
      "on_sensei": null,
      "started_at": null,
      "finished_at": "2026-12-04T10:08:06.500Z",
      "seconds": null,
      "cost_usd": null,
      "tries": 0,
      "doing": null,
      "progress": null,
      "summary": null,
      "evidence": [],
      "not_sure": [],
      "why": null
    }
  ],
  "question": null,
  "change": {
    "files": [
      {"path": "src/orders/total.ts", "added": 4, "removed": 1},
      {"path": "src/orders/total.test.ts", "added": 12, "removed": 0}
    ],
    "total_files": 2,
    "added": 16,
    "removed": 1,
    "branch": "sensei/0000000c"
  },
  "pull_request": {
    "url": "https://github.com/acme/app/pull/485",
    "number": 485,
    "state": "open",
    "checks": "passed",
    "fate": "open",
    "word": "Open",
    "merged_at": null,
    "closed_at": null,
    "read_at": "2026-12-04T10:08:15.000Z",
    "sentence": "The pull request is open.",
    "draft": false
  },
  "outcome": null,
  "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-000000000006",
  "worked_s": 110,
  "waited_s": 132,
  "read_at": "2026-12-04T10:08:15.000Z",
  "waits_for": null,
  "can": {"answer": false, "ask": false, "say": false, "cancel": false, "say_outcome": false},
  "merge": null,
  "revert": null
}
```

An item that works:

```
GET /api/items/00000000-0000-4000-8000-000000000006
```

```json
{
  "id": "00000000-0000-4000-8000-000000000006",
  "line": "issues-to-pull-requests",
  "ref": "#481",
  "title": "Discount rounds wrong on invoice totals",
  "state": "working",
  "station": "triage",
  "since": "2026-12-04T10:04:01.000Z",
  "cost_usd": 0,
  "try": false,
  "started_at": "2026-12-04T10:04:00.000Z",
  "finished_at": null,
  "line_name": "Issues to pull requests",
  "sentence": "Triage is working on it.",
  "headline": "Sensei is working on it, at Triage.",
  "means": "There is nothing to do. This page updates by itself.",
  "after": "When the change is ready it waits for a person here, before any pull request is opened.",
  "try_id": null,
  "source": {"kind": "github", "text": "Issue #481", "url": "https://github.com/acme/app/issues/481"},
  "stations": [
    {
      "id": "triage",
      "name": "Triage",
      "kind": "agent",
      "state": "working",
      "run_id": "00000000-0000-4000-8000-000000000009",
      "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-000000000009",
      "started_at": "2026-12-04T10:04:02.000Z",
      "finished_at": null,
      "seconds": null,
      "cost_usd": null,
      "tries": 1,
      "doing": "Reading the issue",
      "progress": null,
      "summary": null,
      "evidence": [],
      "not_sure": [],
      "why": null
    },
    {
      "id": "build",
      "name": "Build",
      "kind": "repo",
      "state": "ahead",
      "run_id": null,
      "on_sensei": null,
      "started_at": null,
      "finished_at": null,
      "seconds": null,
      "cost_usd": null,
      "tries": 0,
      "doing": null,
      "progress": null,
      "summary": null,
      "evidence": [],
      "not_sure": [],
      "why": null
    },
    {
      "id": "review",
      "name": "Review",
      "kind": "person",
      "state": "ahead",
      "run_id": null,
      "on_sensei": null,
      "started_at": null,
      "finished_at": null,
      "seconds": null,
      "cost_usd": null,
      "tries": 0,
      "doing": null,
      "progress": null,
      "summary": null,
      "evidence": [],
      "not_sure": [],
      "why": null
    }
  ],
  "question": null,
  "change": null,
  "pull_request": null,
  "outcome": null,
  "on_sensei": "https://sensei.demo.invalid/sensei/runs/00000000-0000-4000-8000-000000000006",
  "worked_s": 0,
  "waited_s": 0,
  "read_at": "2026-12-04T10:04:05.000Z",
  "waits_for": null,
  "can": {"answer": false, "ask": false, "say": true, "cancel": true, "say_outcome": false},
  "merge": null,
  "revert": null
}
```

`pull_request` of an item whose pull request was merged, of one that was closed without merging, and of one whose checks fail (from the demo):

```json
{
  "url": "https://github.com/acme/app/pull/417",
  "number": 417,
  "state": "merged",
  "checks": "passed",
  "fate": "merged",
  "word": "Merged",
  "merged_at": "2026-12-04T17:23:00.979Z",
  "closed_at": null,
  "read_at": "2026-12-04T18:18:34.594Z",
  "sentence": "The pull request was merged.",
  "draft": false
}
```

```json
{
  "url": "https://github.com/acme/app/pull/348",
  "number": 348,
  "state": "closed",
  "checks": "passed",
  "fate": "closed",
  "word": "Closed without merging",
  "merged_at": null,
  "closed_at": "2026-12-02T04:04:45.218Z",
  "read_at": "2026-12-04T16:06:34.594Z",
  "sentence": "The pull request was closed without merging.",
  "draft": false
}
```

```json
{
  "url": "https://github.com/acme/app/pull/378",
  "number": 378,
  "state": "open",
  "checks": "failing",
  "fate": "checks_failing",
  "word": "Checks failing",
  "merged_at": null,
  "closed_at": null,
  "read_at": "2026-12-04T16:06:34.594Z",
  "sentence": "The pull request is open and its checks fail.",
  "draft": false
}
```


### The merge of an item

On a line that may merge, an item with a pull request carries `merge`. `state` is `none` (nobody allowed it), `waiting`, `merged`, `refused`, `lapsed`, `taken_back` (the allowance was, before GitHub merged), or `not_known` when Sensei says a word this Genba does not know. `word` goes beside its picture. `will` is what allowing does, as short lines, and is empty for someone who cannot allow it. `can.allow` and `can.take_back` say what this person can do now. `not_possible` says why nobody can allow it here, and `for_other` who can when this person cannot.

`ends_at` is when a waiting allowance ends, 24 hours after `allowed_at`, and `null` in every other state.

`because` is Sensei's code for why an allowance lapsed or was refused: `expired`, `head_moved`, `sensei_pushed`, `closed`, `base_changed`, `repository`, `person` or `github`. It is `null` in every other state, and on a Sensei that sends no code. `sentence` is written from it, never from Sensei's words.

`why` holds other people's words where they say what the sentence cannot: GitHub's when it refused, and Sensei's when an allowance lapsed and it gave no code. One line, cut to 160 characters. `why_whole` is all of it (2,000 characters at most) when `why` was cut, and `null` when it was not.

`commit` is a commit by its first seven letters: the one a waiting or merged allowance was for, and `null` otherwise. `pull.base`, `pull.draft` and `now` are `null` here. They are read from Sensei for one card, with `GET /api/items/:id/merge`.

```json
{
  "merge": {
    "of": "change",
    "pull": {
      "url": "https://github.com/acme/app/pull/43",
      "number": 43,
      "branch": "sensei/0000000b",
      "base": null,
      "draft": null,
      "checks": "pending",
      "checks_words": "Its checks are running."
    },
    "state": "refused",
    "word": "GitHub refused",
    "sentence": "GitHub would not merge it.",
    "allowed_by": "Ana Lima",
    "by_you": true,
    "allowed_at": "2026-12-04T10:16:41.000Z",
    "ends_at": null,
    "merged_at": null,
    "because": "github",
    "why": "Review required: at least 1 approving review is needed.",
    "why_whole": null,
    "commit": null,
    "now": null,
    "will": [
      "GitHub merges it once its checks pass.",
      "The allowance is for this commit and ends in 24 hours.",
      "Your name is written in the merge commit."
    ],
    "can": {
      "allow": true,
      "take_back": false
    },
    "not_possible": null
  }
}
```

One that lapsed after a new commit:

```json
{"merge": {"state": "lapsed", "word": "Lapsed", "because": "head_moved", "sentence": "The pull request got a new commit, so the allowance ended. Look at the new commit, then allow the merge again.", "why": null, "...": "the rest as above"}}
```

Once Sensei speaks of the pull request that reverts the change, `merge` goes on saying who allowed the change where this Genba saw it, and is `null` where it did not (a Genba opened later).

An item whose change was merged carries `revert`. `state` is `none` (it stands), `proposed` (a pull request that reverts it is open, and `merge` inside is the merge of that one) or `done`. `asked_by` is the name of whoever asked through Sensei, and `null` when Sensei only saw it on GitHub. `can.ask` is true when this person can ask Sensei to open the pull request that reverts it.

```json
{
  "revert": {
    "state": "done",
    "word": "Reverted",
    "sentence": "This change was reverted. Ana Lima asked for it through Sensei.",
    "pull": {
      "url": "https://github.com/acme/app/pull/49",
      "number": 49
    },
    "asked_by": "Ana Lima",
    "at": "2026-12-04T10:26:03.000Z",
    "merge": null,
    "can": {
      "ask": false
    },
    "not_possible": null
  }
}
```

### GET /api/items/:id/change

The text of the change, read from Sensei each time. Other people's text: show it as text.

```
GET /api/items/00000000-0000-4000-8000-000000000006/change
```

```json
{
  "patch": "diff --git a/src/orders/total.ts b/src/orders/total.ts\n--- a/src/orders/total.ts\n+++ b/src/orders/total.ts\n@@ -1,1 +1,4 @@\n-  // line 1 as it was\n+  / ...",
  "sentence": "This is the change as the step made it."
}
```

An item with no change:

```
GET /api/items/00000000-0000-4000-8000-000000000007/change
```

```json
{"patch": null, "sentence": "This issue has no change to show."}
```

### POST /api/items/:id/answer

Send `{"decision": "approve"}`, `{"decision": "reject"}`, or `{"decision": "correct", "text": "<what to change>"}`.

```
POST /api/items/00000000-0000-4000-8000-000000000006/answer
{"decision": "approve"}
```

```json
{
  "ok": true,
  "item": {
    "id": "00000000-0000-4000-8000-000000000006",
    "line": "issues-to-pull-requests",
    "ref": "#481",
    "title": "Discount rounds wrong on invoice totals",
    "state": "needs_person",
    "station": "review",
    "since": "2026-12-04T10:05:53.300Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:04:00.000Z",
    "finished_at": null
  },
  "sentence": "Sensei is pushing the change."
}
```

```
POST /api/items/00000000-0000-4000-8000-000000000008/answer
{"decision": "correct", "text": "Round half up, as the ledger does."}
```

```json
{
  "ok": true,
  "item": {
    "id": "00000000-0000-4000-8000-000000000008",
    "line": "issues-to-pull-requests",
    "ref": "#483",
    "title": "Timezone on due dates",
    "state": "needs_person",
    "station": "review",
    "since": "2026-12-04T10:05:53.300Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:04:00.000Z",
    "finished_at": null
  },
  "sentence": "The step works on it again with what you said."
}
```

### GET /api/items/:id/ask

Who can be asked about an item that waits for a person, and who it waits for now. Genba reads the people from Sensei when this is asked for, so the list is fresh when the dialog opens. People who cannot answer items are left out, and `cannot_answer` says how many. On a server, people an admin set to see only here are left out too, and `see_only` says how many. There is never an address in it: a person with no name on Sensei has a `name` of `null` and a `label` to show. `mark` is a short piece of the id, set only where two people would read the same. `truncated` is true when the account has more people than Sensei lists. `handed` is how often this wait was handed on, and `left` how often it still can be.

```
GET /api/items/00000000-0000-4000-8000-000000000008/ask
```

```json
{
  "item": {
    "id": "00000000-0000-4000-8000-000000000008",
    "line": "issues-to-pull-requests",
    "ref": "#483",
    "title": "Timezone on due dates",
    "state": "needs_person",
    "station": "review",
    "since": "2026-12-04T10:05:53.300Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:04:00.000Z",
    "finished_at": null
  },
  "people": [
    {
      "id": "00000000-0000-4000-8000-00000000a11a",
      "name": "Ana Lima",
      "label": "Ana Lima",
      "mark": null,
      "you": true,
      "asked_now": true
    },
    {
      "id": "00000000-0000-4000-8000-000000000002",
      "name": "Dara Okafor",
      "label": "Dara Okafor",
      "mark": null,
      "you": false,
      "asked_now": false
    },
    {
      "id": "00000000-0000-4000-8000-000000000003",
      "name": "Sam Reed",
      "label": "Sam Reed",
      "mark": null,
      "you": false,
      "asked_now": false
    }
  ],
  "truncated": false,
  "cannot_answer": 1,
  "see_only": 0,
  "waits_for": {"you": true, "name": null, "asked_at": null, "sentence": null},
  "handed": 0,
  "left": 5,
  "sentence": "It waits for you now."
}
```

On a Sensei that cannot do this:

```json
{
  "error": {
    "code": "no_ask",
    "sentence": "This Sensei cannot hand a question that waits to someone else yet."
  }
}
```

The status is 409. The pages do not ask: `can.ask` and `can_ask` are false there.

### POST /api/items/:id/ask

Hands the item's question to someone else. Send `{"person": "<id>"}` with an id from the list above, and a `note` of at most 500 characters when there is one. The note goes to Sensei and is kept nowhere here. Sensei tells the person the way it tells anyone that an item waits, when it does: Genba says the person was asked, and nothing about how they are told.

```
POST /api/items/00000000-0000-4000-8000-000000000008/ask
{"person": "00000000-0000-4000-8000-000000000002", "note": "You wrote the ledger. Is half up right here?"}
```

```json
{
  "ok": true,
  "item": {
    "id": "00000000-0000-4000-8000-000000000008",
    "line": "issues-to-pull-requests",
    "ref": "#483",
    "title": "Timezone on due dates",
    "state": "needs_person",
    "station": "review",
    "since": "2026-12-04T10:05:53.300Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:04:00.000Z",
    "finished_at": null
  },
  "sentence": "Dara Okafor was asked.",
  "waits_for": {
    "you": false,
    "name": "Dara Okafor",
    "asked_at": "2026-12-04T10:07:20.000Z",
    "sentence": "Dara Okafor was asked"
  }
}
```

Each refusal has its own code and sentence. Those that begin with `sensei_` are what Sensei said, with status 502.

| Code | Status | Sentence |
| --- | --- | --- |
| `no_ask` | 409 | This Sensei cannot hand a question that waits to someone else yet. |
| `not_waiting` | 409 | This item is not waiting for an answer any more. Or, when Sensei is the one that said so: This item is not waiting for an answer now. If it only just began to wait, ask again in a moment. |
| `missing_person` | 400 | Pick who to ask. |
| `sees_only` | 409 | On a server: Sam Reed is set to see only here, so Genba does not ask them. An admin can put them back on the Team page. |
| `invalid_note` | 400 | The note is too long. Keep it to 500 characters. |
| `sensei_run_not_found` | 502 | Sensei does not have this item. |
| `sensei_person_not_found` | 502 | Sensei does not have this person any more. Pick someone else. |
| `sensei_person_cannot_answer` | 502 | This person cannot answer items on Sensei. Pick someone who can. |
| `sensei_asked_too_often` | 502 | This question was handed on five times. It must be answered now. |

When Sensei cannot be reached or fails, the refusal is the one every write gives, nothing is written down here, and asking again is safe: Sensei writes nothing when that person is already the one asked.

### POST /api/items/:id/say

Tells a working item something. Send `{"text": "<at most 4,000 characters>"}`.

```
POST /api/items/00000000-0000-4000-8000-000000000006/say
{"text": "Keep the name applyDiscount."}
```

```json
{"ok": true, "sentence": "The step reads it as soon as it can."}
```

### POST /api/items/:id/cancel

No body.

```
POST /api/items/00000000-0000-4000-8000-000000000008/cancel
```

```json
{
  "ok": true,
  "item": {
    "id": "00000000-0000-4000-8000-000000000008",
    "line": "issues-to-pull-requests",
    "ref": "#483",
    "title": "Timezone on due dates",
    "state": "cancelled",
    "station": "build",
    "since": "2026-12-04T10:08:20.000Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:04:00.000Z",
    "finished_at": "2026-12-04T10:08:20.000Z"
  },
  "sentence": "The work on it was cancelled."
}
```

### POST /api/items/:id/outcome

For a Sensei that cannot say what became of a pull request. Send `{"turned_out": "merged"}` or `{"turned_out": "closed"}`, and a `note` when there is one.

```
POST /api/items/00000000-0000-4000-8000-000000000006/outcome
{"turned_out": "merged"}
```

```json
{
  "ok": true,
  "item": {
    "id": "00000000-0000-4000-8000-000000000006",
    "line": "issues-to-pull-requests",
    "ref": "#481",
    "title": "Discount rounds wrong on invoice totals",
    "state": "out",
    "station": "review",
    "since": "2026-12-04T10:08:06.800Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:04:00.000Z",
    "finished_at": "2026-12-04T10:08:06.800Z"
  },
  "sentence": "Sensei was told how it turned out. It learns from that."
}
```

When Sensei knows already:

```
POST /api/items/00000000-0000-4000-8000-000000000006/outcome
{"turned_out": "merged"}
```

```json
{"error": {"code": "already_known", "sentence": "Sensei already knows what became of this pull request."}}
```

The status is 409.

### GET /api/items/:id/merge

What allowing the merge would allow at this moment. Genba reads it from Sensei, which asks GitHub, with the key of the person who asks. Nothing is written by it. A page asks it for the one card a person has open, never for a list. Add `?of=revert` for the pull request that reverts a merged change.

The answer is `merge` as the item carries it, with what was read: `pull.base` (the branch it goes into), `pull.draft`, `commit` (the first seven letters) and `now`. `now.can` is `yes`, `no` or `not_read`:

- `yes`: `now.sha` is the whole commit, to send back with `POST`, and `now.method` is how GitHub would merge it (`squash`, `merge` or `rebase`). `will` says the commit, and for `rebase` that no merge commit carries the name.
- `no`: Sensei says it cannot be allowed now. `now.code` is Sensei's code, `now.why` its sentence, and `can.allow` is false.
- `not_read`: Sensei or GitHub did not answer. `now.why` says so, `can.allow` is false, and the rest is what Genba last knew.

Sensei is asked only where this person could allow the merge as far as Genba knows. Otherwise `now` is `null` and the answer is the item's `merge` as it is: one that waits or is merged, one whose repository is not switched on. `merge` is `null` when there is no such pull request. What was read is kept for 15 seconds, for one item, one pull request and one person. Whether the repository allows auto-merge cannot be read: GitHub says that only at `POST`.

```
GET /api/items/00000000-0000-4000-8000-000000000003/merge
```

```json
{
  "merge": {
    "of": "change",
    "pull": {
      "url": "https://github.com/acme/app/pull/41",
      "number": 41,
      "branch": "sensei/00000005",
      "base": "main",
      "draft": false,
      "checks": "pending",
      "checks_words": "Its checks are running."
    },
    "state": "none",
    "word": "Not allowed yet",
    "sentence": "Nobody has allowed the merge yet.",
    "allowed_by": null,
    "by_you": false,
    "allowed_at": null,
    "ends_at": null,
    "merged_at": null,
    "because": null,
    "why": null,
    "why_whole": null,
    "commit": "0000005",
    "now": {
      "can": "yes",
      "code": null,
      "why": null,
      "sha": "000000568f0322cea21d5b2dc52f677384f389c7",
      "method": "squash",
      "read_at": "2026-12-04T10:16:41.000Z"
    },
    "will": [
      "GitHub merges it once its checks pass.",
      "The allowance is for commit 0000005 and ends in 24 hours.",
      "Your name is written in the merge commit."
    ],
    "can": {
      "allow": true,
      "take_back": false
    },
    "not_possible": null
  }
}
```

When it cannot be allowed now:

```json
{"merge": {"state": "none", "commit": null, "now": {"can": "no", "code": "conflicts", "why": "The pull request has conflicts with its base branch. Resolve them on GitHub, then allow the merge.", "sha": null, "method": null, "read_at": "2026-12-04T10:16:41.000Z"}, "will": [], "can": {"allow": false, "take_back": false}, "...": "the rest as above, with pull.base and pull.draft null"}}
```

Genba's own refusals:

| Status | Code | When |
| --- | --- | --- |
| 400 | `bad_request` | `of` is neither `change` nor `revert`. |
| 401 | `sign_in_again` | On a server: the person's own key is not there. The server's key is never used instead. |
| 403 | `level_too_low` | On a server: a person who only sees. A page does not ask for them. |
| 404 | `not_found` | Genba has no such item. |
| 409 | `no_merge` | Sensei does not have the route: it cannot merge. |

### POST /api/items/:id/merge

Allows the merge of the item's pull request. GitHub merges it once the rules of its branch are met, and at once when they are met already. The allowance is for one commit, and ends after 24 hours. It goes to Sensei with the key of the person who asks, so Sensei writes their name in the merge commit. `docs/merging.md` says the whole of it.

Send `sha`, the whole commit `GET /api/items/:id/merge` gave in `now.sha`: Sensei then allows nothing when the pull request got a new commit since. Without `sha` the allowance is for whatever the head is. Send `{"of": "revert"}` too to allow the pull request that reverts a merged change. The line must be set to `merge` for a change. A revert can be allowed on any line.

```
POST /api/items/00000000-0000-4000-8000-000000000003/merge
{"sha": "000000568f0322cea21d5b2dc52f677384f389c7"}
```

```json
{
  "ok": true,
  "item": {
    "id": "00000000-0000-4000-8000-000000000003",
    "line": "issues-to-prs",
    "ref": "#1",
    "title": "Issue 1",
    "state": "out",
    "station": "build",
    "since": "2026-12-04T10:01:53.600Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:00:00.000Z",
    "finished_at": "2026-12-04T10:01:53.600Z"
  },
  "sentence": "The merge is allowed. GitHub merges it once its checks pass.",
  "merge": {
    "of": "change",
    "pull": {
      "url": "https://github.com/acme/app/pull/41",
      "number": 41,
      "branch": "sensei/00000005",
      "base": null,
      "draft": null,
      "checks": "pending",
      "checks_words": "Its checks are running."
    },
    "state": "waiting",
    "word": "Waiting for its checks",
    "sentence": "You allowed the merge. GitHub merges it once its checks pass.",
    "allowed_by": "Ana Lima",
    "by_you": true,
    "allowed_at": "2026-12-04T10:16:41.000Z",
    "ends_at": "2026-12-05T10:16:41.000Z",
    "merged_at": null,
    "because": null,
    "why": null,
    "why_whole": null,
    "commit": "0000005",
    "now": null,
    "will": [],
    "can": {
      "allow": false,
      "take_back": true
    },
    "not_possible": null
  },
  "revert": null
}
```

`merge` and `revert` are the item's, as `GET /api/items/:id` gives them. Asking twice is safe: the second answer holds the same allowance, and its `sentence` names who allowed it.

```json
{"ok": true, "sentence": "Dara Okafor allowed this merge already. GitHub merges it once its checks pass.", "...": "the rest as above, with by_you false"}
```

The answer is 200 also when the merge did not end up waiting. Go by `merge.state`:

```json
{"ok": true, "sentence": "GitHub merged it at once: the branch's rules were met.", "merge": {"state": "merged", "word": "Merged", "sentence": "GitHub merged it. You allowed it.", "merged_at": "2026-12-04T10:20:07.000Z", "commit": "0000015", "...": "the rest as above"}}
```

```json
{"ok": true, "sentence": "GitHub would not merge it, so nothing is allowed. What it said is on the card.", "merge": {"state": "refused", "word": "GitHub refused", "because": "github", "sentence": "GitHub would not merge it.", "why": "Review required: at least 1 approving review is needed.", "can": {"allow": true, "take_back": false}, "...": "the rest as above"}}
```

When Sensei refuses, the answer is 409 with Sensei's code and a sentence a person can act on, and 502 for `github_did_not_answer`, `merging_unavailable` and `role_not_read`. The codes: `key_cannot_merge`, `role_cannot_merge`, `repository_does_not_allow_merging`, `no_pull_request`, `not_open`, `conflicts`, `connection_cannot_merge`, `branch_has_no_rules`, `merge_queue`, `auto_merge_is_off`, `head_moved`, `invalid_sha`, `github_did_not_answer`, `merging_unavailable`, `role_not_read`. `docs/merging.md` has the sentence of each.

```json
{"error": {"code": "head_moved", "sentence": "The pull request got a new commit since you looked at it, so nothing was allowed. Look at the new commit, then allow the merge."}}
```

After `head_moved`, read `GET /api/items/:id/merge` again: it has the new commit.

Genba's own refusals:

| Status | Code | When |
| --- | --- | --- |
| 400 | `bad_request` | `of` is neither `change` nor `revert`, or `sha` is not a whole commit (40 letters of hex, or 64). |
| 401 | `sign_in_again` | On a server: the person's own key is not there. The server's key is never used instead. |
| 404 | `not_found` | Genba has no such item. |
| 409 | `no_merge` | This Sensei cannot merge yet. |
| 409 | `line_may_not_merge` | The line is not set to `merge`. |
| 502 | `sensei_unclear` | Sensei answered without saying what became of it. Nothing is shown as allowed. |
| 502, 503 | `sensei_<code>`, `sensei_unreachable` | Sensei failed or did not answer. Genba does not know whether it took the allowance, shows nothing as allowed, and reads the item again. |

### DELETE /api/items/:id/merge

Takes the allowance back while it waits. Anyone who may allow a merge may take one back, also one somebody else allowed.

```
DELETE /api/items/00000000-0000-4000-8000-000000000003/merge
```

```json
{
  "ok": true,
  "item": {"id": "00000000-0000-4000-8000-000000000003", "line": "issues-to-prs", "ref": "#1", "title": "Issue 1", "state": "out", "station": "build", "since": "2026-12-04T10:01:53.600Z", "cost_usd": 0.64, "try": false, "started_at": "2026-12-04T10:00:00.000Z", "finished_at": "2026-12-04T10:01:53.600Z"},
  "sentence": "The allowance was taken back. GitHub does not merge it until a person allows it again.",
  "merge": {"of": "change", "state": "taken_back", "word": "Allowance taken back", "sentence": "You allowed the merge, and the allowance was taken back before GitHub merged it.", "can": {"allow": true, "take_back": false}, "...": "the rest as above"},
  "revert": null
}
```

When it no longer waits, the status is 409:

```json
{"error": {"code": "not_waiting", "sentence": "This merge is not waiting any more, so there is nothing to take back."}}
```

When GitHub did not answer Sensei, the status is 502 and the allowance still waits:

```json
{"error": {"code": "github_did_not_answer", "sentence": "GitHub did not answer Sensei, so the allowance still waits. Try again in a moment."}}
```

### POST /api/items/:id/revert

Asks Sensei to open the pull request that reverts a merged change. Nothing is reverted by it. That pull request is merged the same way: it shows in Needs you, it is read with `GET /api/items/:id/merge?of=revert`, and a person allows it with `POST /api/items/:id/merge` and `{"of": "revert"}`. Asking twice is safe: the second answer holds the pull request that is open already.

```
POST /api/items/00000000-0000-4000-8000-000000000013/revert
```

```json
{
  "ok": true,
  "item": {"id": "00000000-0000-4000-8000-000000000013", "line": "issues-to-prs", "ref": "#7", "title": "Issue 7", "state": "out", "station": "build", "since": "2026-12-04T10:18:39.600Z", "cost_usd": 0.64, "try": false, "started_at": "2026-12-04T10:16:46.000Z", "finished_at": "2026-12-04T10:18:39.600Z"},
  "sentence": "Pull request #47 reverts this change. It waits in Needs you for a person to allow its merge.",
  "merge": {"of": "change", "state": "merged", "...": "the item's own merge, as before"},
  "revert": {
    "state": "proposed",
    "word": "Revert open",
    "sentence": "Pull request #47 would revert this change. Ana Lima asked for it through Sensei.",
    "pull": {
      "url": "https://github.com/acme/app/pull/47",
      "number": 47
    },
    "asked_by": "Ana Lima",
    "at": "2026-12-04T10:20:12.000Z",
    "merge": {
      "of": "revert",
      "pull": {
        "url": "https://github.com/acme/app/pull/47",
        "number": 47,
        "branch": null,
        "base": null,
        "draft": null,
        "checks": "not_known",
        "checks_words": "Its checks show on GitHub."
      },
      "state": "none",
      "word": "Not allowed yet",
      "sentence": "Pull request #47 reverts the change.",
      "allowed_by": null,
      "by_you": false,
      "allowed_at": null,
      "ends_at": null,
      "merged_at": null,
      "because": null,
      "why": null,
      "why_whole": null,
      "commit": null,
      "now": null,
      "will": [
        "GitHub merges the pull request that reverts the change once its checks pass.",
        "The allowance is for this commit and ends in 24 hours.",
        "Your name is written in the merge commit."
      ],
      "can": {
        "allow": true,
        "take_back": false
      },
      "not_possible": null
    },
    "can": {
      "ask": false
    },
    "not_possible": null
  }
}
```

Sensei's refusals are answered 409 with its code: `key_cannot_merge`, `role_cannot_merge`, `repository_does_not_allow_merging`, `not_merged`, `already_reverted`, `connection_cannot_merge`, `revert_refused`. With `revert_refused` the error also carries `said`: what Sensei said of GitHub's answer, cut. `github_did_not_answer`, `merging_unavailable` and `role_not_read` are answered 502. Genba's own are those of `POST /api/items/:id/merge`, without `line_may_not_merge`: a change can be reverted whatever its line may do.

## Needs you

### GET /api/needs-you

Everything that waits for a person: items with a question and lines that stopped, oldest first, then offers to let a line do more, then items whose question was handed to someone else. Takes `limit` and `cursor`. `dots` is one mark for each station of the line.

An item says who it waits for in `waits_for`, and `can_ask` is true when its question can be handed to someone else. `for_you` and `for_others` split `total`: what waits for someone else stays in the list, since it can still be answered here, and is not counted in `needs_you` of the session and the floor. On a Sensei that does not say who you are, everything is for you.

A line that may merge adds a third kind, `merge`: an item whose pull request is open and whose merge nobody has allowed, or whose allowance was refused, lapsed or was taken back, and a pull request that reverts a change (`id` then starts with `revert:`). A merge in the list is as Genba holds it: no pull request is read from Sensei for a list, so `commit`, `pull.base`, `pull.draft` and `now` are `null` until `GET /api/items/:id/merge` is asked for the one that is open. One that is allowed and waits for its checks is not listed: it is on the item. They sort with the offers, oldest first. The `dots` of a merge are one `done` for each station and a last one for the merge: `asks`, or `stopped` when GitHub refused. What nobody can allow here (`merge.not_possible` says why) and what is not this person's to allow (`for_other`) comes last and is not counted.

```json
{
  "kind": "merge",
  "id": "merge:00000000-0000-4000-8000-000000000003",
  "line": "issues-to-prs",
  "line_name": "Issues to pull requests",
  "since": "2026-12-04T10:01:53.600Z",
  "sentence": "Pull request #41 was opened for #1. It waits for a person to allow its merge.",
  "dots": [
    "done",
    "done",
    "asks"
  ],
  "item": {
    "id": "00000000-0000-4000-8000-000000000003",
    "line": "issues-to-prs",
    "ref": "#1",
    "title": "Issue 1",
    "state": "out",
    "station": "build",
    "since": "2026-12-04T10:01:53.600Z",
    "cost_usd": 0.64,
    "try": false,
    "started_at": "2026-12-04T10:00:00.000Z",
    "finished_at": "2026-12-04T10:01:53.600Z"
  },
  "merge": {
    "of": "change",
    "pull": {
      "url": "https://github.com/acme/app/pull/41",
      "number": 41,
      "branch": "sensei/00000005",
      "base": null,
      "draft": null,
      "checks": "pending",
      "checks_words": "Its checks are running."
    },
    "state": "none",
    "word": "Not allowed yet",
    "sentence": "Nobody has allowed the merge yet.",
    "allowed_by": null,
    "by_you": false,
    "allowed_at": null,
    "ends_at": null,
    "merged_at": null,
    "because": null,
    "why": null,
    "why_whole": null,
    "commit": null,
    "now": null,
    "will": [
      "GitHub merges it once its checks pass.",
      "The allowance is for this commit and ends in 24 hours.",
      "Your name is written in the merge commit."
    ],
    "can": {
      "allow": true,
      "take_back": false
    },
    "not_possible": null
  }
}
```

```
GET /api/needs-you
```

```json
{
  "items": [
    {
      "kind": "item",
      "id": "00000000-0000-4000-8000-000000000008",
      "line": "issues-to-pull-requests",
      "line_name": "Issues to pull requests",
      "since": "2026-12-04T10:05:53.300Z",
      "sentence": "#483 waits for you at Review.",
      "dots": ["done", "done", "asks"],
      "item": {
        "id": "00000000-0000-4000-8000-000000000008",
        "line": "issues-to-pull-requests",
        "ref": "#483",
        "title": "Timezone on due dates",
        "state": "needs_person",
        "station": "review",
        "since": "2026-12-04T10:05:53.300Z",
        "cost_usd": 0.64,
        "try": false,
        "started_at": "2026-12-04T10:04:00.000Z",
        "finished_at": null
      },
      "question": {
        "kind": "approval",
        "text": "Open the pull request?",
        "why": null,
        "action": null,
        "station": "review",
        "since": "2026-12-04T10:05:53.300Z",
        "choices": [
          {"decision": "approve", "label": "Open it", "key": "A", "needs_text": false},
          {"decision": "correct", "label": "Say what to change", "key": "C", "needs_text": true},
          {"decision": "reject", "label": "Do not open it", "key": "R", "needs_text": false}
        ]
      },
      "waits_for": {"you": true, "name": null, "asked_at": null, "sentence": null},
      "can_ask": true
    },
    {
      "kind": "item",
      "id": "00000000-0000-4000-8000-000000000006",
      "line": "issues-to-pull-requests",
      "line_name": "Issues to pull requests",
      "since": "2026-12-04T10:05:53.300Z",
      "sentence": "#481 waits for you at Review.",
      "dots": ["done", "done", "asks"],
      "item": {
        "id": "00000000-0000-4000-8000-000000000006",
        "line": "issues-to-pull-requests",
        "ref": "#481",
        "title": "Discount rounds wrong on invoice totals",
        "state": "needs_person",
        "station": "review",
        "since": "2026-12-04T10:05:53.300Z",
        "cost_usd": 0.64,
        "try": false,
        "started_at": "2026-12-04T10:04:00.000Z",
        "finished_at": null
      },
      "question": {
        "kind": "approval",
        "text": "Open the pull request?",
        "why": null,
        "action": null,
        "station": "review",
        "since": "2026-12-04T10:05:53.300Z",
        "choices": [
          {"decision": "approve", "label": "Open it", "key": "A", "needs_text": false},
          {"decision": "correct", "label": "Say what to change", "key": "C", "needs_text": true},
          {"decision": "reject", "label": "Do not open it", "key": "R", "needs_text": false}
        ]
      },
      "waits_for": {"you": true, "name": null, "asked_at": null, "sentence": null},
      "can_ask": true
    }
  ],
  "next": null,
  "total": 2,
  "demo": false,
  "for_you": 2,
  "for_others": 0
}
```

An item whose question was handed to someone else differs in these fields:

```json
{
  "kind": "item",
  "id": "00000000-0000-4000-8000-000000000008",
  "sentence": "#483 waits for Dara Okafor at Review.",
  "waits_for": {
    "you": false,
    "name": "Dara Okafor",
    "asked_at": "2026-12-04T10:07:20.000Z",
    "sentence": "Dara Okafor was asked"
  },
  "can_ask": true
}
```

A line that stopped itself (`kind` of `line`, with `stopped`) and an offer (`kind` of `offer`), from the demo:

```json
[
  {
    "kind": "line",
    "id": "fix-failing-checks",
    "line": "fix-failing-checks",
    "line_name": "Fix failing checks",
    "since": "2026-12-04T18:18:34.594Z",
    "sentence": "This line stopped itself: Fix failed the same way three times. Look at the last issue, then resume the line.",
    "dots": [
      "idle",
      "stopped",
      "idle"
    ],
    "stopped": {
      "at": "2026-12-04T18:18:34.594Z",
      "station": "fix",
      "sentence": "Fix failed the same way three times.",
      "count": 3,
      "code": null,
      "late": false,
      "items": [
        {
          "id": "00000000-0000-4000-8000-0000000000ed",
          "ref": "#440"
        },
        {
          "id": "00000000-0000-4000-8000-0000000000df",
          "ref": "#431"
        },
        {
          "id": "00000000-0000-4000-8000-0000000000d0",
          "ref": "#424"
        }
      ]
    }
  },
  {
    "kind": "offer",
    "id": "bugs-reproduced-first-o1",
    "line": "bugs-reproduced-first",
    "line_name": "Bugs, reproduced first",
    "since": "2026-12-04T16:06:34.594Z",
    "sentence": "The last 21 issues finished without a correction. Let this line open a draft pull request without asking first?",
    "dots": [
      "idle",
      "working",
      "idle"
    ],
    "offer": {
      "id": "bugs-reproduced-first-o1",
      "line": "bugs-reproduced-first",
      "from": "asks",
      "to": "draft",
      "at": "2026-12-04T16:06:34.594Z",
      "sentence": "The last 21 issues finished without a correction. Let this line open a draft pull request without asking first?",
      "rule": "Offered after 20 issues in a row finished without a correction.",
      "numbers": {
        "in_a_row": 21,
        "looked_at": 21,
        "out": 21,
        "corrected": 0,
        "merged": 15,
        "closed": 0,
        "open": 6
      }
    }
  }
]
```

## Numbers

### GET /api/numbers

Takes `days` (7, 30 or 90, and 30 when left out) and `line` for one line only. `built_from` says how many items the numbers come from.

```
GET /api/numbers?days=7
```

```json
{
  "days": 7,
  "line": null,
  "lines": [{"id": "issues-to-pull-requests", "name": "Issues to pull requests"}],
  "out_each_day": [
    {"day": "2026-11-28", "out": 0, "merged": 0, "sent_back": 0, "stopped": 0},
    {"day": "2026-11-29", "out": 0, "merged": 0, "sent_back": 0, "stopped": 0},
    {"day": "2026-11-30", "out": 0, "merged": 0, "sent_back": 0, "stopped": 0}
  ],
  "spend_each_day": [{"day": "2026-11-28", "usd": 0}, {"day": "2026-11-29", "usd": 0}, {"day": "2026-11-30", "usd": 0}],
  "where_items_go": {
    "came_in": 3,
    "stations": [
      {"name": "Triage", "reached": 3, "stopped_here": 1},
      {"name": "Build", "reached": 2, "stopped_here": 0},
      {"name": "Review", "reached": 2, "stopped_here": 0}
    ],
    "came_out": 1,
    "merged": 0
  },
  "cost_of_a_pull_request": {
    "typical_usd": null,
    "each_day": [{"day": "2026-11-28", "usd": null}, {"day": "2026-11-29", "usd": null}, {"day": "2026-11-30", "usd": null}],
    "counts": "merged",
    "sentence": "What was spent each day, for each pull request that was merged."
  },
  "where_the_time_goes": {
    "working_s": 240,
    "waiting_for_a_person_s": 287,
    "waiting_to_start_s": 2,
    "sentence": "45% of the time on an issue is work, 54% is waiting for a person."
  },
  "built_from": {
    "items": 3,
    "sentence": "Built from 3 issues that finished in the last 7 days. Sensei lists the newest 200 of a line, so older ones are not counted."
  }
}
```

`pull_requests` says what became of the pull requests of the items that came out: merged, closed without merging, still open (`checks_failing` are among the open ones), and `not_known` for those Sensei has not read. `lines` has the same for each line, the four with the most first, and `more_lines` is how many lines are left out. `known` is false when this Sensei does not say what became of a pull request. `reverted` is how many of the merged changes were reverted, and `null` on a Sensei that cannot merge. From the demo:

```
GET /api/numbers?days=30
```

```json
{
  "pull_requests": {
    "known": true,
    "opened": 67,
    "merged": 49,
    "closed": 1,
    "open": 17,
    "checks_failing": 2,
    "not_known": 0,
    "reverted": 0,
    "lines": [
      {
        "id": "issues-to-prs",
        "name": "Issues to pull requests",
        "opened": 30,
        "merged": 20,
        "closed": 1,
        "open": 9,
        "checks_failing": 2,
        "not_known": 0,
        "reverted": 0
      },
      {
        "id": "bugs-reproduced-first",
        "name": "Bugs, reproduced first",
        "opened": 24,
        "merged": 17,
        "closed": 0,
        "open": 7,
        "checks_failing": 0,
        "not_known": 0,
        "reverted": 0
      },
      {
        "id": "fix-failing-checks",
        "name": "Fix failing checks",
        "opened": 13,
        "merged": 12,
        "closed": 0,
        "open": 1,
        "checks_failing": 0,
        "not_known": 0,
        "reverted": 0
      }
    ],
    "more_lines": 0,
    "sentence": "Of 67 pull requests, 49 were merged, 1 closed without merging, and 17 are still open."
  }
}
```

## Sources

### GET /api/sources

The repositories connected to Sensei, and which lines start from each. On a Sensei without sources, `have` is `false`, `sources` is empty and `sentence` says so.

```
GET /api/sources
```

```json
{
  "have": true,
  "sentence": null,
  "sources": [
    {
      "id": "00000000-0000-4000-8000-000000000001",
      "kind": "github",
      "where": "acme/app",
      "url": "https://github.com/acme/app",
      "state": "connected",
      "can": {"read": true, "start": true, "write_back": true},
      "why": null,
      "lines": [{"id": "issues-to-pull-requests", "name": "Issues to pull requests"}]
    }
  ],
  "later": [
    {"kind": "linear", "name": "Linear", "sentence": "Linear is not a source yet. It comes later."},
    {"kind": "jira", "name": "Jira", "sentence": "Jira is not a source yet. It comes later."}
  ]
}
```

### GET /api/sources/:id/shape

```
GET /api/sources/00000000-0000-4000-8000-000000000001/shape
```

```json
{"labels": [{"name": "bug", "color": "d73a4a"}, {"name": "genba", "color": "6d5df6"}], "starts": [{"label": "genba", "by": "Issues to pull requests"}], "columns": [], "assignees": []}
```

`starts` has the labels of this repository that already start a line on Sensei, each with the name of what it starts, as Genba read them last. Sensei lets one label start one line in a repository, so the setup says it of a label before the line is saved.

### GET /api/sources/:id/items

The open issues of a source, read from Sensei each time. Takes `limit` (100 at most), `label`, `assignee`, `q` and `cursor`.

The pages are Sensei's own. Send `next` back as `cursor` together with the same `label`, `assignee` and `limit`. `q` narrows only the page that was read, and `total` counts that page: Sensei cannot search issues.

```
GET /api/sources/00000000-0000-4000-8000-000000000001/items?limit=2
```

```json
{
  "items": [
    {
      "number": 484,
      "title": "Search is slow on long names",
      "url": "https://github.com/acme/app/issues/484",
      "labels": ["bug"],
      "assignees": [],
      "author": "leo",
      "may_start": true,
      "why_not": null,
      "comments": 1,
      "created_at": "2026-12-04T10:00:00.000Z",
      "updated_at": "2026-12-04T10:00:00.000Z",
      "item_id": null
    },
    {
      "number": 483,
      "title": "Timezone on due dates",
      "url": "https://github.com/acme/app/issues/483",
      "labels": ["bug"],
      "assignees": [],
      "author": "leo",
      "may_start": true,
      "why_not": null,
      "comments": 1,
      "created_at": "2026-12-04T10:00:00.000Z",
      "updated_at": "2026-12-04T10:00:00.000Z",
      "item_id": null
    }
  ],
  "next": "2",
  "total": 2
}
```

### GET /api/sources/:id/items/:number

One issue with its body and the comments that count. Other people's text.

```
GET /api/sources/00000000-0000-4000-8000-000000000001/items/481
```

```json
{
  "number": 481,
  "title": "Discount rounds wrong on invoice totals",
  "url": "https://github.com/acme/app/issues/481",
  "labels": ["bug", "genba"],
  "assignees": [],
  "author": "leo",
  "may_start": true,
  "why_not": null,
  "comments": 1,
  "created_at": "2026-12-04T10:00:00.000Z",
  "updated_at": "2026-12-04T10:04:00.000Z",
  "item_id": null,
  "body": "Totals drift by a cent when a discount is applied.\n\nSteps: open an invoice with three lines and a 10% discount.",
  "comments_text": [{"author": "ana", "body": "It rounds each line, not the total."}]
}
```

## The team and the server

On a server only. On one machine both routes answer 404 `not_a_server`.

### GET /api/team

Everyone who signed in to this Genba, and the project's other people as Sensei lists them, each once. `level` is what the person may do here and `on_sensei` what their role on Sensei gives. `lowered` says an admin set them to see only. `signed` is `in`, `before` (signed in, and their role on Sensei dropped since: they see only), `again` (they must sign in again), `never`, or `cannot` (their role on Sensei answers nothing, so Sensei does not let them sign in). `asked_by` holds the names of the lines that ask this person. `can_lower` and `why_not` are for an admin's page and say whether this person can be set to see only. The list holds at 200 people, and `total` says how many there are.

`asks` is who each line's file names, on the line (`station` is `null`) or on a station, with the person found on Sensei or the `problem` that says why not. `server` is the server's own state: its address, the Sensei it talks to and as which project, whether its key works, where the lines are kept and when they were last read, and its version. No part of it is a key or a secret.

```
GET /api/team
```

```json
{
  "people": [
    {
      "id": "3b0f6c52-9d1e-4f7a-8a3c-5e2d7b1c0a11",
      "label": "Ana Lima",
      "role": "admin",
      "level": "change",
      "on_sensei": "change",
      "lowered": false,
      "you": true,
      "signed": "in",
      "can_lower": false,
      "why_not": "An admin on Sensei is not lowered here. Change the role on Sensei instead.",
      "asked_by": []
    },
    {
      "id": "7c1d0c1e-5a4f-4b0e-9d53-0c2e6f3a9b02",
      "label": "Dara Okafor",
      "role": "developer",
      "level": "answer",
      "on_sensei": "answer",
      "lowered": false,
      "you": false,
      "signed": "in",
      "can_lower": true,
      "why_not": null,
      "asked_by": ["Issues to pull requests"]
    },
    {
      "id": "d9f3a1c7-6b2e-4d8c-a5f0-3e7b9c2d1e04",
      "label": "Noor Haddad",
      "role": null,
      "level": "see",
      "on_sensei": "see",
      "lowered": false,
      "you": false,
      "signed": "cannot",
      "can_lower": false,
      "why_not": "This person can only see already.",
      "asked_by": []
    },
    {
      "id": "a4e2b8d0-1c3f-4e6a-b7d9-2f5c8e1a0b03",
      "label": "Sam Reed",
      "role": "developer",
      "level": "see",
      "on_sensei": "answer",
      "lowered": true,
      "you": false,
      "signed": "in",
      "can_lower": true,
      "why_not": null,
      "asked_by": []
    }
  ],
  "total": 4,
  "counts": {"see": 2, "answer": 1, "change": 1, "signed_in": 3},
  "asks": [
    {
      "line": "issues-to-prs",
      "name": "Issues to pull requests",
      "asks": [
        {
          "said": "Dara Okafor",
          "station": null,
          "person": "7c1d0c1e-5a4f-4b0e-9d53-0c2e6f3a9b02",
          "label": "Dara Okafor",
          "problem": null
        }
      ]
    }
  ],
  "server": {
    "address": "https://genba.example.com",
    "version": "0.1.0",
    "sensei": "https://runs.sense-lab.ai",
    "project": "Acme",
    "key": {"ok": true, "sentence": "Works for Acme on Sensei."},
    "lines": {"kept": "folder", "where": "lines", "branch": null, "read_at": null, "problem": null, "count": 1},
    "behind_proxy": false,
    "notice": null
  }
}
```

With the lines in a repository, `server.lines` is:

```json
{
  "kept": "git",
  "where": "github.com/acme/lines",
  "branch": null,
  "read_at": "2026-12-04T10:00:00.000Z",
  "problem": null,
  "count": 1
}
```

### POST /api/team/people/:id/level

An admin sets a developer to see only with `{"level": "see"}`, or back with `{"level": "answer"}`. It holds at once for every session of that person and is kept when Genba starts again.

Refused with 400 `bad_level`, 404 `not_found` for someone Genba does not have, 409 `admin_stays` for an admin (an admin is changed on Sensei, not here) and 409 `already_sees` for someone Sensei lets only look.

```
POST /api/team/people/a4e2b8d0-1c3f-4e6a-b7d9-2f5c8e1a0b03/level
{"level": "see"}
```

```json
{"ok": true, "sentence": "Sam Reed can only see now."}
```

```
POST /api/team/people/3b0f6c52-9d1e-4f7a-8a3c-5e2d7b1c0a11/level
{"level": "see"}
```

```json
{
  "error": {
    "code": "admin_stays",
    "sentence": "Ana Lima is an admin on Sensei, and an admin is not lowered here. Change the role on Sensei instead."
  }
}
```

The status is 409.

## Settings and usage events

Outside `/api`, Genba serves one document as plain text, for the Usage events page to link to: `/docs/telemetry.md`. Nothing else under `docs/` is served.

### GET /api/settings

```
GET /api/settings
```

```json
{
  "where": {
    "kind": "this_machine",
    "address": "http://127.0.0.1:4747",
    "sentence": "Genba runs on this machine. Only this machine can open it."
  },
  "sign_in": {
    "state": "ok",
    "sentence": "Signed in to Sensei as Ana Lima.",
    "key_from": "sensei_command",
    "sensei_url": "https://runs.sense-lab.ai"
  },
  "team": {"available": false, "sentence": "Genba is for one person on one machine for now. Working as a team comes later."},
  "server": {"available": false, "sentence": "Genba runs on this machine only for now. Running it on a server comes later."},
  "limits": [
    {
      "line": "issues-to-pull-requests",
      "name": "Issues to pull requests",
      "limits": {
        "at_once": {
          "value": 2,
          "kept_by": "sensei",
          "sentence": "Sensei works on at most 2 issues of this line at once. The rest wait in order."
        },
        "a_day": {
          "value": 40,
          "kept_by": "sensei",
          "sentence": "Sensei starts nothing more on this line once $40 is spent in a day.",
          "spent_usd": 0.68,
          "reached": false
        },
        "a_month": {
          "value": null,
          "kept_by": "nobody",
          "sentence": "This line has no limit for a month.",
          "spent_usd": 0.68,
          "reached": false
        },
        "an_item": {"value": 4, "kept_by": "sensei", "sentence": "Sensei stops work on an issue at $4."}
      }
    }
  ],
  "line_files": [
    {
      "id": "issues-to-pull-requests",
      "file": "lines/issues-to-pull-requests.yaml",
      "name": "Issues to pull requests",
      "problems": [],
      "sync": {
        "state": "in_sync",
        "sentence": "Sensei has this line as the file says it.",
        "pushed_at": "2026-12-04T10:08:30.000Z"
      }
    }
  ],
  "data": {
    "folder": ".genba",
    "sentence": "Genba keeps its own notes here: what it sent to Sensei, the usage events, and the history of each line. No key is kept here."
  },
  "telemetry": {
    "on": true,
    "off_by": null,
    "can_switch": true,
    "never_sent": false,
    "sentence": "Usage events are on. They say what was done in Genba, never what was in an issue, a change or the code.",
    "install": "532661e6-98a6-438c-bb34-b33900e919d0",
    "recorded": 16,
    "sent": 14,
    "waiting": 2,
    "dropped": 0,
    "last_sent_at": "2026-12-04T10:08:30.000Z"
  }
}
```

`rules` are the two rules Genba goes by, with their numbers, and `data.newer` is true when Genba's notes were written by a newer Genba:

```json
{
  "rules": {
    "stop": {
      "after": 3,
      "sentence": "A line stops itself when the same step fails for the same reason on three issues in a row. Genba applies this only while it is open. Sensei's own limits hold always."
    },
    "offer": {
      "after": 20,
      "least": 5,
      "most": 50,
      "sentence": "Offered after 20 issues in a row finished without a correction."
    }
  },
  "data": {
    "folder": ".genba",
    "sentence": "Genba keeps its own notes here: what it sent to Sensei, the usage events, and the history of each line. No key is kept here.",
    "newer": false
  }
}
```

### POST /api/settings/lines/read

On a server whose lines are kept in a repository: reads the repository now, without waiting for the next reading. A line that is on is sent to Sensei as the repository has it. A file with a problem stops nothing that runs and is shown with its problem. Refused with 409 `not_in_git` when the lines are kept in the folder, and 502 `lines_not_read` with the reason when the repository cannot be read.

```
POST /api/settings/lines/read
{}
```

```json
{"ok": true, "sentence": "Nothing changed in the repository."}
```

With the lines in the folder:

```json
{
  "error": {
    "code": "not_in_git",
    "sentence": "The lines are kept in the folder lines, so there is no repository to read."
  }
}
```

The status is 409.

### PATCH /api/settings/rules

Send `offer_after`: after how many items in a row that came out without a correction a line is offered its next step. A whole number from 5 to 50. Every line's offer is looked at again: one whose row is now too short is taken back.

```
PATCH /api/settings/rules
{"offer_after": 25}
```

```json
{"ok": true, "sentence": "Offered after 25 issues in a row finished without a correction."}
```

Anything else is refused with 400:

```json
{"error": {"code": "bad_rule", "sentence": "Write a whole number from 5 to 50."}}
```

### GET /api/telemetry

Every usage event Genba recorded, newest first, exactly as it is kept and sent. Takes `limit` and `cursor`. `sent` of an event is `sent`, `waiting`, `dropped` or `kept_here`. See [telemetry.md](telemetry.md).

```
GET /api/telemetry?limit=2
```

```json
{
  "items": [
    {
      "id": "3299f7d6-28d6-4edf-969a-4652f771d478",
      "at": "2026-12-04T10:08:30.000Z",
      "kind": "page.viewed",
      "line": null,
      "rule_id": null,
      "run_id": null,
      "station": null,
      "data": {"page": "floor"},
      "sent": "sent"
    },
    {
      "id": "07bb6cfd-65e5-448a-ac87-b65ba90fa642",
      "at": "2026-12-04T10:08:30.000Z",
      "kind": "limit.changed",
      "line": "issues-to-pull-requests",
      "rule_id": null,
      "run_id": null,
      "station": null,
      "data": {"limit": "a_day", "value": 40},
      "sent": "sent"
    }
  ],
  "next": "2",
  "total": 17,
  "state": {
    "on": true,
    "off_by": null,
    "can_switch": true,
    "never_sent": false,
    "sentence": "Usage events are on. They say what was done in Genba, never what was in an issue, a change or the code.",
    "install": "532661e6-98a6-438c-bb34-b33900e919d0",
    "recorded": 17,
    "sent": 17,
    "waiting": 0,
    "dropped": 0,
    "last_sent_at": "2026-12-04T10:08:30.000Z"
  }
}
```

### PUT /api/telemetry

Send `{"on": false}` or `{"on": true}`. Answers with the new state. Turning them on is refused with 409 `off_by_environment` when `GENBA_TELEMETRY=off` or `DO_NOT_TRACK=1` is set.

```
PUT /api/telemetry
{"on": false}
```

```json
{
  "on": false,
  "off_by": "switch",
  "can_switch": true,
  "never_sent": false,
  "sentence": "Usage events are off. Nothing is recorded and nothing is sent.",
  "install": "532661e6-98a6-438c-bb34-b33900e919d0",
  "recorded": 17,
  "sent": 17,
  "waiting": 0,
  "dropped": 0,
  "last_sent_at": "2026-12-04T10:08:30.000Z"
}
```

### POST /api/telemetry/seen

A page says it was viewed, or that it showed an error. Send `{"page": "<name>"}` with one of `floor` (Home), `needs_you`, `work`, `lines`, `station` (a line or one of its steps), `item` (an issue), `try`, `start` (the setup of a line), `numbers`, `sources` (the repositories), `settings`, `team`, or `{"error": "<code>"}` with the code of the error. Never send the error's sentence.

```
POST /api/telemetry/seen
{"page": "floor"}
```

```json
{"ok": true, "sentence": "Noted."}
```

## The stream

### GET /api/events

One stream of server-sent events. It carries no data of its own. It says which things changed, and the page reads those again.

The first event is `hello`. After that each `change` event lists topics. Changes that come close together arrive as one event. A comment line arrives every 25 seconds so the connection stays open. At most 16 streams are open at once, and one more is refused with 503 `too_many_pages`.

```
event: hello
data: {"type":"hello","demo":false,"version":"0.1.0"}

event: change
data: {"type":"change","topics":["abilities","floor","item:00000000-0000-4000-8000-000000000002","item:00000000-0000-4000-8000-000000000006","item:00000000-0000-4000-8000-000000000007","item:00000000-0000-4000-8000-000000000008","line:issues-to-pull-requests","needs_you","numbers","session","settings","sources","telemetry","try:8372d0c7-95db-4512-8f2b-412cd4d525c0"],"at":"2026-12-04T14:25:44.833Z"}
```

| Topic | Read again |
| --- | --- |
| `session` | `GET /api/session` |
| `abilities` | `GET /api/abilities` |
| `floor` | `GET /api/floor` |
| `line:<id>` | `GET /api/lines/<id>`, its stations, its items and its plan |
| `item:<id>` | `GET /api/items/<id>` |
| `try:<id>` | `GET /api/tries/<id>` |
| `needs_you` | `GET /api/needs-you` |
| `numbers` | `GET /api/numbers` |
| `sources` | `GET /api/sources` |
| `settings` | `GET /api/settings` |
| `telemetry` | `GET /api/telemetry` |

`try:<id>` is said when the try starts and again each time one of its items moves, so the page of a try fills in without asking on a timer.
