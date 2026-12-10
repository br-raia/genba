---
name: Genba on Sensei
overview: "Genba is an open-source control room for a software factory that a swarm of coding agents works in, on Sensei. The factory has lines. A line takes work in (a labelled issue, a failed check, a Monday morning), passes it through checked stations, asks a person only where it must, and puts out pull requests. A person runs Genba on their own machine with nothing but a Sensei sign-in, or a team runs it on a server. The pressure test changed one thing above all: Genba does not run the lines, Sensei does. Genba writes them, shows the floor, collects what needs a person, and keeps the numbers. Nothing is built yet; this is the plan and its mock screens."
todos:
  - id: decide
    content: "Owner decided on 4 Dec: Sensei runs the lines and Genba is the control room; the Sensei additions may be planned after Stage 0. The picture-first screens are agreed and all nine are drawn. Sources has its own plan : GitHub Issues first, then Linear, Jira later. The repository is `br-raia/genba` (his own GitHub account, private until he says otherwise). Telemetry is decided too: usage events, on by default, described in docs/telemetry.md"
    status: in_progress
  - id: sources
    content: "Sources in Sensei: start a saved agent from GitHub Issues, Linear or Jira, with its own cap and number at once; read what waits there. A plan and its pressure test first, then one PR a source, GitHub Issues first"
    status: pending
  - id: stage0
    content: "Stage 0: prove one line as one saved agent with steps on dev, started by hand, by a schedule and by a label, with nothing listening while it runs; list every gap in the public API; measure cost per item"
    status: pending
  - id: stage1
    content: "Stage 1: the smallest thing worth running: npx @senselab-ai/genba, sign-in found or made, starting points with a try on real history, the Floor, line, Needs you and item pages, lines as files pushed to Sensei, pause and stop all"
    status: pending
  - id: stage2
    content: "Stage 2: for a team: the container, sign-in with Sensei, roles, lines from a git repository, who is asked"
    status: pending
  - id: stage3
    content: "Stage 3: trust levels up to a merge a person allows, reverts counted, a line that stops itself, more starting points, a line from a sentence"
    status: pending
---

# Genba on Sensei

Genba (現場) is the place where the work is really done, and where a manager goes to see it. That is what this is: the floor of a software factory that a swarm of coding agents works in, on Sensei, and the one place to see it.

**The words here.** This plan was written before the pages changed their words. What it calls an item is an issue a line works on, a station is a step of a line, and the floor is Home. The API and a line's file keep the older names. `docs/first-use.md` has the old words beside the new.

**The words here.** This plan was written before the pages changed their words. What it calls an item is an issue a line works on, a station is a step of a line, and the floor is Home. The API and a line's file keep the older names. `docs/first-use.md` has the old words beside the new.

## What it is

- **Open source, Apache 2.0, and free.** A person runs `npx @senselab-ai/genba` on their own machine. A team runs one container on a server. Sensei is the only service it connects to.
- **Sensei is the engine.** It runs every station in a sandbox, runs the tests, opens the pull request, asks the person, charges the run and learns from how it turned out.
- **Genba is the floor.** It writes the lines, shows where every item is, collects what needs a person, keeps the numbers of each line, and decides how much a line may do by itself.

It uses only Sensei's public API. Whatever Genba cannot do with a key, a customer cannot do either, so every gap it finds is closed in the public API for everyone.

## What the pressure test changed

I tested the earlier plan against three things: what Factory (factory.com) offers, what Sensei can already do (read in the code today), and the two ways people will run it. Six things change.

**1. Genba does not run the lines. Sensei does.**

The earlier plan had Genba start a run for each station, follow it, and start the next. Sensei already does that: an agent can have steps, each step is a run of its own with its own page and cost, a step can wait for a person, and the whole thing moves forward on Sensei with nothing listening. Schedules are kept by Sensei too.

So a line becomes one saved agent with steps on Sensei, plus what starts it. This removes the plan's worst cost ("a sleeping laptop starts nothing"), the restart problem (starting a run twice), and most of the reason for a database in Genba. It also means a line keeps working when Genba is closed, down or being upgraded.

