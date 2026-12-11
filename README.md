# Genba

Genba (現場) is the place where the work is really done, and where a manager goes to see it.

Genba is an open-source control room for a software factory that a swarm of coding agents works in. The factory has lines. A line takes an issue from a repository, passes it from step to step, and ends with a pull request. Each step is worked by an agent of its own, and issues do not wait for each other, so a few lines that are on can have dozens of agents working at the same moment. A person is asked only where a person has to decide.

Sensei runs the agents. Genba is where you write the lines, see what every agent is doing, answer what waits for a person, and keep the numbers.

New here? [docs/using-genba.md](docs/using-genba.md) goes from nothing to a first pull request, with a picture of each step: the demo, an account on Sensei, a connected repository, signing in, and a first line.

## A software factory, worked by a swarm of agents

The words are a factory's, and each means something exact here.

A line is one kind of work, done the same way every time. The demo has four: issues to pull requests, failing checks fixed, dependencies updated, and bugs that are reproduced before they are fixed. A line is one file. The file says where the work comes from (an issue that got a label, an issue you hand it, or a schedule), which steps it goes through, what it may spend and what it may do.

A step is one agent with one job and one test of whether the job is done. In the line shown further down, Triage reads the issue and passes when the issue says what is wanted. Build makes the change and passes when the tests pass. Review is a person. Sensei keeps each step as an agent of its own, with its own instructions, so judging an issue and writing the code are the work of two agents. An issue whose step does not pass stops at that step, and its page says why.

The swarm is what the lines add up to once they are on. Every issue that arrives starts a run of its own. A line works several issues at once, up to a number you set (twenty at most), and the lines do not wait for each other. Nobody starts an agent by hand, and the lines keep working when Genba is closed.

Agents that work unattended need limits, and every line carries its own:

- A line has a limit on how many issues it works at once, and on what it spends in a day, in a month and on one issue.
- A try runs a line on one to five real issues and opens nothing, so you see what the agents would do before the line is on.
- A step that is a person holds the issue until someone answers. Everything that waits, from every line, is on one page.
- A line pauses itself when the same step fails the same way on three issues in a row.
- What a line may do is a level, from only proposing a change up to offering its merge. Genba offers the next level after twenty issues in a row finished without a correction, and a person accepts or declines. Nothing merges by itself, and a change that is reverted lowers the line.
- One button pauses every line.
- Genba counts what each line finished, what it cost, and whether its pull requests were merged, closed or reverted.

The sections below say how each of these works.

## The pages

Genba starts, reads the lines, talks to Sensei and shows them in the browser. The top bar has six pages:

- Home answers three questions in this order: does anything need you, what is being worked on now, and what did the lines do.
- Needs you holds every question, every line that stopped, every offer and every merge that waits for a person.
- Work lists everything the lines worked on, newest first. A try is marked as a try.
- Lines lists the lines. A line's page says how it stands and the one thing to do, shows what it does as a picture, and is where you change how it works.
- Numbers counts what the lines finished for real, what it cost and what became of the pull requests.
- Settings has this Genba, the repositories, the limits, the files of the lines and the usage events.

The pictures are of the demo, with made-up data.

![Home: what needs you, what is being worked on, the lines and their steps, and what the lines did](docs/pictures/floor-few.png)

