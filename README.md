# Genba

Genba (現場) is the place where the work is really done, and where a manager goes to see it.

This is an open-source control room for standing lines of work on Sensei. A line takes work in (a labelled issue, a failed check, a Monday morning), passes it through checked stations, asks a person only where it must, and puts out pull requests. Sensei runs the lines. Genba writes them, shows the floor, collects what needs a person, and keeps the numbers.

Genba starts, reads the lines, talks to Sensei and shows them in the browser: the floor, each station, each item's journey, what needs you, the numbers, the sources and the settings. The pictures are of the demo, with made-up data.

![The floor: three lines, their stations, what needs a person, and a line that stopped itself](docs/pictures/floor-few.png)

![An item's journey: where it is, what was checked, the change, and the question](docs/pictures/item-waiting.png)

With many lines the floor sorts itself by what needs attention.

![The floor with seventeen lines](docs/pictures/floor-many.png)

## Try it

Genba needs Node 20 or newer. It is not on npm yet, so build it from this repository:

```
npm install
npm run build
node dist/cli/main.js --demo
```

`--demo` shows a made-up floor of three lines. It needs no Sensei key and nothing leaves your machine. `--demo=many` shows seventeen lines. `--demo=first` shows the first run: signing in, starting a line, trying it on a few issues and turning it on. `--demo=team` shows Genba on a server, with made-up people to sign in as.

To run it on your own work, start it in a folder that holds your lines, without `--demo`:

```
node dist/cli/main.js --dir path/to/your/folder
```

Genba signs in the way the `sensei` command does. It reads `SENSEI_API_KEY`, or the key that `sensei login` saved. It listens on your machine only (`127.0.0.1`), and prints its address when it starts.

```
genba                      start Genba here and open it in the browser
genba serve                start Genba as a server for a team: docs/server.md
genba status               say how each line is doing
genba needs                list what waits for you
genba answer <item> approve|correct|reject [words]
                           answer an item that waits
genba people               list who can be asked about an item that waits
genba ask <item> <person> [note words]
                           hand an item's question to someone else
genba send <line> <issue>  send one issue to a line
genba pause <line>         pause a line
genba resume <line>        start a line again, also one that stopped itself
genba stop-all             pause every line
genba plan <line>          check a line's file against Sensei
genba push <line>          show the plan, ask, then send the line to Sensei
genba try <line> <issue>...
                           try a line on 1 to 5 issues, opening nothing
genba numbers <line>       say a line's numbers
genba may <line>           say what a line may do, and the offer if it has one
genba may <line> accept    say yes to the offer
genba may <line> decline   say no to the offer
genba may <line> lower [level]
                           let the line do less
genba may <line> raise     step up from only proposing
genba draft <sentence>     draft a line from one sentence and print it
genba draft <sentence> --save
                           the same, and save the draft as a line's file

  --yes            do not ask before a change, or before a draft is paid for
  --dir <folder>   the folder with lines/ in it (default: this folder)
  --port <number>  the port to listen on (default: 4747, or the next free one)
  --demo           show a made-up floor, with no Sensei key
  --demo=many      the same, with seventeen lines
  --demo=first     the first run: no sign-in yet, and no lines
  --demo=team      the floor on a server: people sign in, each with a level
  --host <address> with genba serve: where to listen (default: 0.0.0.0)
  --no-open        do not open the browser
  --version        say which Genba this is
```

## A line is a file

Each line is one file in `lines/`. This one starts when an issue gets the label `genba`, has two stations that Sensei works and one where a person decides.

```yaml
name: Issues to pull requests
repo: acme/app
starts_when:
  issue_labeled: genba
stations:
  - name: Triage
    passes_when: the issue says what is wanted and how to tell it is done
    instructions: |
      Read the issue and decide whether it is ready to be worked on.
  - name: Build
    changes_repo: true
    passes_when: the tests pass
    instructions: |
      Make the change the issue asks for, and nothing else.
  - name: Review
    person: true
limits:
  at_once: 3
  a_day: 25
  an_item: 4
may: open_pull_requests
```

Genba shows what turning a line on would make on Sensei before it makes anything. Sensei keeps the line running when Genba is closed.

Genba keeps its own notes in `.genba/` beside `lines/`, as plain files. The folder ignores itself in git. The Sensei key is never kept there.

## A line from a sentence

Start has a box for one sentence, such as "Fix issues labelled bug in acme/app and ask a person before a pull request is opened". Sensei reads it in one small run that stops at $0.25, and Genba draws the line it comes to: where the work comes from, the stations, who is asked, what the line may do, and its limits. Each part the sentence filled in is marked and can be changed. What Genba could not work out is said in one sentence beside the part.

Genba checks the draft against what it has: a repository that is connected, a person of the project, the limits a new line starts with. A draft never arrives above "asks before it pushes", and nothing is saved or turned on until you try the line or turn it on. `genba draft "<sentence>"` prints the same draft in a terminal, and saves it as a line's file only with `--save`.

[docs/sentence.md](docs/sentence.md) has the whole account.

## A line that stops itself

When the same station of a line fails for the same reason three items in a row, Genba pauses the line on Sensei, so it does not spend on a fourth. The floor says why at the station that stopped, Needs you holds the line, and one action starts it again. After that it takes three new failures to stop it again.

"The same reason" is decided from what Sensei gives: the step that failed, the kind of failure, and the reason's code. Where the reason has no code, its text must be the same letter for letter.

Genba applies this only while it is open. If the failures happen while it is closed, it stops the line when it next opens, and says so. Sensei's own limits hold always.

## What a line may do

A line is on one of four steps: it only proposes, it asks before it pushes, it opens a draft pull request, or it opens a pull request. Genba never merges.

![What a line may do: four steps, the one the line is on, and the offer](docs/pictures/line-may.png)

When 20 items in a row came out without a correction, Genba offers the next step, with the line's own numbers beside the offer. A person accepts or declines. Nothing is raised by itself, and a person can lower a line at any time. Accepting shows the same plan as any other change to a line, changes the line's file, and sends it to Sensei. The number 20 can be changed in Settings, under Limits.

When Sensei says what became of a pull request, the item's page shows it (open, merged, closed without merging, checks failing) and Numbers counts it for each line. Sensei does not say yet that a pull request was reverted, so Genba does not count reverts.

All of this can be done in a terminal too, with the commands above. A command that changes something on Sensei shows the plan and asks first, unless it is given `--yes`.

[docs/stage-3.md](docs/stage-3.md) has the rules in full.

## Asking someone else

An item that waits for a person can be handed to someone else on the account who can answer it: "Ask someone" beside the answers, a name from the list, and a note if you want one. The item then says who was asked and when. It stays in Needs you, after the things that wait for you, and you can still answer it yourself.

![Asking someone else about an item that waits](docs/pictures/ask-dialog.png)

In a terminal, `genba people` lists who can be asked and `genba ask <item> <person>` asks them. Sensei tells the person the way it tells anyone that an item waits. On a Sensei that cannot do this yet, the action is not shown.

[docs/ask.md](docs/ask.md) has the rules in full.

## For a team, on a server

`genba serve` runs Genba on a server: one container, one volume, one secret. Each person signs in with Sensei, and nobody has a password in Genba. What a person may do follows their role on Sensei, in three levels: see, answer and send items, change lines and limits. An answer goes to Sensei as the person who gave it.

![The team and the server: who is signed in, what each may do, who the lines ask, and the server's own state](docs/pictures/team-server-admin.png)

The lines stay in the folder on the volume, or in a git repository the server reads. A change is then a pull request there. A line's file can name who is asked with `asks:`.

Signing in needs Sensei's sign-in for programs, which Sensei has not released as this is written. Until then `genba --demo=team` shows a server with made-up people. On one machine nothing changes: Genba listens on `127.0.0.1` and uses your own key.

[docs/server.md](docs/server.md) says how to start one, upgrade it and back it up. [docs/stage-2.md](docs/stage-2.md) has the design in full.

## Usage events

Genba records what is done in it (a line turned on, an item answered, a page viewed) and sends that to Sensei, never the text of an issue or a pull request, code, file names, what you typed, or the key. They are on unless you turn them off with `GENBA_TELEMETRY=off` or `DO_NOT_TRACK=1`, and a demo never sends any.

[docs/telemetry.md](docs/telemetry.md) lists every event and every field.

## Working on Genba

```
npm run dev        the engine as a demo, and the pages with live reload
npm test           the tests, against a fake Sensei, with no network
npm run typecheck
npm run lint
npm run build
npm run e2e        walks the demo in a real browser, from the first run to the settings
npm run shots      saves a picture of every page at 1280x800 and at 1024x640
```

`npm run dev` serves the pages at `http://127.0.0.1:4748` and the engine at `http://127.0.0.1:4747`.

`npm run e2e` and `npm run shots` build first, then start the demo themselves in an empty temporary home folder, so they read no Sensei key and reach no Sensei. They use the Chromium that Playwright keeps on your machine (`npx playwright install chromium` gets it once). The pictures go to `/tmp/genba/shots`. `node scripts/shots-sentence.mjs` does the same for a line drafted from a sentence, and walks that page as it goes.

- [The plan](docs/plan.md)
- [A line that stops itself, what a line may do, a pull request's fate, the commands](docs/stage-3.md)
- [Asking someone else about an item that waits](docs/ask.md)
- [A line drafted from a sentence](docs/sentence.md)
- [Genba on a server: the design](docs/stage-2.md), and [how to run one](docs/server.md)
- [The API between the pages and the engine](docs/internal-api.md)
- [Usage events](docs/telemetry.md)
- [The mock screens](design/), drawn by `design/build.cjs` (`node design/build.cjs` writes the pages; open any `.html` file)

## Licence

Apache 2.0.