**2. The only thing a person needs is a Sensei sign-in.**

The earlier plan needed a Sensei key in `.env` and a GitHub token for polling. Sensei's GitHub App already sees the issues, pull requests and checks of a connected repository, and already has the rule for who may ask (only people who can push). Genba should read all of that through Sensei, not ask for a second secret. On a person's machine it should find the sign-in the `sensei` command already has, so there is nothing to paste at all.

This needs additions to Sensei's public API (see the table below). Until they exist, a GitHub token is an optional extra that unlocks trying a line on history.

**3. Money is protected by Sensei, not by Genba.**

A limit that a sleeping laptop enforces is not a limit. Every limit in dollars must be one Sensei keeps: what one item may cost, what a line may cost a day, how many items at once. Genba only adds the softer rules on top (stop a line after the same failure three times).

**4. Two ways to run it, designed as two, with one codebase.**

"On this machine, only you" and "on a server, for the team" differ in sign-in, in who is asked, in where the lines are kept and in what must stay up. The earlier plan treated the server as a later packaging step. Both are below.

**5. The first five minutes are a try on your own history.**

Factory starts from a marketplace of prompts. Genba starts from what is already waiting in the person's repositories ("14 open issues are labelled bug"), and runs a line on the last few of them without opening anything, for a price shown first. That is the moment a person sees what a line does, on their own code, before turning anything on.

**6. The pitch.**

A software factory that a swarm of coding agents works in: **lines where every station is checked and priced, that keep working when you close the lid, in a tool you own.** This point first said that Genba is not "a software factory". The owner decided otherwise on 10 Dec (Decided, 9).

## Against Factory

**How far the check went.** I have now read 21 of about 190 pages of Factory's public documentation (added today: the app, running on your own machines, running inside your own cloud, isolated networks, identity and roles, delegations, the dashboards, readiness, automations). I have not used the product. "Not found" below does not mean they do not have it.

Where Factory is ahead, and will stay ahead:

- **Breadth.** A desktop app, the web, mobile, a terminal. Work starts from Slack, Linear, Jira, Microsoft Teams and Google Chat, not only GitHub.
- **Any model**, including a person's own keys and local models.
- **An orchestrator** that splits a large goal across many agents (Workstreams, Missions).
- **A marketplace** of ready-made automations (Ticket to PR, PR Reviewer, Error Triage, QA, security review, incident response), and one that drafts an automation from a sentence.
- **Enterprise identity**: SSO, directory sync, three roles, service accounts.
- **Review inside the app**: preview what was made, comment on a line of a diff, merge.

Where Genba can be ahead:

| | Factory | Genba |
| --- | --- | --- |
| Run it yourself | Their control plane always. Your own cloud only through sales (OpenCompute). The offline build is not on public download. | Open source. One command on a laptop, one container on a server. |
| What repeats | One prompt in one session | A line of stations, each with a condition to pass |
| When your machine is off | Work on your own machine stops; their cloud computers keep going (paid) | Lines keep going on Sensei |
| What moves an item on | The agent says it is done | A run that ends verified, with what it checked and what it is not sure of |
| Limits | Runs an hour, monthly credit caps a person | Dollars an item and a day, items at once |
| A try that changes nothing | Not found | On your own last issues, priced first |
| The line | Kept in their app | A file, reviewed like code |
| Earning more freedom | Autonomy levels a person sets | Offered with the line's own numbers; a revert takes it back. At the top the merge is offered to a person: a line never merges by itself |
| What each item cost and why | Analytics by person and model | A receipt for each item: stations, evidence, cost, outcome |
| Learns the project | Not found | Outcomes are told to Sensei; the project's model is trained on verified work |
| Price | $20 a person a month and up, or free with your own inference | Free; pay Sensei for the runs |

What Genba takes from them: starting points to pick from, a pause that says why, a check of the repository before a line is turned on, a line drafted from a sentence, and the three plain roles.

What Genba does not try to match: other models, a chat with an agent, a desktop or mobile app, a chat tool (Slack, Teams) as a place to start work. Sensei's own questions already reach people in Slack and email. Linear and Jira as places work comes from are in the plan now (Sources, below).

