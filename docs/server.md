# Genba on a server, for a team

One container, one volume, one secret. Each person signs in with Sensei, and nobody has a password in Genba. [stage-2.md](stage-2.md) has the design in full.

Two things to know first.

- The Sensei must have sign-in turned on. Signing in uses Sensei's sign-in for programs (OAuth), which a Sensei has only where its deployment turns it on. As this is written it is off on Sensei's own deployments. Against a Sensei with sign-in off, Genba starts, says so in one line, and its sign-in page says so too: nobody can sign in until whoever runs Sensei turns it on. [The end of this page](#try-it-against-a-sensei-on-this-machine) says what turns it on.
- There is no image in a registry yet. Build it from this repository: `docker build -t genba .`

To look at a server without any of this, run `genba --demo=team`. It is made up, and nothing leaves your machine.

A word on words: where this page says item it means an issue a line works on, and a station is a step of a line. The API and a line's file keep those older names.

## Start it

```
docker run -d --name genba -p 127.0.0.1:4747:4747 -v genba-data:/data \
  -e GENBA_URL=https://genba.example.com \
  -e GENBA_SECRET="$(openssl rand -base64 32)" \
  -e SENSEI_API_KEY=amfs_... \
  -e GENBA_BEHIND_PROXY=1 \
  genba
```

Keep the secret somewhere safe and give the same one at every start. The line above makes a new one each time it is typed, which signs everyone out.

Genba says in one sentence what is missing or wrong, and does not start.

| Name | What it is |
| --- | --- |
| `GENBA_URL` | The address people open Genba at, such as `https://genba.example.com`. It must be `https`, with nothing after the host. Only an address on this machine may be `http`. |
| `GENBA_SECRET` | 32 characters or more. Genba signs sessions with it and encrypts the keys it keeps. Make one with `openssl rand -base64 32`. |
| `SENSEI_API_KEY` | A key of the project on Sensei, made by an admin. Genba reads the floor and sends lines to Sensei with it. |
| `GENBA_BEHIND_PROXY` | `1` when a reverse proxy stands in front. Genba then believes `X-Forwarded-Proto` and `X-Forwarded-For`. Leave it out when nothing stands in front, or anyone could write those headers. |
| `SENSEI_RUNS_URL` | Only for a Sensei that is not the usual one. It must be `https`. Only a Sensei on this machine may be `http`, such as `http://127.0.0.1:8000`. |
| `GENBA_LINES_REPO` | Keeps the lines in a git repository instead of the folder: its `https` address, with no name or token in it. |
| `GENBA_LINES_TOKEN` | A token that can read that repository, when it is private. It is never shown and never logged. |
| `GENBA_LINES_BRANCH` | The branch to read. Left out: the repository's default branch. |
| `GENBA_LINES_FOLDER` | The folder in the repository that holds `lines/`. Left out: the top. |
| `GENBA_TELEMETRY` | `off` turns usage events off for everyone. [telemetry.md](telemetry.md) says what they are. |

The container runs `genba serve --dir /data --port 4747` as a user that is not root. `--host` and `--port` change where it listens.

## Behind a reverse proxy

Genba speaks plain HTTP. A reverse proxy in front of it ends TLS and passes everything on to port 4747. The proxy must keep the `Host` header as it came, set `X-Forwarded-Proto`, and put the sender's address last in `X-Forwarded-For`. Do not let it hold answers back: the pages listen to one long answer at `/api/events`.

With compose and Caddy, which gets the certificate by itself:

```yaml
services:
  genba:
    image: genba
    restart: unless-stopped
    environment:
      GENBA_URL: https://genba.example.com
      GENBA_SECRET: ${GENBA_SECRET}
      SENSEI_API_KEY: ${SENSEI_API_KEY}
      GENBA_BEHIND_PROXY: "1"
    volumes:
      - genba-data:/data
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    command: caddy reverse-proxy --from genba.example.com --to genba:4747
    volumes:
      - caddy-data:/data
volumes:
  genba-data:
  caddy-data:
```

`GET /healthz` answers `{"ok":true}` when Genba is up. The image checks it by itself. It says nothing about the account.

## Who can do what

A person's level follows their role in the project on Sensei.

| On Sensei | In Genba |
| --- | --- |
| Admin | Changes lines, limits and settings, and everything below. |
| Developer | Answers items, sends items, hands a question to someone else. |
| Anyone else | Sensei does not let them sign in to Genba. |

An admin can set a developer to see only, on the Team and server page. Nobody is raised above what Sensei gives. Someone set to see only is not offered in Ask someone, and a line does not hand them a question.

Someone whose role is taken away on Sensei can only look from then on, within five minutes. They stay signed in until their key ends: Sensei then gives them no new one, and the sign-in page says why.

The key Sensei gives a person at sign-in is always for the account's default project. So the project of `SENSEI_API_KEY` must be the account's default project. When it is not, the sign-in page says which project Genba works for and which one the key is for.

What a person does to an item goes to Sensei with that person's own key, so Sensei knows who answered. Signing out switches that key off on Sensei. Switching the key off on Sensei's Keys page ends the sign-in here too: the person reads that their sign-in to Sensei is over, and signs in again.

## Where the lines are kept

In the folder `/data/lines`, as on one machine. People with the third level write and change them on the pages.

Or in a git repository, with `GENBA_LINES_REPO`. Genba reads it every minute, and when an admin presses Read them now on the Team and server page. The pages then do not change a line's text: a change is a pull request in that repository. A new line is turned on once by an admin. After that a line that is on follows its file without asking. A file with a problem stops nothing that runs and is shown with its problem.

A line's file can name who is asked, on the line or on a station:

```yaml
asks: Dara Okafor
```

Write the name as Sensei shows it, or the person's id. The question of an item that waits is handed to that person, and a line that stops itself is theirs to look at first.

## Upgrade

Pull or build the new image and start it again with the same volume and the same secret:

```
docker build -t genba . && docker rm -f genba
```

Then the `docker run` line from above. The data file moves forward by itself, and what a newer Genba wrote is kept by an older one. While Genba is off the lines keep working on Sensei, and the pages catch up when it is back.

## Back up

Everything Genba keeps is in the volume, as plain files under `/data`. Copy the folder while Genba runs: every file is written whole. The folder `/data/.genba` and its `state.json` can be read only by the user Genba runs as.

```
docker run --rm -v genba-data:/data -v "$PWD":/backup alpine tar czf /backup/genba-data.tgz -C /data .
```

Keep `GENBA_SECRET` apart from the copy. The keys in the copy are encrypted with it. With a copy and no secret, or with a new secret, nothing breaks: everyone signs in again.

## If the volume is lost

The lines that are on keep running on Sensei. Nothing on Sensei is lost.

What is gone:

- Everyone's sign-in. Each person signs in again. Their earlier keys stay on Sensei until they end after 90 days, or until someone switches them off on Sensei's Keys page.
- Who an admin set to see only.
- Genba's own notes on each line: its history, what it stopped for, and the offers it made.
- The files of the lines, when they were kept in the folder and not in a repository. Put them back in `/data/lines` and turn each line on again.

## Try it against a Sensei on this machine

A Genba server and a Sensei can both run on this machine over plain `http`. Genba takes `http` for its own address and for Sensei's only on `127.0.0.1`, `localhost` or `[::1]`.

The Sensei must have sign-in on. It is on when its deployment sets `SENSEI_RUNS_PUBLIC_URL` to the address Genba is given as `SENSEI_RUNS_URL` (here `http://127.0.0.1:8000`) and sets `AMFS_OAUTH_SIGNING_SECRET`, and does not set `SENSEI_RUNS_SIGN_IN` to `0`, `false` or `no`. Its consent page is on Sensei's dashboard, where the person is signed in.

```
npm run build
GENBA_URL=http://127.0.0.1:4790 \
GENBA_SECRET="$(openssl rand -base64 32)" \
SENSEI_API_KEY=amfs_... \
SENSEI_RUNS_URL=http://127.0.0.1:8000 \
node dist/cli/main.js serve --dir /tmp/genba-try --host 127.0.0.1 --port 4790
```

`SENSEI_API_KEY` is a key of the account's default project, made by an admin. Genba prints its address, `Works for <project> on Sensei.`, and where the lines are kept. If it prints that sign-in is not turned on on this Sensei, the three names above are not all set on Sensei.

Then open `http://127.0.0.1:4790` and press Sign in with Sensei. Sensei's own consent page, on its dashboard, asks whether this Genba may connect in your name. Saying yes comes back to Genba, signed in. Saying no comes back to the sign-in page with one sentence. Someone whose role on Sensei is not admin, owner or developer stays on Sensei's page. Settings opens on Team and server, which lists who is signed in and what each may do.
