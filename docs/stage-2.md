# Stage 2: Genba on a server, for a team

Genba on one machine stays as it is. This adds a second way to start it: `genba serve`, one container with one volume and one secret, that a team opens in the browser after signing in with Sensei.

## What each part does

**Server mode.** `genba serve` listens on the host and port it is given. It needs three things and refuses to start without them, each in one sentence:

| Name | What it is |
| --- | --- |
| `GENBA_URL` | The address people type. `https://`, or `http://` on 127.0.0.1 or localhost for tests. |
| `GENBA_SECRET` | 32 characters or more. Signs the session cookie and encrypts what Genba keeps of each person. |
| `SENSEI_API_KEY` | A key of the project. It reads the floor and pushes lines. |

Optional: `GENBA_BEHIND_PROXY=1` (trust `X-Forwarded-Proto` and `X-Forwarded-For`), `SENSEI_RUNS_URL`, and the four names of a lines repository below. `GET /healthz` answers `{"ok":true}` and nothing else.

**Sign-in.** Each person signs in with Sensei. Nobody has a password in Genba. Everything that knows the flow is in `src/signin/oauth.ts`:

1. `POST /register` once: Genba registers as a confidential client with the redirect `<GENBA_URL>/auth/callback`.
2. `GET /authorize` with PKCE (S256), `state`, the scopes `key offline_access` and `resource`. Sensei shows its own page.
3. `POST /token` with the code and the verifier: an access token and a refresh token.
4. `POST /oauth/key` with the access token: a Sensei key in that person's name, good for 90 days.
5. `GET /v1/me` with that key: who the person is, what they may do, and their account. A person of another account than the server's own key is refused.
6. `POST /revoke` with the refresh token on sign out.

The browser then holds one cookie with a session id and nothing else.

**Who does what.** A write a person makes on an item (answer, say, ask someone, cancel, outcome, send an item) goes to Sensei with that person's key. Reading the floor and pushing lines use the server's key. Three levels:

| Level | Who has it | What it allows |
| --- | --- | --- |
| see | everyone signed in: also a developer an admin lowered, and someone whose role was taken away on Sensei after they signed in | read every page |
| answer | `can.change` on Sensei (a developer) | answer, say, ask someone, cancel, say an outcome, send an item |
| change | `can.admin` on Sensei (an admin) | change lines, limits, levels, settings, Stop all lines, lower a person |

An admin can lower a developer to see. Nobody is raised above what Sensei says. An admin on Sensei cannot be lowered here: they can change everything on Sensei itself. Every route has a level in `src/server/routes.ts`, and the server checks it before the route runs and before it reads the body. [internal-api.md](internal-api.md) lists the routes of each level. The test `has a level for every route of the API, and holds every route to it for someone signed out and for each of the three levels` in `test/team.test.ts` holds its own copy of the table, so a route that is added without a level there fails.

What a person reads when refused:

| When | Code | Sentence |
| --- | --- | --- |
| Nobody is signed in | 401 `signed_out` | Sign in to use this Genba. |
| It takes an admin | 403 `level_too_low` | Only an admin of the project on Sensei can do this. Ana Lima is one. |
| An admin lowered them | 403 `level_too_low` | An admin set you to see only here. Ask an admin to change it back. Ana Lima is one. |
| Sensei lets them only look | 403 `level_too_low` | You can see this Genba and change nothing in it. A developer or an admin of the project on Sensei can do this. |
| Their key is gone and a new one cannot be had | 401 `sign_in_again` | Your sign-in to Sensei is over. Sign in again. |
| The page is from an earlier sign-in | 403 `no_token` | This page is from an earlier sign-in. Load it again. |

The pages do not show what a person may not use. Where an action would be, one sentence says who can do it.

**Who is asked.** A line's file can say `asks: <name>` on the line or on a station. The server finds the person in `GET /v1/people`. Where Sensei asks a person by itself, their id is sent with the line and Sensei asks them when an item starts to wait, also while no Genba runs. Where it does not, the server hands the question on with `POST /v1/runs/{id}/ask` when it sees the item wait. Once for each wait, by one of the two and never both ([ask.md](ask.md)). A line that stops itself names that person too. Needs you shows each person what waits for them first.

**Lines.** They are in `lines/` on the volume. Or, with `GENBA_LINES_REPO` set, in a git repository the server reads: every minute and on a button. Then a change to a line is a pull request there, and the pages do not edit its text. A line that is on follows its file without asking. A new line is turned on once by an admin.

| Name | What it is |
| --- | --- |
| `GENBA_LINES_REPO` | An `https://` address of a repository. |
| `GENBA_LINES_TOKEN` | A token that can read it. Never in the address, never logged. |
| `GENBA_LINES_BRANCH` | The branch. Left out: the default branch. |
| `GENBA_LINES_FOLDER` | The folder in it that holds `lines/`. Left out: the top. |