## What it looks like

Mock-ups with made-up data, to agree on the shape before anything is built. Redrawn on 4 December after your note: the first set was text and numbers in tables. This one is a picture you can read from across the room, with the numbers behind a click.

**Three rules for every page.**

- **The picture is the page.** A line is drawn as it is: work comes in on the left, moves along a belt through its stations, and leaves on the right. Colour says the state. A number appears only where a picture cannot say it.
- **Click to go closer.** Floor, then a line's station, then one item. Each step opens what you clicked, in place, with the line still in view above it. The controls live at the level they act on.
- **Tabs, not one long page.** Across the top: Floor, Needs you, Numbers, Sources, Settings. Inside a station: Now, History, Rules. Inside an item: Journey, The change, On Sensei.

**The floor.** One lane a line. Where the work comes from is on the left (GitHub Issues, Linear, Jira, failing checks) with what waits there. Each station is a machine with a lamp: purple working, amber needs a person, red stopped. The small squares on a station are the items on its bench. Boxes on the belt are items moving. On the right, what was merged today.

![floor](../design/1-floor.png)

**A station, opened.** Click Build and it opens: what waits, the items on its bench with what each is doing now, what passed and what was sent back. The controls of that station are beside it: pause it, how many at once, the most an item may cost, ask me before it passes, send one by hand, stop it. Under it, four small charts.

![station](../design/2-station.png)

**An item's journey.** Where it came from, each station it passed with its time and cost, where it stands now, and what is still ahead. The change is shown by its size, file by file. If it waits for you, the answer is three buttons.

![item](../design/3-item.png)

**Start where the work already is.** Three clicks: where the work is, which of it, what should happen to it. The tracker's own columns are shown, so "which work" is a click on a column and a label. A line can also take whatever is assigned to Sensei in the tracker.

![start](../design/4-start.png)

**The try.** Before anything is turned on, the line runs on three real issues and opens nothing. This is the moment of value: two would be pull requests now, one stopped to ask a good question, and it cost $1.92.

![try](../design/5-try.png)

**Numbers.** Charts, not tables: what came out each day, where items go and where they fall out, what a merged pull request costs, and where the time goes (mostly waiting for a person).

![numbers](../design/6-numbers.png)

The source of the pictures is `design/build.cjs`. In the real thing the belts move, a working station turns, and a box travels from station to station as its run moves on Sensei.

**Needs you.** Each thing that waits is a small picture of its line with the station that asks lit. The answer is one journey, what was checked, the size of the change, and three buttons.

![needs you](../design/7-needs-you.png)

**Many lines.** Past a handful of lines the floor sorts by what needs someone, not by repository. A line that waits for a person or stopped is a card that says so in words, with its stations named and the one that asks lit. A line that flows is a tile: its name, the boxes on it now, and what came out today. Quiet lines are a row of names. Seventeen lines fit on one screen. (A first drawing folded each line to an unlabelled strip. The owner found it confusing, and it was.)

![many lines](../design/9-many-lines.png)

**Team and server.** Who each station asks is a line drawn from the station to the person. A role is one, two or three bars.

![team](../design/8-team.png)

What makes it good to use, beyond the pages:

- **Nothing to set up.** No key to paste on a machine that has `sensei` signed in. No database to install.
- **Live.** Pages follow Sensei's event stream. Nobody refreshes.
- **Keyboard first.** `⌘K` goes anywhere and does anything ("pause billing", "send #482"). `A`, `C`, `R` answer.
- **One sentence for every state.** A line that stopped says why, on the floor, beside the station that stopped.
- **It says who keeps a promise.** Each limit shows that Sensei keeps it.
- **The same thing in a terminal**: `genba status`, `genba send`, `genba pause`, for people who live there.

## Two ways to run it

