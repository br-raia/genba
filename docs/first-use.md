# The first use, and every day after

This is the design Genba's pages are built from. It starts from the people who use Genba and what each came to do. The pages follow from that. It ends with the walk from the first minute to the first pull request, and with what was found when people walked it, the last of them clicking the wrong thing at every step.

Everything here is built, and pictured against the demo's made-up Sensei.

## Who uses Genba, and what each came to do

**The person who sets it up.** A lead or a founder, an admin of the project. "I have small issues nobody gets to. Turn them into pull requests I can trust, without me watching it, and without surprises in my repository or on my bill." In the order it happens:

1. Find out safely whether it works on my code. That is the try.
2. Put it to work. Turn it on, give it an issue.
3. Decide when it asks me.
4. Get the pull request and merge it.
5. Stay in control: stop it, limit it, see what it costs.
6. Decide whether it gets more work or more freedom.

**The teammate who reviews.** A developer, invited after the line runs. "Something waits for me. Show me what was asked, what was done and the proof. Let me decide in a minute and get back to my work." This person never sets anything up, and often arrives from a link to one issue.

**The person who only looks.** A manager, or someone an admin set to see only. "What is it doing for us, and what does it cost." This person may not act, and each place an action would be says who can.

## The five questions

A person opens Genba with one of these, the most frequent first. Home answers the first three, in this order, top to bottom. The top bar has one word for each.

1. **Do I need to do anything?** During setup the answer is the next step of the path. After setup it is what waits for me. When nothing does, the page says "Nothing needs you" and what happens by itself. Top bar: Home, and Needs you.
2. **What is it doing right now?** The work under way: the picture of each line, and each issue that is being worked on with the step it is at, what that step says it is doing, and a clock. Top bar: Home.
3. **What did it do?** What ended, newest first: pull requests with their link and whether they were merged, issues that were stopped and why, failures, and tries, marked as tries. Top bar: Work.
4. **Is it worth it?** Top bar: Numbers.
5. **I want to change how it works.** The page of the line. Top bar: Lines, and Settings for what is not of one line.

## What every page does

- One headline says the state in plain words. One sentence says what it means. One action is the next thing to do, with a sentence that says what pressing it does. When there is nothing to do, the page says so and says what will happen by itself.
- A page has one main button, the filled one. Everything else is a plain button or a link.
- The page of one issue is that issue's story, readable from top to bottom by someone who was not there.
- Words a newcomer knows carry the sentences: issue, pull request, tests, cost, step. The words of Genba's own are few (line, try), and the page teaches each before it uses it.
- Nothing a person did is lost from view. A try, a line that is saved and not on, an issue that was stopped: each has a place on the path, on the line's page and in Work.
- A person who arrives in the middle is told where they are: every page under the top level shows its place (Home, the line, the try, the step or the issue).
- A person who may not act sees everything, and is told once, in the place the action would be, who can.
- A list shows a page of its rows, never all of them, and says why it is empty when it is.

## The words

One word for one thing, on every page, in what the server says and in what the command line prints. The older words are kept only where they are the name of something a person types or a program reads.

| Before | Now |
| --- | --- |
| `item` | issue |
| `station` | step |
| `Floor` | Home |
| `on the line` | being worked on |
| `journey` | story |
| `came out` | finished, or "opened pull request #12" |
| `sent back` | stopped |
| `Sources` | Repositories, a part of Settings |
| `Start` | Set up a line |

"Line", "try" and "Genba" stay.

A line that was saved, or tried, and never turned on is "Not turned on yet". "Off" is only a line somebody turned off. A line a person paused is "Paused", one Sensei paused is "Paused by Sensei", and one that stopped after the same failure three times is "Stopped itself".

**What keeps the older word, because it is a file format or the API.** Renaming these would break people's files, scripts and bookmarks.

- The keys of a line's file: `stations`, `an_item`, `starts_when`, `passes_when`, `changes_repo` and the rest.
- The fields of the API's JSON: `items`, `station`, `stations`, `on_the_line`, `out_today`, `sent_back`, `came_in`, `came_out`, `where_items_go`, `minutes_for_an_item`, `cost_of_an_item`, `why_it_sends_back` and the rest.
- The addresses of the API (`/api/items`, `/api/lines/:line/stations/:station`, `/api/sources`) and the address of an issue's page (`/items/:id`).
- The names of states in the API: of an issue `out` and `sent_back`, of a line `not_pushed`, `quiet` and `flowing`.
- The names of pages and the field `station` in the usage events, which the tab Usage events prints as they were recorded.
- The commands and flags of the command line.
- What Genba sends to Sensei as the instructions of a step. Sensei's models read these, and a line that is on is compared with them, so other words would make every line that is on look changed.

## The top bar

Home, Needs you, Work, Lines, Numbers, Settings.

| Word | Leads to | Also holds |
| --- | --- | --- |
| Home | `/` | |
| Needs you | `/needs-you` | |
| Work | `/work` | one issue (`/items/:id`), one try (`/tries/:id`) |
| Lines | `/lines` | one line (`/lines/:id`), one step (`/lines/:id/steps/:step`), the setup (`/start`) |
| Numbers | `/numbers` | |
| Settings | `/settings` | the repositories (`/settings/repositories`) |