**The page.** Settings opens on Team and server: who is signed in and what each may do, who is asked on which line, the server's own state, and sign out.

## What is kept, and where

Everything is in the data folder (`.genba/` on the volume).

| What | Where | How |
| --- | --- | --- |
| Genba's registration with Sensei (client id and secret) | `state.json`, `team.client` | encrypted |
| For each person: their Sensei key and refresh token | `state.json`, `team.people` | encrypted, bound to that person's id |
| For each person: id, name, when the key ends | `state.json`, `team.people` | plain |
| Sessions: a hash of the session id, the person, when it ends | `state.json`, `team.sessions` | plain. The id itself is only in the cookie. |
| Who was lowered | `state.json`, `team.lowered` | plain |
| Which waits a line already handed on | `state.json`, `team.handed` | plain |
| The lines of a repository | `lines-repo/` (git's objects) and `lines-kept/lines/` (the files) | plain |

Encryption is AES-256-GCM from `node:crypto`. The keys come from `GENBA_SECRET` with HKDF. The pending sign-in (state, verifier, where to go after) is not kept on the server at all: it is an encrypted cookie that lasts ten minutes.

Not kept: passwords, access tokens, the server's own key, any note a person typed.

## What it asks Sensei for

On top of what one Genba already asks, a server with N people signed in asks:

- `GET /v1/me` with a person's key: at most once in five minutes for a person who is using Genba, and once before a change of the third level when the last reading is older than 30 seconds. Nothing for a person who is not there.
- `POST /oauth/key`: once at sign-in, once when a key has less than seven days left, and once when Sensei answers 401 for it.
- `POST /v1/runs/{id}/ask`: once for each wait of a line that names someone. On a Sensei without the route, once and then never.
- `GET /v1/people`: no more than before (once a minute at most).

So ten quiet minutes with N people looking cost at most 2N readings of `/v1/me` and nothing else new. The test is `the calls a server adds stay within 2N readings of the person in ten minutes` in `test/team-pressure.test.ts`.

## Bounds

200 people. 5 sessions a person. 400 pages listening at once, 4 a person. 2,000 waits remembered as handed on. 500 files and 256 KB a file from a lines repository. A request body is at most 1 MB, its headers must arrive in 10 seconds and the whole of it in 30. Sign-in and callback: 20 a minute for one address, 300 a minute for all.

## Usage events

Seven new kinds, each with counts, codes and levels only: `team.signed_in`, `team.signed_out`, `team.sign_in_refused`, `team.level_lowered`, `team.refused`, `lines.read`, `line.asked`. They are in [telemetry.md](telemetry.md). On a server they are sent with the server's key, and an admin turns them off in Settings.

## Decisions

Where there was a choice, this is what was chosen.

- The page is the first tab of Settings, named Team and server on a server. There is no new address.
- An admin on Sensei is not lowered in Genba. The one lowering is a developer to see only, and an admin puts them back. Nobody is raised.
- A person whose key is for another project of the same account is refused too, since their writes would go to that project.
- Sign out revokes on Sensei when it is the person's last session here. A new sign-in revokes the one it replaces.
- A person's role is read again at most once in five minutes while they use Genba, before a change of the third level when the reading is older than 30 seconds, and at once on a 403 from Sensei. When Sensei cannot be reached, a change of the third level waits.
- The server's key comes from the environment only. The data folder stands in for the home folder, so a server never reads a key someone saved on the machine.
- Genba speaks plain HTTP and a reverse proxy ends TLS. It believes `X-Forwarded-Proto` and the last entry of `X-Forwarded-For` only with `GENBA_BEHIND_PROXY=1`.
- Git checks nothing out and follows no redirect. The token goes to git through its environment, as a header for that one address.
- With the lines in a repository, a line that is on follows its file, and a new line is turned on once by an admin. Making, saving and removing a line and changing its limits or its level are refused on the pages.
- A name in `asks:` that Sensei does not have is a problem shown at its line of the file. It stops nothing, and nothing about that person is sent to Sensei. On one machine `asks:` only says that it does nothing there.
- A line that stops itself and names nobody is for an admin to look at, since only an admin can start it again.
- The Team and server page lists the people who signed in and the project's other people as Sensei lists them, marked as never signed in.
- `--host` goes with `genba serve` only. Without `serve`, Genba still listens on 127.0.0.1 and nowhere else.
- Someone who is not signed in is told where Genba is and nothing else: not the project, not the version.
- No new dependency. Sign-in, encryption and git use `node:crypto`, `node:child_process` and the `git` program in the image.

## The demo

`genba --demo=team` is a server with made-up people: Ana Lima (admin), Dara Okafor (developer), Sam Reed (a developer an admin lowered), Noor Haddad (who lost her role on Sensei) and Lee Park (of another account, who is refused). Its sign-in page lists them, as the made-up Sensei's own page. Started with `GENBA_DEMO_LINES=git`, the demo keeps its lines in a made-up repository.

## Pressure tests

Each row has a test in `test/team-pressure.test.ts` whose name starts with the row's words. The other rules (each check of the sign-in, each level on each route, whose key a write goes out with, who a line asks, lines in a repository, what a server is told when it starts) are in `test/team.test.ts`.

| What happens | How the design closes it |
| --- | --- |
| A stolen session cookie | It holds only an id, is HttpOnly, Secure and SameSite=Lax, and ends after 30 days or at sign out. A write also needs the session's own token and Genba's own origin, which a thief with the cookie in another browser has, so the cookie is the secret: sign out ends it everywhere. |
| A forged or replayed callback | The `state` must match the encrypted cookie of the browser that started. The cookie is cleared at the callback, so the same address a second time finds none. No verifier: Sensei refuses the code. |
| A cross-site request | A write needs JSON, Genba's own origin, and the session's token. A read needs Genba's own origin when the browser names one. The cookie is SameSite=Lax. |
| A person of another Sensei account | Refused at the callback, the key just made is switched off again, and one sentence says why. |
| A person whose role was taken down | Their level follows within five minutes, at once on a refusal from Sensei, and before any change of the third level. |
| A person who was removed | Sensei answers 401 for their key and refuses a new one: they are signed out and asked to sign in again. What an admin set for them stays. |
| The data folder copied without the secret | Keys and tokens are encrypted, and a session cannot be made without the secret. |
| The secret changed | Nothing kept can be opened: everyone signs in again, Genba registers again, and one sentence says so. Nothing crashes. |
| The server's own key revoked or expired | The floor says the key is refused. People stay signed in and their own writes still go out. |
| A person's key expired with the refresh token still good | A new key is made and the write goes out, once. |
| A person's key and refresh token both gone | The person is asked to sign in again. Their level and who is asked stay. |
| Sensei unreachable during sign-in | One sentence, and nothing half made is kept. |
| Sensei unreachable during mint | The write is refused in one sentence, the person stays signed in, and the next one tries again. |
| Sensei unreachable during sign-out | Genba forgets the person anyway. |
| Two servers on one volume | Both read the file again before each change, under its lock. A wait is handed on by one of them only. |
| The same person from two browsers | Two sessions, one key. Signing out of one leaves the other. |
| An admin lowering themselves, and the last admin | An admin on Sensei cannot be lowered here, so there is always someone who can change things. |
| An open redirect after sign-in | `next` is used only when it is a path of this Genba. |
| The health route and error pages | They say nothing of the account, the project or the version. |
| Headers | CSP, no framing, no sniffing, no referrer, and strict transport when the address is https. |
| A request that is too large or too slow | Cut at 1 MB, and closed when its headers or body take too long. |
| Rate limits | Sign-in and callback are counted for each address and for all, and refused in one sentence over the limit. |
| A git address or token in a log | An address with a name or password in it is refused. The token goes to git in its environment, and every message is checked for it before it is said. |
| A hostile lines repository | Nothing is checked out. Only plain files named like a line, at most 256 KB each and 500 in all, are copied out by Genba itself: no link, no hook, no submodule, no path of the repository's choosing. |
| The clock moved | A session or a key that ends is compared with Genba's clock only to renew early. Sensei decides what is still good. A clock put back counts a reading as due. |
| A data file from Stage 1 or Stage 3 | It has no `team`: Genba starts with nobody signed in and keeps everything else. |
| A data file written by a newer Genba | What this one does not know is kept as it is, also inside `team`. |
| Upgrade and restart in the middle of a write | The file is written beside itself and renamed. A wait is marked as handed on before it is sent, so it is never handed on twice. |
| 200 people | The list, the sessions and the memory hold. The 201st is refused in one sentence. |
| Local mode after all this | It still listens on 127.0.0.1 only, needs no session, and has none of the new routes. |

**Not fully closed.**

- A stolen session cookie works until it ends or the person signs out. Genba does not tie a session to an address or a browser, since both change for honest people.
- If Genba stops in the instant between marking a wait as handed on and sending it, that question is not handed on. It still shows in Needs you for everyone who can answer.
- A lines repository can be large. Genba fetches one commit with a time limit and copies out only small files, but git stores what it fetched on the volume.
- Genba has never talked to a real Sensei, and Sensei's sign-in did not exist when this was built. The flow is tested against the made-up Sensei only.