| | On this machine, only you | On a server, for the team |
| --- | --- | --- |
| Start | `npx @senselab-ai/genba` | One container, one volume, one secret |
| Sign-in | The `sensei` command's sign-in is found; without it, a sign-in in the browser | Each person signs in with Sensei. Nobody has a password in Genba |
| Who it listens to | This machine only. It refuses any other address | Its address, over HTTPS, signed-in people only |
| Lines run as | You | A key of the project, not a person |
| An answer is sent as | You | The person who answered |
| Who is asked | You | Whoever the line names; a line that stops itself names someone too |
| Lines are kept | `lines/` in the folder | The same folder on the volume, or a git repository the server reads (then a change is a pull request) |
| What each may do | Everything | See; answer and send items; change lines and limits. It follows the role on Sensei and an admin can lower it |
| When it is off | Lines keep working. The pages catch up when it is opened | The same. Questions still reach people by email and Slack |
| Upgrade | Run the command again | Pull the new image. Its data file moves forward by itself |
| Lose its data | Nothing is lost that is not on Sensei or in `lines/` | The same |

What stays the same in both: the pages, the files, the commands.

What only Genba keeps, and so is lost with its data file: the history of what each line was allowed to do and why, and which line stopped itself when. Everything else is read again from Sensei. Stage 0 checks that this is true.

## How it works

**A line is a file.**

```yaml
# lines/issues-to-prs.yaml
name: Issues to pull requests
repo: acme/app
starts_when:
  issue_labeled: genba
  from: people who can push
stations:
  - name: Triage
    agent: triage
    passes_when: the ask is clear
  - name: Build
    agent: build-fix
    passes_when: the tests pass
  - name: Review
    agent: review
    asks: ana@acme.dev
limits:
  at_once: 3
  a_day: $25
  an_item: $4
may: open_pull_requests   # propose_only | open_pull_requests | merge
```

`may: merge` does not mean the line merges. It means the merge of each pull request is offered in Needs you, a person allows it, and GitHub merges it when the branch's own rules are met. `docs/merging.md` has all of it.

**Turning a line on writes it to Sensei.** The stations become one saved agent with steps. What starts it becomes a schedule, or a label on the repository. From then on Sensei runs it.

**An item is one run of that agent.** Each station is a step: a run of its own, with its evidence, its cost and its page on Sensei. A step that waits for a person is a question in Needs you, and in the person's email or Slack.

**Genba reads.** It lists the line's runs, follows their events, and builds the floor, the receipts and the numbers from them. It writes to Sensei only when a person does something: sends an item, answers, pauses, changes a line, says how a pull request turned out when Sensei does not already know.

**What needs Genba to be open.** Only the softer rules: stopping a line after the same failure three times, offering a line more freedom, lowering it after a revert. They are applied when Genba is next open, and the page says so.

**Trying a line.** A dry run on Sensei: the change is made and tested, and no pull request is opened. It costs credit, so the estimate is shown first.

## What Sensei has today, and what is missing

Read in the code on 4 December. Stage 0 checks each against the live service with nothing but a key.

| Genba needs | Today |
| --- | --- |
| A line of stations that runs by itself | Yes. An agent with steps; each step a run of its own; conditions between steps; a step can wait for a person |
| Saved, versioned lines | Yes. Saved agents keep their versions |
| A line on a schedule | Yes. Schedules run a saved agent and keep going when the key that made them is gone |
| A line started by a label | Partly. The `sensei` label starts one plain run on the issue, with a monthly cap a repository. It cannot start a saved agent, and there is one label a repository |
| The runs of one line | Yes. Runs can be listed by agent and by parent |
| What a station checked, what it cost, what it asked | Yes, on each run |
| Answer a question, as the person | Yes with that person's key |
| A try that opens nothing | Yes |
| Tell Sensei how it turned out | Yes |
| What an item may cost | Yes, up to $50 a run |
| What a line may cost a day; how many of its items at once | Partly (checked in the code after your note). A saved agent has a limit for each run: dollars, minutes, steps. A routing rule has a daily and a monthly cap (Team plan), but it counts only the calls that rule sends to other models, and when it is reached the calls go back to Sensei: it does not stop work. Runs started by a label have a monthly cap a repository. An account has 20 live runs. So one item is limited today; a line's day and its items at once are not |
| The open issues, pull requests and failing checks of a connected repository | No. Sensei's GitHub App sees them; the public API does not show them |
| Work that comes from Linear or Jira | A run can already read and change them: a project connects any MCP server as a tool, and both have one. Nothing starts a run from them, and nothing lists what waits there |
| What became of a run's pull request | To check. The dashboard knows it; I did not find it on the run in the public API |
| Sign in from another program | To check. Sensei has a sign-in for tools that cannot hold a key; whether Genba may use it is not checked |
| Stations on a team's own runners | No. A pool of own runners takes one task at a time, not an agent with steps |
| Say that a run came from Genba | No. Only names from a fixed list are kept |

