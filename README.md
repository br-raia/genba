# Genba

Genba (現場) is the place where the work is really done, and where a manager goes to see it.

This is an open-source control room for standing lines of work on Sensei. A line takes work in (a labelled issue, a failed check, a Monday morning), passes it through checked stations, asks a person only where it must, and puts out pull requests. Sensei runs the lines. Genba writes them, shows the floor, collects what needs a person, and keeps the numbers.

Genba starts, reads the lines, talks to Sensei and shows them in the browser: the floor, each station, each item's journey, what needs you, the numbers, the sources and the settings. The pictures are of the demo, with made-up data.

![The floor: three lines, their stations, and the one thing that needs a person](docs/pictures/floor-few.png)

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

`--demo` shows a made-up floor of three lines. It needs no Sensei key and nothing leaves your machine. `--demo=many` shows seventeen lines. `--demo=first` shows the first run: signing in, starting a line, trying it on a few issues and turning it on.

To run it on your own work, start it in a folder that holds your lines, without `--demo`:

```
node dist/cli/main.js --dir path/to/your/folder
```

Genba signs in the way the `sensei` command does. It reads `SENSEI_API_KEY`, or the key that `sensei login` saved. It listens on your machine only (`127.0.0.1`), and prints its address when it starts.

```
genba                      start Genba here and open it in the browser
genba status               say how each line is doing
genba send <line> <issue>  send one issue to a line
genba pause <line>         pause a line
genba resume <line>        resume a line
genba stop-all             pause every line

  --dir <folder>   the folder with lines/ in it (default: this folder)
  --port <number>  the port to listen on (default: 4747, or the next free one)
  --demo           show a made-up floor, with no Sensei key
  --demo=many      the same, with seventeen lines
  --demo=first     the first run: no sign-in yet, and no lines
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

`npm run e2e` and `npm run shots` build first, then start the demo themselves in an empty temporary home folder, so they read no Sensei key and reach no Sensei. They use the Chromium that Playwright keeps on your machine (`npx playwright install chromium` gets it once). The pictures go to `/tmp/genba/shots`.

- [The plan](docs/plan.md)
- [The API between the pages and the engine](docs/internal-api.md)
- [Usage events](docs/telemetry.md)
- [The mock screens](design/), drawn by `design/build.cjs` (`node design/build.cjs` writes the pages; open any `.html` file)

## Licence

Apache 2.0.