![An issue's story: where it is, what was checked, the change, and the question](docs/pictures/item-waiting.png)

With many lines Home sorts them by what needs attention.

![Home with seventeen lines](docs/pictures/floor-many.png)

A first line goes from nothing to its first pull request in six steps, and Home shows which one is next: sign in, choose a repository, say what Sensei does with an issue, try it on a few issues (a try opens nothing), turn it on, and look at the first pull request. [docs/first-use.md](docs/first-use.md) has the whole account of what each page says.

## Try it

Genba needs Node 20 or newer.

```
npx @senselab-ai/genba --demo
```

`--demo` shows four made-up lines. It needs no Sensei key and nothing leaves your machine. `--demo=many` shows seventeen lines. `--demo=first` shows the first run: signing in, starting a line, trying it on a few issues and turning it on. `--demo=team` shows Genba on a server, with made-up people to sign in as.

Your own work needs an account on Sensei, which you make at [sensei.sense-lab.ai/signup](https://sensei.sense-lab.ai/signup), and a repository that is connected to it. [docs/using-genba.md](docs/using-genba.md) has every step.

To run it on your own work, start it in a folder that holds your lines, without `--demo`:

```
npx @senselab-ai/genba --dir path/to/your/folder
```

Genba signs in the way the `sensei` command does. It reads `SENSEI_API_KEY`, or the key that `sensei login` saved. It listens on your machine only (`127.0.0.1`), and prints its address when it starts.

`npm install -g @senselab-ai/genba` installs it for good, as the command `genba`:

```
genba                      start Genba here and open it in the browser
genba serve                start Genba as a server for a team: docs/server.md
genba status               say how each line is doing
genba needs                list what waits for you
genba answer <issue> approve|correct|reject [words]
                           answer an issue that waits
genba people               list who can be asked about an issue that waits
genba ask <issue> <person> [note words]
                           hand an issue's question to someone else
genba send <line> <issue>  give a line one issue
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
genba may <line> raise     let a line that only proposes do more
genba draft <sentence>     draft a line from one sentence and print it
genba draft <sentence> --save
                           the same, and save the draft as a line's file

  --yes            do not ask before a change, or before a draft is paid for
  --dir <folder>   the folder with lines/ in it (default: this folder)
  --port <number>  the port to listen on (default: 4747, or the next free one)
  --demo           show four made-up lines, with no Sensei key
  --demo=many      the same, with seventeen lines
  --demo=first     the first run: no sign-in yet, and no lines
  --demo=team      the same lines on a server: people sign in, each with a level
  --host <address> with genba serve: where to listen (default: 0.0.0.0)
  --no-open        do not open the browser
  --version        say which Genba this is
```

## A line is a file

Each line is one file in `lines/`. This one starts when an issue gets the label `genba`, has two steps that Sensei works and one where a person decides. In the file the steps are the list `stations`, and the most one issue may cost is `an_item`: those are the keys of the file, and they keep their names.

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

The setup of a new line has a box for one sentence, such as "Fix issues labelled bug in acme/app and ask a person before a pull request is opened". Sensei reads it in one small run that stops at $0.25, and Genba draws the line it comes to: where the work comes from, the steps, who is asked, what the line may do, and its limits. Each part the sentence filled in is marked and can be changed. What Genba could not work out is said in one sentence beside the part.

Genba checks the draft against what it has: a repository that is connected, a person of the project, the limits a new line starts with. A draft never arrives above "asks before it pushes", and nothing is saved or turned on until you try the line or turn it on. `genba draft "<sentence>"` prints the same draft in a terminal, and saves it as a line's file only with `--save`.

[docs/sentence.md](docs/sentence.md) has the whole account.

## A line that stops itself

When the same step of a line fails for the same reason on three issues in a row, Genba pauses the line on Sensei, so it does not spend on a fourth. Home and the line's page say why at the step that stopped, Needs you holds the line, and one action resumes it. After that it takes three new failures to stop it again.

"The same reason" is decided from what Sensei gives: the step that failed, the kind of failure, and the reason's code. Where the reason has no code, its words must be the same letter for letter.

Genba applies this only while it is open. If the failures happen while it is closed, it stops the line when it next opens, and says so. Sensei's own limits hold always.

## What a line may do

A line is on one of five levels: it only proposes, it asks before it pushes, it opens a draft pull request, it opens a pull request, or it opens one and offers its merge. Nothing merges by itself.

![What a line may do: the levels, the one the line is on, and the offer](docs/pictures/line-may.png)

When 20 issues in a row finished without a correction, Genba offers the next level, with the line's own numbers beside the offer. A person accepts or declines. Nothing is raised by itself, and a person can lower a line at any time. Accepting shows the same plan as any other change to a line, changes the line's file, and sends it to Sensei. The number 20 can be changed in Settings, under Limits.

When Sensei says what became of a pull request, the issue's page shows it (open, merged, closed without merging, checks failing) and Numbers counts it for each line.

All of this can be done in a terminal too, with the commands above. A command that changes something on Sensei shows the plan and asks first, unless it is given `--yes`.

## A merge a person allows

The top level is `may: merge`. A line on it opens pull requests as before, and the merge of each one is offered in Needs you: what it is, the commit, its checks in words, and what will happen. Genba reads the pull request from Sensei when the card is opened, so the card says the real commit and whether it can be allowed right now. A person presses "Allow the merge". GitHub then merges it once the branch's own checks pass, at once when they pass already. The allowance is for that commit and ends in 24 hours, and the person's name is written in the merge commit. A line never merges by itself, and neither does Genba.

![Needs you with a merge to allow: the pull request, its checks, what will happen, and one button](docs/pictures/merge-needs-you.png)

It works only into repositories an admin switched on in Sensei, and only where the branch has rules on GitHub. On a server, an admin or a developer may allow a merge. Someone who can only see is shown the state and who can.

An allowance that still waits can be taken back. A merged change can be reverted from its issue's page ("Revert this change"): Sensei opens the pull request that reverts it, and that one waits in Needs you to be allowed too. When a change a line made was reverted, whoever did it, Genba counts it, shows it on the issue's page, and lowers the line to opening pull requests. The line's page says when, why, and who can raise it again.

![A line a revert lowered: when, why, who can raise it again, and its numbers then](docs/pictures/merge-line-lowered.png)

Genba offers the top level after 20 pull requests in a row were merged by a person, with none reverted.

There is no command for any of this: a merge is allowed, and a change reverted, by a person on the page. [docs/merging.md](docs/merging.md) has every state and every refusal.

[docs/stage-3.md](docs/stage-3.md) has the rules in full.

## Asking someone else

An issue that waits for a person can be handed to someone else on the account who can answer it: "Ask someone" beside the answers, a name from the list, and a note if you want one. The issue's page then says who was asked and when. It stays in Needs you, after the things that wait for you, and you can still answer it yourself.

![Asking someone else about an issue that waits](docs/pictures/ask-dialog.png)

In a terminal, `genba people` lists who can be asked and `genba ask <issue> <person>` asks them. Sensei tells the person the way it tells anyone that something waits for them. On a Sensei that cannot do this yet, the action is not shown.

[docs/ask.md](docs/ask.md) has the rules in full.

## For a team, on a server

`genba serve` runs Genba on a server: one container, one volume, one secret. Each person signs in with Sensei, and nobody has a password in Genba. What a person may do follows their role on Sensei, in three levels: see, answer and give a line an issue, change lines and limits. An answer goes to Sensei as the person who gave it.

![The team and the server: who is signed in, what each may do, who the lines ask, and the server's own state](docs/pictures/team-server-admin.png)

The lines stay in the folder on the volume, or in a git repository the server reads. A change is then a pull request there. A line's file can name who is asked with `asks:`.

Signing in needs Sensei's sign-in for programs, which Sensei has not released as this is written. Until then `genba --demo=team` shows a server with made-up people. On one machine nothing changes: Genba listens on `127.0.0.1` and uses your own key.

[docs/server.md](docs/server.md) says how to start one, upgrade it and back it up. [docs/stage-2.md](docs/stage-2.md) has the design in full.

## Usage events

Genba records what is done in it (a line turned on, a question answered, a page viewed) and sends that to Sensei, never the text of an issue or a pull request, code, file names, what you typed, or the key. They are on unless you turn them off with `GENBA_TELEMETRY=off` or `DO_NOT_TRACK=1`, and a demo never sends any.

[docs/telemetry.md](docs/telemetry.md) lists every event and every field.

## Working on Genba

```
npm install        once, after cloning this repository
npm run dev        the engine as a demo, and the pages with live reload
npm test           the tests, against a fake Sensei, with no network
npm run typecheck
npm run lint
npm run build
npm run e2e        walks the demo in a real browser, from the first run to the settings
npm run shots      saves a picture of every page at 1280x800 and at 1024x640
```

`npm run dev` serves the pages at `http://127.0.0.1:4748` and the engine at `http://127.0.0.1:4747`. After `npm run build`, `node dist/cli/main.js` is the `genba` command as built from your checkout, so `node dist/cli/main.js --demo` runs it.

`npm run e2e` and `npm run shots` build first, then start the demo themselves in an empty temporary home folder, so they read no Sensei key and reach no Sensei. They use the Chromium that Playwright keeps on your machine (`npx playwright install chromium` gets it once). The pictures go to `/tmp/genba/shots`. `node scripts/shots-sentence.mjs` does the same for a line drafted from a sentence, and walks that page as it goes. `GENBA_SHOTS=some/folder node scripts/shots-first-use.mjs` does it for the first use, from no line to the first pull request, and `node scripts/shots-merging.mjs` for the merges. The pictures in this README come from these.

- [The plan](docs/plan.md)
- [A line that stops itself, what a line may do, a pull request's fate, the commands](docs/stage-3.md)
- [The first use, page by page: what each says and its one next action](docs/first-use.md)
- [Asking someone else about an issue that waits](docs/ask.md)
- [A line drafted from a sentence](docs/sentence.md)
- [Genba on a server: the design](docs/stage-2.md), and [how to run one](docs/server.md)
- [The API between the pages and the engine](docs/internal-api.md)
- [Usage events](docs/telemetry.md)
- [The mock screens](design/), drawn by `design/build.cjs` (`node design/build.cjs` writes the pages; open any `.html` file)

## Contributing

Changes are welcome: a bug fixed, a page that is easier to read, a new kind of step, a better sentence.

You need no Sensei account to work on Genba. The tests and the demo run against a made-up Sensei inside Genba, with no key and no network.

1. For a small fix, go straight to a pull request. For anything larger, open an issue first and say what you want to change and why, so that nobody builds what will not be taken.
2. Fork the repository and make a branch from `main`.
3. Make the change together with its tests. `npm run dev` shows it as you work, and "Working on Genba" above has the other commands.
4. Run what the checks run, and see them pass:

```
npm run typecheck
npm run lint
npm test
npm run build
```

5. If you changed a page, run `npm run e2e` as well. It walks the demo in a real browser.
6. Open a pull request against `main`. Say what changes and why. For a change to a page, add a picture of it before and after. Keep it to one change, which is read sooner than three in one.

The same checks run on every pull request, on Node 20 and Node 22. On your first pull request they wait until a maintainer lets them run. A maintainer reads the pull request and merges it once the checks pass.

A few things a pull request is held to:

- Every page says at the top what is happening, what it means, and the one next thing to do, in short plain sentences. [docs/first-use.md](docs/first-use.md) has the words Genba uses and the ones it does not.
- A change to what the engine answers the pages goes into [docs/internal-api.md](docs/internal-api.md), and a new usage event into [docs/telemetry.md](docs/telemetry.md). The tests fail when either is left out.
- No Sensei key, and no text from a private issue or repository, goes into a test, a picture, an issue or a pull request. The tests use made-up keys and made-up people.

What you contribute is under the Apache 2.0 licence, like the rest of Genba.

## Licence

Apache 2.0.