Asked of Sensei, for everyone, in the order Genba needs them:

1. **Sources** (the section below): start a saved agent from GitHub Issues, Linear or Jira; read what waits there. The rule that starts a line carries the line's cap (a day, a month) and its number at once. That is today's label and its monthly cap, grown: not a new kind of budget.
2. A pull request's fate on its run.
3. Sign-in for another program.
4. Steps on a pool of own runners.
5. A name for where a run came from.

None is built without your word. Stage 0 says which are needed for Stage 1 and which can wait.

## Sources: starting from where the work is

The full plan and its pressure test are kept with Sensei, not in this repository. This section is the short form.

Your note: let people connect Jira, Linear or GitHub Issues and start a line from there, in a few clicks, with value right away. I agree, and it belongs in Sensei, not in Genba, for three reasons. A tracker tells us about new work by calling an address, and a laptop has none. The sign-in to a tracker is a secret that should live in one place. And then Sensei's own board, the command line and every tool get it too.

**What a source is.** A place work comes from, connected to a project once.

- **Read.** What waits there, by the tracker's own columns, labels and assignee. This is what the "which work" step and the try are drawn from.
- **Start.** A rule: when an item gets this label, moves to this column, or is assigned to Sensei, start this saved agent with the item as its input. The rule has the line's cap and its number at once.
- **Write back.** One comment on the item that says where the run stands, edited in place (as on GitHub today), the pull request linked, and the item moved to the column the team chose.
- **Who may ask.** As today on GitHub: only someone who could have started the run themselves. On Linear and Jira that is a member of the workspace whose address is a member of the Sensei project. Anyone else's item is left alone, and the comment says why.

**The three, in the order I would build them.**

| | What exists | What is new | Size |
| --- | --- | --- | --- |
| GitHub Issues | The App is installed, sees issues, and a label already starts a run | The label starts a saved agent (a line), more than one rule a repository, the list of what waits | Small |
| Linear | Nothing | Sign in with Linear, as an app of the workspace. Linear has a place for agents: an issue is assigned to the app like to a teammate, and the person keeps owning it. Their events reach us at an address | Medium |
| Jira | Nothing | Sign in with Atlassian. An app like ours registers for events itself, at most 5 a person, and they lapse after 30 days unless renewed, so there is a renewal job to run | Larger |

Checked today in their documentation: Linear's agents (assign and mention, `actor=app`) and Jira's rules for events. Not checked: what Linear and Jira ask of an app before it can be offered to other workspaces, and GitLab issues (Sensei already connects GitLab repositories).

**The first five minutes, with a source.** Connect Linear (one sign-in). Click the Todo column and the label "bug". Pick "Fix it". Press Try: three real issues go down the line, nothing is opened, nothing in Linear changes. Two come out as changes with their tests passing, one stops with a question. Then "Turn the line on". That is the whole of it, and it is the two pictures above.

**What can go wrong, and what holds it.**

- *Someone outside the team writes an issue to steer Sensei.* Only a member's item starts a run; text is data; the cap and "never merges until a person lets it" bound the rest.
- *A label put on 200 issues at once.* The number at once and the day's cap are on the rule, kept by Sensei. The rest wait and the comment says so.
- *The same item started twice* (an event delivered again). One live run an item, as on GitHub today.
- *A tracker that is down or a sign-in that lapsed.* The line shows it on the floor, on the dock where the work comes in, and starts nothing.

## Safety