Making a line starts from Lines ("New line") and from Home. Connecting a repository is in Settings, and Lines links to it ("Repositories").

Addresses from before still open: `/start` is the setup, `/sources` is the repositories, and `/lines/:id/stations/:step` is the step.

## The pages, and which question each answers

| Page | Address | Who | Question |
| --- | --- | --- | --- |
| Home | `/` | all three | 1, 2 and 3 |
| Needs you | `/needs-you` | the teammate, the person who sets it up | 1, as a list |
| Work | `/work` | all three | 3, all of it |
| One issue | `/items/:id` | all three, the teammate most | the issue's story, with the decision on top when it waits |
| A try | `/tries/:id` | the person who sets it up | 1 and 2 for the try, then what it found |
| Lines | `/lines` | all three | 5: which line |
| A line | `/lines/:id` | the person who sets it up | 5 |
| A step of a line | `/lines/:id/steps/:step` | the person who sets it up | 2, for one step |
| Set up a line | `/start` | the person who sets it up | 1, while there is a step left |
| Numbers | `/numbers` | the person who only looks | 4 |
| Settings | `/settings` | the person who sets it up | 5, for what is not of one line |

## The strip "Next"

Under the top bar, a strip says the next step of the path on the pages that do not say it themselves: "Next: try Issues to pull requests on a few issues." with a button and the links "See all steps" and "Hide". It is how question 1 is answered wherever a person wandered to.

The rule: **the strip is a reminder, and never a main button.** What it offers is a plain button. The filled button of a page is the page's own. And where a page says the next step itself, with its own button, the strip stays away, so the step is said once:

- Home, the setup and a try.
- The page of the line the path is about.
- The issue the strip would lead to, and a finished issue of a try.
- Work and Lines while there is no line ("Set up a line" is their own button).
- Numbers while it is empty and says the next step of the one line there is.

The strip goes once the first pull request is open. A person can hide it line by line. Home then says "The reminder of this step on other pages is hidden." under the path, with "Show it again".

## The path

A line has a place on a path. Genba knows the place from what it already keeps: the line's file, its tries, whether it is on, and its issues. Nothing new is written down for it, so a second tab, a refresh, another day and another person all see the same place.

The steps, in order:

1. **Make a line.** Choose the repository and what Sensei does with an issue.
2. **Try it.** A rehearsal on up to five real issues. Nothing changes on GitHub.
3. **Turn it on.**
4. **Give it an issue.** Pick issues in Genba, or put the line's label on an issue on GitHub.
5. **You decide.** Only on a line that asks a person before it opens a pull request.
6. **Pull request.** The first one is open. On a line that changes no repository this step is "First issue done".

Where a line is, and what the path says there:

| Where | Headline | The one action |
| --- | --- | --- |
| No line yet | "There is no line yet." | Set up a line |
| Saved, never tried | "(name) is saved. It is off." | Try it on a few issues |
| Sensei has it from another Genba | "Sensei already has a line named (name)." | Take it over, which shows what turning it on from here would change on Sensei. "Try it" reads "Not before it is taken over: a try would change the line Sensei has." |
| A try is running | "Sensei is trying (name) on 3 issues." | Watch the try |
| The try worked on some | "The try worked on 3 of 3 issues." | Turn the line on |
| The try worked on none | "The try worked on none of 2 issues." | See why |
| On, no issue yet | "(name) is on. It has no issue yet." | Give it an issue |
| On, and paused or stopped | "(name) is paused." | Open the line |
| The first issue is being worked on | "Sensei is working on #471." | none: it says what happens by itself, and links to the issue ("Watch #471"). "Give it an issue" is ticked and "You decide" is lit, with "Not yet. Sensei is still working." under it |
| It waits for you | "#471 is waiting for you." | Look at #471 |
| It waits for someone else | "#471 is waiting for (name)." | none, with a link to the issue |
| The first issues all stopped | "#471 was stopped at Triage." | See why |
| The first pull request is open | "(name) opened its first pull request: #501." For a draft: "(name) opened its first pull request as a draft: #501." | Open it on GitHub |

A step that was skipped says so: a line turned on without a try shows under "Try it" the words "Skipped: it was turned on without a try."

