# Using Genba

This page goes from nothing to a first pull request. It has eight steps: look at the demo, make an account on Sensei, connect a repository, sign in, make a line, try it, turn it on, and decide on its first issue.

Sensei runs the agents and Genba is where you write the lines and watch them, so you need both. Genba is free and open source. Sensei is a hosted service with an account.

The pictures of Genba on this page are of the demo, with made-up data.

## What you need

- Node 20 or newer.
- A repository on GitHub that you can push to. It should have tests, because Sensei checks a change by running them, and a few open issues to try a line on.
- An account on Sensei. Step 2 makes one. A new account needs no card and starts with a credit.

## 1. Look at the demo

```
npx @senselab-ai/genba --demo
```

The demo shows four made-up lines at work. It needs no account and nothing leaves your machine. `--demo=first` starts before the sign-in and walks the same steps as this page.

## 2. Make an account on Sensei

Genba has no accounts of its own. You sign in to it with your Sensei account, and what the agents do is charged to that account's credit.

Make the account at [sensei.sense-lab.ai/signup](https://sensei.sense-lab.ai/signup), with Google, GitHub, or an email address and a password.

![Sensei's page to create an account: Google, GitHub, or an email address and a password](pictures/guide-sensei-create-account.png)

## 3. Connect your repository to Sensei

Sensei has to be let in to a repository before a line can read its issues or open a pull request there. You do this once for each repository, on Sensei:

1. Open [sensei.sense-lab.ai/sensei/runs](https://sensei.sense-lab.ai/sensei/runs) and press Connections.
2. Under Repositories, press Add, and continue to GitHub.
3. On GitHub, choose the owner and the repositories that Sensei's App may reach. You come back to Sensei.
4. On Sensei, pick the repository from the list of the ones you can push to.

Connect it through the App. A repository that is connected with a token can be read and pushed to, but nothing can start from its issues, so Genba lists it and does not let you choose it.

A line starts when an issue gets a label, and Genba cannot make a label. Make one on GitHub now, under Issues, then Labels. This page uses `genba`.

## 4. Start Genba and sign in

Start Genba in a folder of its own. It keeps each line there as a file in `lines/`.

```
mkdir my-factory
cd my-factory
npx @senselab-ai/genba
```

Genba listens on your machine only, prints its address, and opens it in the browser. The first page asks you to sign in to Sensei.

![Genba's sign-in page: with the sensei command, or with a key](pictures/guide-sign-in.png)

There are two ways, and either is enough.

With the `sensei` command. Install it once:

```
curl -fsSL https://runs.sense-lab.ai/install.sh | sh
```

`uv tool install senselab-sensei` and `pipx install senselab-sensei` install the same command. Then run `sensei login` in another terminal on the same machine. Sensei opens in your browser. Sign in there and press Connect. The first time, it asks for your name and the tools you use, and shows its Terms. Back in Genba, press "I did. Look again".

With a key. On Sensei, open [Keys](https://sensei.sense-lab.ai/sensei/keys) and create one. Paste it under "A Sensei key" and press "Save the key". Genba saves it where the `sensei` command keeps its key, in `~/.config/sensei/config.json`, and never shows it again.

Genba also reads `SENSEI_API_KEY` if it is set when Genba starts.

Once you are signed in, Home says there is no line yet.

![Home with no line yet: the six steps to a first pull request, and "Set up a line"](pictures/guide-home-no-line.png)

## 5. Make a line

Press "Set up a line". Nothing runs, and nothing changes on GitHub, until you turn the line on.

First choose the repository. It is listed when it is connected to Sensei through the App.

![Step 1 of the setup: choose a repository](pictures/guide-choose-repository.png)

Then choose what Sensei does with an issue. Each choice is drawn as its steps:

- "Fix it" sorts the issue, makes the change with its tests, and asks a person before anything is pushed.
- "Reproduce it first" writes down how to see the bug, proves it with a failing test, fixes it, and asks a person.
- "Only sort it" says what kind of issue it is and which labels would fit. It changes nothing.

Give the line a name and the label that starts it, and press "Save the line". The line is saved turned off, as a file in `lines/`. If the repository does not have the label yet, the page says so and links to the repository's labels on GitHub.

![Step 2 of the setup: what Sensei does with an issue, the line's name, and the label that starts it](pictures/guide-what-it-does.png)

## 6. Try it on a few issues

A try is a rehearsal. Tick one to five open issues. The page says the most the try can cost before you start it. Sensei works on each issue and shows what it would have opened. No pull request is opened and no issue is changed.

![Step 3 of the setup: three issues ticked, and the most the try can cost](pictures/guide-try-pick-issues.png)

When the try has finished, the page says how many issues it worked on, and has a card for each.

![A finished try: it worked on 3 of 3 issues, and nothing changed on GitHub](pictures/guide-try-finished.png)

Read what the tests showed on each card. "1 new test passes, and fails without the change" means the new test proves the change. "It passes without the change too, so it does not check it" means the tests pass and nothing proves the new code.

If the try is not what you want, press "Change the line first", change the line, and try again.

## 7. Turn the line on

Press "Turn the line on". Genba lists what it will make on Sensei, and nothing changes there until you press "Do this and turn it on".

![Turning a line on: what it makes on Sensei, and the button that does it](pictures/guide-turn-on.png)

From then on Sensei runs the line. It keeps working when Genba is closed.

## 8. Give it an issue, and decide

Give the line its first issue from the setup page, or put the line's label on an issue on GitHub. This is for real: it can end in a pull request.

![Step 5 of the setup: give the line its first issue, or let the label start it](pictures/guide-first-issue.png)

Sensei works on the issue. When the change is ready it stops and asks you, before any pull request is opened. Home says an issue is waiting, and so does Needs you.

![Home when an issue waits for you](pictures/guide-home-waiting.png)

Open the issue. Its page shows what was asked, what was checked, the change, and three answers:

- "Open it" has Sensei open a pull request with the change.
- "Say what to change" has Sensei work on it again with your words, and ask you again.
- "Do not open it" drops the change. The issue stays as it is.

![An issue that waits for you: the three answers, what was checked, and the change](pictures/guide-decide.png)

After "Open it" the page links to the pull request. Reading it and merging it on GitHub is yours.

![An issue after its pull request was opened](pictures/guide-pull-request.png)

## After the first pull request

- Needs you lists everything that waits for a person, from every line.
- Work lists everything the lines worked on. Numbers counts what they finished, what it cost, and what became of the pull requests.
- Settings lists the limits of each line: how many issues it works on at once, and what it may spend on one issue, in a day and in a month. Open a line to change them.
- "Stop all lines" in the top bar pauses every line.
- A second line is made the same way, from "New line" on Home. [sentence.md](sentence.md) says how to draft one from a sentence.
- [The README](../README.md) has the commands, a line's file, and what a line may do. [merging.md](merging.md) is about lines that may offer a merge.
- [server.md](server.md) says how to run Genba on a server for a team.

## If something is not as this page says

- The repository is not listed in step 5, or cannot be chosen. It is not connected to Sensei, or it is connected with a token. Go back to step 3.
- An issue in the list cannot be ticked. The list says why beside it. Sensei starts only on an issue whose author can push to the repository, and not on one it already works on.
- The label on an issue starts nothing. Check that the line is on, that the repository has the label, and that it is the label the line names.
- Genba says Sensei refused the key. Sign in again, with either way of step 4.
- Sensei says your role can read runs but not start them. Ask an admin of the account for the developer role.