- **Secrets.** On a person's machine the sign-in is the `sensei` command's own, read where that command keeps it. On a server the project's key comes from a file or the environment. Neither is ever shown, logged or written to Genba's data file. A person's sign-in on a server is kept encrypted and is only used to send their own answers.
- **Local by default.** On a person's machine Genba listens on that machine only. A server refuses to start without an address, HTTPS and sign-in.
- **Issue and pull request text is untrusted.** A line starts only from someone who can push to the repository (Sensei's rule, not Genba's). The text reaches the agent as data. The limits in dollars and "never merges until a person lets it" bound what a bad issue can do.
- **Usage events, and nothing else.** Genba calls Sensei and nothing else. It records what was done in it (a line turned on, an item answered, a page viewed) and sends that to Sensei with the person's key. An event never holds the text of an issue or a pull request, code, file names, instructions, what a person typed, an email address or the key. They are on unless turned off with `GENBA_TELEMETRY=off`, `DO_NOT_TRACK=1` or the switch in Settings, and a demo never sends any. [telemetry.md](telemetry.md) lists every event. Looking for a new version is off unless a person turns it on.
- **Stop all lines** pauses the lines on Sensei, so it holds after Genba is closed. A schedule can be paused through the API today. A label cannot (it is turned off in the repository's `sensei.yaml`), so pausing a rule that starts a line is part of Sources.

## Stages

**Stage 0. Prove the new shape with a script.** No pages. On dev, on a trial repository that is not amfs or amfs-internal, with only the published SDK and a key.

- **The line:** one saved agent with three steps (Triage, Build, Review) that ends in a pull request.
- **Started three ways:** by hand through the API, by a schedule, and by a label (as far as the label goes today).
- **With nothing listening:** the script exits after starting an item and comes back later to read what happened. That is the laptop with its lid closed.
- **The items:** 5 small real issues.
- **What it proves:** each row of the table above; that a step can carry the branch or pull request of the step before it; that a question asked by a step is answered through the API as a person; that the floor, a receipt and a line's numbers can be built from Sensei alone, with no data of Genba's own; the cost of an item.
- **And the five things only Sensei gives:** the tests ran on Sensei's side; a step moved on evidence; each item has a real price; the outcome was taken; a person was reached.
- **The ceiling:** $2 a run and $40 in all. The script counts what the runs report and starts nothing more at $40. An estimate comes before any spend.
- **What it leaves behind:** up to 5 pull requests and their branches on the trial repository, three saved agents, one schedule (removed at the end), and the runs in the dev project.
- **What it needs from you:** the repository's name; the repository connected on dev (`sensei repos connect`); 5 small issues on it.
- **What comes out:** the list of gaps in order, the cost of an item, and a go or no-go for Stage 1. If steps cannot carry a pull request forward, the fallback is the earlier design (Genba starts each station), and the plan says what that costs.

**Stage 1. The smallest thing worth running, for one person.**

- `npx @senselab-ai/genba`, the sign-in found or made, the Start page with what it found.
- Start where the work is: GitHub Issues first (it needs the first part of Sources), then Linear. Three shapes of line to pick from: fix it, reproduce it first, only sort it. Each with a try on real issues.
- Lines as files, pushed to Sensei.
- The floor as a picture, a station opened, an item's journey, Needs you.
- Pause, and Stop all lines.

**Stage 2. For a team.** The container, sign-in with Sensei, the three levels of what a person may do, lines from a git repository, who is asked, the Team and server page.

**Stage 3. Trust and reach.** What a line may do, offered with its numbers, up to the step where the merge of each pull request is offered to a person (built: `docs/merging.md`). A line never merges by itself. Reverts counted, and a revert takes the top step back (built). A line that stops itself. Jira. The Numbers tab. A line drafted from a sentence. The commands in a terminal.

**Later, maybe.** One line feeding another. Starting points from other people. Sensei as the model inside the other open-source projects below.

Each stage is pressure tested before it is built, and its real pages are looked at in the whole window at 1280x800 and 1024x640 before anything is pushed.

## Open-source projects with the same idea

Found while checking names. All are young and small, and all drive a coding agent's command line on the person's own machine or in containers. I read their README, not their code.

| Project | What it does |
| --- | --- |
| [Shikumi](https://github.com/theninjadojo/software-factory) | A labelled issue goes through six role agents and comes out as pull requests. Its agents have no network, so they cannot run tests. |
| [Hangar](https://github.com/timoknapp/hangar) | Copilot workers on your hardware: triage, build, your tests, a critic, a draft pull request. Keeps receipts. |
| [g23polar/factory](https://github.com/g23polar/factory) | Claude Code agents from intake to merge. Your own checks decide. |
| [Shuttle](https://github.com/savitharaghunathan/shuttle) | Pipelines of stages with several agent runtimes, from an issue to a pull request. |
| [Kōbō](https://github.com/loicngr/kobo) | A self-hosted workspace for Claude Code and Codex. |
| [KaaS-team/factory](https://github.com/KaaS-team/factory), [ai-sdlc-factory](https://github.com/ai-sdlc-factory/ai-sdlc-factory) | Tickets to reviewed pull requests through role agents. |

All of them must stay running for work to move, and all run generated code where they run. Genba does neither. That is the difference to show first.

## The name

**Genba** (現場), chosen on 4 December. Free on npm when checked. "Genba AI" is a product for real factories, and genba.ai was bought in 2022. No trademark search was done, and a native speaker should read the name and the mark (現) before they are used.

The label that starts a line is `genba`. The command is `genba`.

## Decided

1. **Home and licence.** Its own repository, `br-raia/genba`, on the owner's GitHub account (4 Dec), Apache 2.0. Private while there is only a plan in it; making it public is his step.
2. **Stack.** TypeScript end to end, with the published JavaScript SDK (`@senselab-ai/sensei`, 0.3.0 on npm today).
3. **Where line files live.** In the person's copy, under `lines/`.
4. **Stage 0 on dev.** Yes. The owner names the trial repository (not amfs or amfs-internal).
5. **The name.** Genba.
6. **The shape (4 Dec).** Sensei runs the lines as a saved agent with steps. Genba is the control room.
7. **Sensei additions (4 Dec).** May be planned once Stage 0 says which are needed. A plan only: nothing is built without the owner's word.
8. **Direction of the pages (4 Dec, owner's note).** Picture first, fewer words and numbers, tabs, a factory you can click into. Work starts from Jira, Linear or GitHub Issues in a few clicks.
9. **What Genba is (10 Dec).** A control room for a software factory that a swarm of coding agents works in. Each step of a line is worked by an agent of its own, and issues do not wait for each other. The README opens with it.

For you to decide now:

- **The new pictures.** Whether this is the direction, and what to change.
- **Sources in Sensei.** Whether to plan it as its own piece of work now, and which source after GitHub Issues: Linear (my recommendation: smaller, and it has a place for agents) or Jira.
- **Telemetry.** Decided since: the owner wants usage events. They are on by default, can be turned off, and are described in [telemetry.md](telemetry.md).

## What I am not sure about

- **Whether steps are enough for stations.** The whole new shape rests on it. I read that steps exist and what they can do; I have not run a line of three repository-changing steps that hand a pull request to each other. Stage 0 is for that.
- **How a line feels when a label can only start a plain run.** Until Sensei lets a label start a saved agent, a line started by a label is a line of one station. Schedules and by-hand are whole today.
- **Sign-in on a server.** If Genba cannot use Sensei's sign-in, a team server needs its own, and "nobody has a password here" is not true in Stage 2.
- **The numbers in the mock-ups.** "Kept by Sensei" beside a day's limit and items at once is what the design needs, not what exists today.
- **How much the picture holds.** Drawn now for seventeen lines. Past about forty the tiles need a scroll or a second level (repositories that fold). Not drawn. A line of eight stations is not drawn either: the full drawing of a line has room for five. The "who is asked" picture reads at five people and three lines; at thirty people it needs a filter by line.
- **Being offered inside Linear and Jira.** A team can connect its own workspace early. Being listed for everyone has a review on their side that I have not read.
- **Whether a second place to look is welcome.** Sensei's own board shows runs, questions and cost. Genba shows lines. If people only ever want one page, the answer is to bring lines to the board, and Genba is then the open example of how to build on the API.