**Which line the path is about.** A line is in setup until one of its issues has a pull request (or, on a line that changes no repository, until one is done). Home shows the whole path for one line: the one that moved last. Up to three more are one row each (the line's name, then "Next: turn on Bugs, reproduced first." and the link "Go on"), and the rest are counted. A team with a hundred lines that all have work behind them sees no path at all.

**When it goes away.** The finished path stays on Home for a day after the first pull request, with what is left for the person and two sentences on how to use the line from now on. A person can close it sooner. Closing it and hiding the strip are kept in the browser, so hiding it for yourself hides it for nobody else.

## Home

Three parts, each under a small heading that is the question in three words.

1. **Needs you.** The path, while a line is in setup. Under it, or alone once setup is behind: what waits for you as rows (the issue, what is asked, how long it has waited, and a button that leads to it), the first three with a link to the rest. When nothing waits: "Nothing needs you." and one sentence on what happens by itself. Someone who may only see is told "You can see what the lines do. Nothing is asked of you." and who can change that.
2. **Working now.** Each issue that is being worked on: its number and title, the step it is at, what the step says it is doing, and a clock that counts. A try that is running is here too, marked as a try. Under them the picture of each line. When nothing is being worked on, one sentence says what starts the next issue: "Issues to pull requests starts when an issue gets the label genba, or when you give it one." A line that is paused does not say what would start it: "Issues to pull requests is paused, so it starts nothing."
3. **What it did.** The last eight things that ended, newest first, each a row that opens the issue: "Opened pull request #501" with the link to GitHub and whether it was merged, "Stopped at Triage" with the reason, "Failed at Build" with the reason, and tries marked "a try". The heading has the link "Everything, in Work". When nothing ended yet, one sentence says so and what will be listed.

With more than four lines the pictures give way to the sorted view of lines. Parts 1 and 3 stay.

**The one main button of Home** is in its first part, where the eye lands. It is the path's button while a line is in setup. Once setup is behind it is the button of the first thing that waits for you. The buttons in the pictures of the lines ("Answer", "Resume") are plain ones. When nothing waits there is no main button, and the page says that nothing needs you.

**The demo.** In the made-up world a line a person just made gets no issue by itself. Its first issue is the person's to give, as it is for real. After that the demo feeds it.

## Needs you

A list on the left, the one that is open on the right. What is open says what waits in one sentence and has the buttons: the three answers for an issue, the merge to allow for a pull request, the offer for a line that can do more. For a line that stopped itself the sentence says to look at the last issue first and then resume the line, so "Look at #428" is the main button and "Resume the line" is the plain one beside it.

An issue that was answered is not asked about a second time. Sensei shows the whole issue as waiting for a moment after its answer. Genba reads its steps, sees that none of them waits, and takes it for what it is: being worked on. It leaves the count and the list at once. If the list is slow to come, the open panel says what became of the issue ("Sensei is working on it, at Build." or "A person said no. Sensei is stopping it.") and "It does not wait for an answer any more. It leaves this list in a moment.", with no answer to press.

## Set up a line

One flow of five steps, one in focus at a time. A step that is done is one line that says what was chosen. A step that is ahead is one line that says what it will be.

1. **Choose the repository.** The repositories Sensei can start from. Others are listed with the reason they cannot be used.
2. **Choose what Sensei does with an issue.** Three ready shapes, each drawn as a small line, or a sentence to draft one from. Then the line's name and the label that starts it. The page checks the label against the repository: it says when the label is there, and when it is not it says so, offers the labels that are, and links to where a label is made on GitHub. Genba cannot make a label. "Save the line" saves it, not on.
3. **Try it.** Pick up to five open issues. The button says how many ("Try it on 3 issues"), and the sentence beside it says what a try costs at most and that it changes nothing on GitHub. With no issue ticked the button cannot be pressed, and says what to do first: "Tick an issue first". A person can skip the try.
4. **Turn it on.** What turning on means, in two sentences, then the plan of what is made on Sensei, then the button.
5. **Give it its first issue.** Pick issues and start them for real, here ("Start on #474"). Or the label: which one, whether the repository has it, a link to the repository's issues, and what the person will see next. A line that already works on as many issues as it takes at once says so, once: "(name) already works on 3 issues, which is as many as it takes at once. Give it another when one ends." with the link "See what it works on". No button is shown that cannot be pressed.

**Leaving before "Save the line".** The choices of steps 1 and 2 are kept in the browser: the repository, the shape, the name and the label. Coming back, the setup opens on them and says so: "These choices are not saved yet. This browser kept them from last time. They are saved when you press Save the line in step 2." Saving the line, or "Start over", forgets them. A setup nobody touched keeps nothing and says nothing.

Coming back to `/start` after the line is saved, from anywhere, shows the line in setup at its step, with its last try as the one line of step 3. "New line" is its own button and its own address (`/start?new=1`).

Nothing is under a bar that sticks: the buttons of a step are inside the step, and a long list of issues scrolls inside its own box. In a short window (under 600 pixels high) the lines around the step in focus take less room and the sentence under the page's title is left out, so the step's button is in view without scrolling.

## A try

While it runs:

- Headline: "Sensei is trying (name) on 3 issues." Meaning: "Nothing changes on GitHub during a try. This page updates by itself." A clock counts from when the try began, and when Genba has finished issues of this line to go by it says how long one took.
- The picture of the line, each step with a word under it: how many of the tried issues are done there, and how many are at it now.
- One card an issue. The card says the step the issue is at in that step's own words ("Build: Running the tests"), a clock for that step, and each step of the line as a row that fills in: done with its time, at work, or still ahead.

Genba reads a working issue's steps again every few seconds while a page is open, two issues a round at most, so what a step says it is doing is fresh. It stays inside the few calls a second Genba keeps to.

When it ends:

- The pill above the headline says how it went, and has the colour of that: "A try: all worked" in green, "A try: 2 of 3 worked" in amber, "A try: none worked" in red, "A try: cancelled" in grey. A try that ended is not a success by ending.
- The verdict: "It worked on 3 of 3 issues." What it means: "For each, Sensei made a change that passed the line's checks." What it did not do: "Nothing changed on GitHub. No pull request was opened and the issues are as they were. A try is a rehearsal."
- The one next step, with what it does: "Turn the line on. From then on Sensei works for real on each issue you give it, and asks you before it opens a pull request."
- Each card: what Sensei did in a sentence or two, the files, the proof from the step that made the change ("214 tests pass"), and "Open this issue's story".

Every outcome has its own words: all worked, some were stopped, some failed, none worked (the next step is then "Try other issues", with "Change the line first" beside it, not to turn it on), cancelled, a try that cost nothing, one issue, five. A step where an issue was stopped, failed or was cancelled says so under the picture and on the card. A step of a cancelled issue never reads as still working.

## One issue

The page is the issue's story.

1. **Where it is.** Home, the line, the try when it is of one, the issue.
2. **The state, on top.** One headline, what it means, and what is needed now. When it waits for you the three answers are here, each with what it does: "Open it: Sensei opens a pull request on GitHub with this change." "Say what to change: Sensei works on it again with your words, then asks you again." "Do not open it: the change is dropped and nothing is opened. The issue stays as it is." It is said once that it waits: "It is waiting for you."
3. **What was asked.** The issue's number and title, with the link to it on GitHub.
4. **What was done.** The route through the line's steps as a picture, then step by step in words.
5. **The proof.** What was checked, what Sensei was not sure of, and the change with its files.
6. **What happens after.** For an open pull request: its number, the link to GitHub, and what is left ("What is left is yours: read it and merge it on GitHub. The issue closes then."). A pull request that opened as a draft says so, and what is left starts with marking it ready ("What is left is yours: read it, press Ready for review on GitHub, then merge it. The issue closes then."), because GitHub merges no draft. For an issue of a try: that it was a rehearsal, the way back to its try, and the next step of the path. For a change a person said no to, while the line is on: "If that was not meant, give the line this issue again. Sensei starts over."

In the moment between a no and Sensei ending the issue, the headline is "A person said no. Sensei is stopping it." with "Nothing was opened. There is nothing to do." An issue that was cancelled shows the step it was at as cancelled, not as working, also while that step has not said yet that it stopped.

**After the pull request.** The story goes on, and the pill and the main button follow it:

| What became of it | Pill | Headline | Main button |
| --- | --- | --- | --- |
| Open | Pull request opened | "It opened pull request #501." | Open it on GitHub |
| Its merge can be allowed here | Pull request opened | "Pull request #501 waits for you to allow its merge." | the button of the merge's card |
| Its merge is allowed | Pull request opened | "The merge of pull request #501 is allowed." | none: "There is nothing to do. This page says so when GitHub has merged it." |
| Merged | Merged | "Its pull request #501 was merged." | none |
| A revert is open | Merged | "Its change was merged. A pull request that reverts it is open." | the button of the revert's card, when it can be allowed |
| Reverted | Merged, then reverted | "Its change was merged, then reverted." | none |
| Closed | Closed without merging | "Its pull request #501 was closed without merging." | none |

## Work

Everything that ran, across lines, newest first: the issues a line worked on for real and the issues of tries together. A try is marked as a try and is grey once it ended, since nothing was opened.

- Under the title: "374 issues the lines worked on, newest first. A try is marked as a try." With a filter: "12 of 374 issues fit. Newest first."
- Filters: by how it ended (All, Not ended yet, Finished, Stopped, Failed, Cancelled), "Only tries", and by line. A search finds by an issue's number or a word of its title. The address holds the filter, so it can be kept and sent.
- A row: the number and title, what came of it in a few words ("Opened pull request #286" with whether it is open or merged and the link to GitHub, "Stopped at Triage", "Being worked on at Fix", "Waiting for you at Review"), the reason when it did not get through, the line, and when. A row of a try has the link "Its try".
- It shows fifty rows a page, with "Back" and "Next" and "51 to 100 of 374". The server sends only the page asked for.
- Empty, it says why. With no line: "Nothing has run yet, because there is no line yet. Work is listed here once a line is tried or given an issue." with "Set up a line". With a line and nothing run: "Nothing has run yet. Work is listed here once a line is tried or given an issue." With a filter that finds nothing: "Nothing fits that." with "Show everything".

## Lines, and the page of one line

**Lines** lists every line: its name and repository, its state as a pill, its steps as dots, one sentence on how it stands, and how many it finished today ("3 done today"). A search finds a line by name. "New line" is the page's main button for someone who may make one. Under the title: "A line takes issues through its steps. Open one to see it, or to change how it works." Someone who may not change a line reads only "Open one to see it."

**A line's page** answers, top to bottom:

1. **How it stands, and the one thing to do.** The headline, what it means, and the action. What is wrong comes first, then what waits for a person, then what the line does by itself:

| The line | Headline | The one action |
| --- | --- | --- |
| Has a problem in its file | "(name) has 1 problem in its file." | Open its file |
| Stopped itself | "(name) stopped itself." | Look at #428, with "Resume the line" beside it |
| Is paused | "(name) is paused." | Resume the line |
| Is in setup | what the path says | the path's action |
| Was turned off | "(name) is off." | Turn the line on |
| Has an issue that waits for you | "#482 is waiting for you." | Look at #482 |
| Has an issue that waits for someone else | "#482 waits for Dara Okafor at Review." | none, with "Open #482" |
| Has a merge to allow | the sentence of the merge | See the merge, which opens it in Needs you |
| Was lowered after a revert | "(name) was lowered after a revert." | none, with "See what it may do" |
| Is offered a level | "(name) can be allowed to do more." | See the offer |
| Is working | "(name) is working on 1 issue." | none: "There is nothing to do. The picture below shows the step each one is at." |
| Is on with nothing to do | "(name) is on. Nothing is being worked on." | Give it an issue |

2. **What it does.** The line as a picture: where its issues come from, each step, and how many it finished today. "Each box is a step. Open one to see what it does and what is at it."
3. **Is it on?** A pill that answers only that (On, Paused, Stopped itself, Off, Not turned on yet), the switch "Takes new issues", "Turn it off", and what starts it: "It starts when an issue gets the label genba on GitHub. You can also give it one from here." A line that is not on says "Nothing starts it yet. Once it is on: it starts when an issue gets the label genba on GitHub." A paused line says "It is paused, so nothing starts it. Once it is resumed: it starts when an issue gets the label genba on GitHub." A line that was turned off says "Off" and "It was turned off.", and "It is off, so nothing starts it. Once it is on: it starts when an issue gets the label genba on GitHub." Genba writes down that a line was turned on, so a line that was on still reads "Off", and not "Not turned on yet", however long ago that was. For a line from before this was written down it goes by the line's own issues and its history. A line turned off while it had issues under way says so on top: "Nothing new starts on it. The 2 issues it had begun are still listed below, where each stands." Turning on a line that was on before leaves the person on the line's page. Only a line that is new goes on to its setup, to be given its first issue.
4. **Its limits.** How many issues at once, the most for one issue, the most in a day and in a month, with what was spent. Changed here.
5. **Its tries.** The three newest, each a link to the try, or "No try was run. A try shows what Sensei would do with a few issues, and changes nothing on GitHub."
6. **Its newest issues.** The six newest, with "All its issues in Work".
7. **Change how it works.** Links to its file (its steps, what each is told, and what starts it), to what it may do by itself, and to its setup.

The other tabs of a line are "Issues", "What it may do" and "Its file".

Someone who may not change a line sees all of it with nothing to press, and is told once, above the cards: "You can read this line, not change it. Only an admin of the project on Sensei can do this. Ana Lima is one." They are not told an issue can be given from here: for them what starts the line ends at "It starts when an issue gets the label genba on GitHub.", and a line that starts by hand says "It starts when it is given an issue." Home and the path say the same to them.

**A step of a line** shows what the step is told to do, what is at it now, how many passed it today and how many it stopped, and four small charts. Its trail is Home, the line, the step. Its second tab lists the issues that are at it now and those that ended at it. One that passed it has moved on, so an empty list says "No issue is at this step now, and none ended here. An issue that passed it has moved on." with a link to all the issues of the line. The switch of the line and its limits are on the line's page, and the step says so.

## Numbers

Numbers counts the issues a line finished for real: how many, what they cost and what became of their pull requests.

**Tries are not counted, and the page says so.** "A try is a rehearsal, so tries are not counted here. None was run." Or "1 try was run." with a link to it, for up to three.

**Empty, it says why and what fills it.**

| Why | Headline | The one action |
| --- | --- | --- |
| No line | "There are no numbers yet, because there is no line yet." | Set up a line |
| One line, never turned on | "There are no numbers yet, because (name) has not been turned on." | the line's next step, as Home says it |
| Lines, none turned on | "There are no numbers yet, because no line has been turned on." | Open the lines |
| On, and nothing ended | "No issue finished in the last 30 days." | none: "They fill in when an issue ends: with a pull request, stopped, or failed." |

**With data, each chart has a sentence that says what it shows, with its figures.**

- Issues that ended each day: "Each bar is a day. In 30 days 82 issues finished, 14 were stopped and 3 failed."
- How far issues get: "Of 99 issues that started, 82 finished, and 56 were merged. Of those that did not finish, most stopped at Triage."
- Spend each day: "What Sensei's work cost on each day: $86.41 in 30 days, about $2.88 a day."
- Cost of a merged pull request: "A merged pull request usually cost $1.47. Work that was not merged is counted in."
- Pull requests: "Of 82 pull requests, 56 were merged, 5 closed without merging, and 21 are still open."
- Where the time goes: "37% of the time on an issue is work, 63% is waiting for a person."

## Settings, the team and the server, and signing in

Most of Settings is to look at. Each part starts with one headline and what it means, and most end with "Nothing here needs doing."

- **This Genba**: "Genba runs on this machine and is signed in to Sensei. Below is where it keeps its files and which key it uses. Nothing here needs doing." When Sensei refused the key, the sentence says what to do: "Paste a new one under Sign-in to Sensei and press Save the key."
- **Repositories**: the repositories Sensei can start from, with their open issues. Connecting one is done here.
- **Limits**: "The two rules Genba goes by, and the limits of 4 lines. A limit says how many issues a line works on at once and how much it may spend. Nothing here needs doing. To change a limit, open the line." With no line: "There is no line yet, so there are no limits yet."
- **Files of the lines**: "Every line is on Sensei as its file says." Or what is not: "1 line has a problem in its file.", "1 line is not on Sensei as its file says.", "The line is not on Sensei yet."
- **Usage events**: what Genba records about its own use, and the switch.
- **Team and server**, when Genba runs on a server: "This Genba is a server. Everyone signs in with Sensei. You can change lines and limits, and set a developer to see only. What a person may do follows their role on Sensei. Nothing here needs doing."

The sign-in page of a server has one way in, "Sign in with Sensei", and says what it does. A sign-in that ended says so in one sentence on that page.

## An address of something that is not there

A line that was removed, an issue Genba no longer keeps, an old bookmark. The page says what is not there in one sentence, does not offer to try again, since asking again finds the same nothing, and leads to the list where such things are: "See the lines", "See the work", "See the tries", "The numbers of all lines", "Open the line". "Go home" is beside it. "Try again" is offered only when something went wrong on the way, such as Sensei not answering.

## Walking it as three people

### One who has never seen Genba

| Step | Sees | Does | Leaves and comes back |
| --- | --- | --- | --- |
| Opens Genba | The sign-in page | Signs in | The same page |
| Home, no line | The path with step 1 lit, and what a line is in one sentence | Set up a line | Home again, the same. Work, Lines and Numbers each say there is no line yet, with the same button |
| Setup, steps 1 and 2 | The repository, then the shapes, the name, the label and whether the repository has it | Save the line | The choices are kept in the browser, and the setup says they are not saved yet. After saving, `/start` opens at step 3 |
| Setup, step 3 | Open issues to pick | Try it on 3 issues | `/start` shows "A try is running" with the way to it. Home says the same |
| The try, running | Headline, clocks, each issue's step | Nothing: it says the page updates by itself | Home and the strip both say "Watch the try" |
| The try, ended | The pill, the verdict, what it did not do, the next step | Turn the line on | Home: "The try worked on 3 of 3 issues" with the same button. The line's page and Numbers say the same. Work lists the tried issues as tries |
| Turned on | Setup, step 5 | Start an issue for real | Home: "(name) is on. It has no issue yet." |
| The issue works | Home, "Working now", with its step and a clock | Nothing | The same |
| It waits | The path, the count beside Needs you, and the count in the browser tab | Look at #471, then Open it | The same from any page |
| The pull request | The number, the link, what is left | Opens it on GitHub | Home keeps the finished path for a day. Work has the row from then on |

### One who comes back the next day, in the middle

Home opens on the path at the step they left, with the steps behind it ticked and each linking to its result. A second tab shows the same, since the place is read from what Genba keeps. A refresh changes nothing. If Sensei cannot be reached the banner says so, the path stands as it was last read, and a button that needs Sensei says why it failed.

### A teammate invited after the line runs

- Arrives from a link to an issue that waits: the page says where it is (Home, the line, the issue), "It is waiting for you", what was done, the proof, and the three answers with what each does. Nothing about setup.
- Opens Home: no path, because the line has pull requests behind it. "Needs you" lists what waits for them. If they arrive while the first issue still waits, the path is there with its steps ticked and "#471 is waiting for you": that is where things are, and it asks nothing of them but the answer.
- A person who only looks sees the same pages. Where an action would be, a line says who can do it. On a line's page that is said once for the page.

## The walk of someone who clicks the wrong thing

At every step this person presses something else than the next step, and has to find the way back.

| Where | The wrong thing | The way back |
| --- | --- | --- |
| Home, no line | Opens Work, Lines, Numbers or Settings | Each says there is no line yet and has "Set up a line" |
| Setup, step 2 | Leaves before "Save the line" | The setup opens on the kept choices and says they are not saved yet |
| The line is saved | Opens Settings or Work | The strip says "Next: try (name) on a few issues." |
| The line is saved | Opens the line, or Numbers | The page says the same next step itself, with its own button |
| The try runs | Goes Home | "Sensei is trying (name) on 3 issues." with "Watch the try" |
| The try ended | Opens one issue of it | The trail has the try, and the page has "Back to its try" and the next step |
| The plan of turning on | Closes it, with Escape or "Not now", also before the plan has come | Nothing was made. The step and its button are as they were |
| Setup, step 5 | Comes to give an issue to a line that is full | The page says the line has no room and when it will, with "See what it works on". There is no button that cannot be pressed |
| The line is on | Hides the strip | Home still has the path, and says the reminder is hidden, with "Show it again" |
| The line is on | Flips the switch "Takes new issues" | The line's page and Home both say it is paused, with "Resume" |
| The line is on | Presses "Turn it off" | The line's page says it is off and that it was turned off, with "Turn the line on" as its main button. What it did before is still listed. Turned on again, the person is still on the line's page |
| An issue waits | Opens Numbers or Work | The strip says it waits, and the count is beside Needs you and in the browser tab |
| An issue waits | Presses "Do not open it" | The page says a person said no and that nothing was opened, and how to have it worked on again |
| An issue waits | Presses an answer, and looks at the list a second later | The issue has left the list and the count. It is not asked about again |
| An issue is being worked on | Presses "Cancel this issue" | It asks first ("Cancel #486? Sensei stops working on it. What it spent stays spent." with "Keep it going" and "Cancel it"). After that the story says it was cancelled, and at which step. The line can be given the issue again |
| Anywhere | Presses "Stop all lines" | It asks first. After that it names each line it paused and says "Resume each line on its page when you are ready." Each line's page says it is paused, with "Resume the line" as its main button |
| Anywhere | Types an address that is not there, or opens an old bookmark | The page says what is not there and leads to the list where such things are |
| A step of a line | Looks for the switch of the line | The step says the switch and the limits are on the line's page, with the link |

## What the walks found, and what was changed

The first walks, before the pages of the top bar were built:

1. A person on an issue of a try had no way back to the try and no next step. The issue's page now shows the try in its place line, says what the try was, has "Back to its try", and has the next step of the path as its own button.
2. After the try the person looked at GitHub and found nothing. The verdict now says what a try does not do, before they go and look.
3. `/start` forgot the line. It now resumes the line in setup.
4. The label did not exist on the repository. Setup checks it and says so, and starting an issue from Genba needs no label at all.
5. Two lines at different steps: the path follows the one that moved last, the other is one row under it.
6. A line made from a file or the command line, with no try: the path starts at "Try it", and "Turn it on without a try" is beside it. A line that was turned on without a try shows the try as skipped.
7. A hundred lines with work behind them: no path. New lines in setup are rows, three at most, the rest counted.
8. Sensei down in the middle: the path is built from what Genba holds, so it stays. Only the action fails, with the reason.
9. Home at work had a main button in every line's picture. Home now has one, in its first part.
10. While an issue was on its way its page said "$0, worked 0 s" under a step that had cost money. The page never says less than the steps it lists.
11. At 1024 pixels wide "Say what to change" spilled out of its button. The answers have the room they need, and a long answer wraps inside its button.

The walks over the whole product, as each of the three people and as the one who clicks wrong:

12. The strip stood beside a page's own main button as a second one. It is a reminder now, with a plain button, and it stays away where the page says the step itself.
13. The pill of a try that ended was green when nothing had worked. It says how the try went, in the colour of that.
14. "Start on it" could not be pressed with no issue ticked and did not say why. It says "Tick an issue first".
15. Leaving the setup before saving lost the choices of steps 1 and 2. The browser keeps them, and the setup says they are not saved yet.
16. A line that was tried and never turned on read "Off" and "It was turned off." It reads "Not turned on yet" everywhere, and what starts it says "Nothing starts it yet."
17. A line a person paused read "Stopped". Paused, paused by Sensei and stopped itself are three words now.
18. Home said what starts a line that was paused. It says the line is paused, so it starts nothing.
19. A paused line said "You can also give it one from here." It does not take one while it is paused, so it says that nothing starts it until it is resumed.
20. Someone who may only see was told they can change a line and can give it an issue, and read the same "Only an admin can do this" twice on one page. They are told what they can do, and who can do the rest, once.
21. A step that nine issues had passed today said "No issue has reached this step yet." The list of a step holds what is at it or ended at it, and says that.
22. Needs you said "Look at the last issue, then resume the line" and made "Resume the line" the main button. The main button is the first thing the sentence says.
23. An address of something that was not there offered "Try again" and "Go home". It leads to the list where such things are.
24. An address of a step the line does not have showed the empty list of a step under it. It says once that the step is not there, and leads to the line.
25. A person who pressed "Do not open it" by mistake was not told how to have the issue worked on again. The page says it.
26. A person who hid the strip could not bring it back. Home says it is hidden and can show it again.
27. Numbers was a blank page before the first issue ended. It says why it is empty and what fills it, and that tries are not counted.
28. An issue whose pull request was merged still had the pill "Pull request opened" and "Open it on GitHub" as its main button. The pill and the button follow what became of the pull request.
29. The palette found pages only. It finds a line by name, a try, and an issue by its number or a word of its title. An issue of a try says it is one.
30. With no line, the list of limits and the list of files in Settings said "No line fits that." under the sentence that there is no line. That is said only when a filter found nothing.
31. The command line printed the older words for the state of a line. `genba status` says working, needs a person, stopped, on, off, or not turned on yet.
32. A line that was turned off read "Not turned on yet" once its history no longer held the turning on. Genba writes down that a line was on, and goes by the line's own issues and history for a line from before.
33. After an answer in Needs you the open panel asked again for some seconds, in other words: "This issue waits for an answer." with "Yes" and "No". Sensei still showed the issue as waiting, and Genba took its word. Genba reads the steps now: when none of them waits the issue is being worked on, and it leaves the list at once.
34. After a no, for those seconds, the issue's page said nothing of the no. It says "A person said no. Sensei is stopping it."
35. Escape did not close the plan of turning on while the plan was still being read: the dialog opened on a button that was not ready, so nothing in it held the keyboard. The dialog holds it itself then.
36. Someone who may only see was told "You can also give it one from here." on a line's page, "You can also start one from here." on the path and "or when you give it one" on Home. Those are left out for them.
37. A line that was turned off by mistake and turned on again sent the person to its setup, at "Give it an issue". A line that was on before stays on its own page.
38. The setup of a line with no room said "No room now" three times, one of them on a filled button that could not be pressed. It says it once, in a sentence, with where to see what the line works on.
39. A cancelled issue showed the step it was at as "working" for good, because Sensei ends the issue before the step says it stopped. The step reads as cancelled.
40. After "Stop all lines" the dialog said twice how many issues that are being worked on finish. It says it once, and says where each line is resumed.

## What a check against Sensei as it runs found, on 10 December 2026

The redesign was built and tested against the fake Sensei. Run against a real one four days later, with a new data folder, four things were wrong. Each came from the fake being kinder than Sensei is, so the fake was made to answer as Sensei does, and the tests of each use the shapes Sensei answered with.

41. **A line whose name Sensei already had told three stories.** The line of the default name had been sent by another Genba folder. After "Save the line", Home said "Not turned on yet" and "No line is on, so nothing starts.", its setup said "It is on.", "Skipped: it was turned on without a try." and "opened its first pull request: #6", and its page said "is off. Nothing starts it." Only the tab "Its file" had it right. A try there would have saved the line's steps on Sensei under the same names, changing a line that was on. Now such a line has a place of its own on the path ("Sensei already has a line named (name)."), every page says that, what Sensei's line did is not said as steps this one took, a try is refused in one sentence, and the one action is "Take it over". A line made in the setup is given a name on Sensei that Sensei does not have yet, so it never gets there: only a file that came from somewhere else can.
42. **The step that made the change showed no proof, and a check that failed was not said.** Genba read a list of what a step checked, and a yes or no for the check. Sensei gives neither for a change: it gives the check itself, with a status, a sentence and how far a verified check goes. So the card of a tried issue had no proof, "Build" listed nothing, and a change that waited for a person although its check had failed was asked as "Open the pull request?" with nothing more. Genba reads the check now. Its sentence stands as proof, with a tick, when a test shows that the new code works. When the tests that were there pass and nothing checks the new code, the same place shows the sentence as what Sensei is not sure of. When the check did not hold, the step and the question say "The change did not pass its check." and Sensei's reason.
43. **The plan said it would change a line that was as the file says.** Sensei gives a definition back with what it fills in itself: the order of its fields, an empty limit, no tools, nothing asked first, the plain computer, an empty output. Genba read each as taken away, so the plan of a line sent a minute before said "Turning this line on changes 3 things on Sensei." It says "Sensei already has this line as the file says it." Something that says something on Sensei and is not in the file still shows as taken out.
44. **The label was found taken only when the line was turned on.** With the default label, the plan stopped at "(name) already starts from the label genba". The setup says it at the second step, before the line is saved: "Sensei already has a line named (name) that starts from the label genba in (repository), and one label starts one line. Give this line another label, or none."
45. **A finished try opened after Genba was started again had lost what it showed.** The cards said how each issue ended and nothing else: no sentence of what was made, no check, and the step where a person decides read "done" although a try asks nobody. Genba had Sensei's short account of each issue and read the rest only when someone opened the issue. The page of a try reads its issues from Sensei when it does not hold their steps, and that step reads "not asked in a try" either way.

## What could not be closed here

- Genba cannot make a label on GitHub, and cannot put one on an issue: Sensei has no route for either. Genba can see whether a label is there, for the first hundred labels of a repository.
- The work of a finished try cannot be opened as pull requests: Sensei ends a dry run for good. Turning the line on and giving it the same issues does the work again.
- The kept choices of the setup, hiding the strip and closing the finished path are kept in the browser, not for the person across browsers. A finished path that was closed cannot be opened again: what it said is on the line's page and in Work.
- An answer cannot be taken back. "Do not open it" drops the change at once. The issue can be given to the line again, and Sensei starts over.
- The headline of a line that is saved and was never on still ends "It is off." The pills and the card "Is it on?" say "Not turned on yet".
- "Turn it off" does not ask first. The sentence beside it says what it does ("Off, it is taken off Sensei."), and the line's page then has "Turn the line on" as its main button.
