# The first use, and every day after

This is the design Genba's pages are built from. It starts from the people who use Genba and what each came to do. The pages follow from that. It ends with the walk from the first minute to the first pull request, and with what was found when three people walked it.

Everything here is built and pictured against the demo's made-up Sensei. What is planned and not built yet is marked "later".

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

A person opens Genba with one of these, the most frequent first. Home answers the first three, in this order, top to bottom.

1. **Do I need to do anything?** During setup the answer is the next step of the path. After setup it is what waits for me. When nothing does, the page says "Nothing needs you" and what happens by itself.
2. **What is it doing right now?** The work under way: the picture of each line, and each issue that is being worked on with the step it is at, what that step says it is doing, and a clock.
3. **What did it do?** What ended lately, newest first: pull requests with their link and whether they were merged, issues that were stopped and why, failures, and tries, marked as tries.
4. **Is it worth it?** Numbers.
5. **I want to change how it works.** The line's own page, and Settings.

## What every page does

- One headline says the state in plain words. One sentence says what it means. One action is the next thing to do, with a sentence that says what pressing it does. When there is nothing to do, the page says so and says what will happen by itself.
- The page of one issue is that issue's story, readable from top to bottom by someone who was not there.
- Words a newcomer knows carry the sentences: issue, pull request, tests, cost, step. The factory words are few, and the page teaches each before it uses it.
- Nothing a person did is lost from view. A try, a line that is saved and off, an issue that was stopped: each has a place on the path or under "What it did".
- A person who arrives in the middle is told where they are: every page under Home shows its place (Home, the line, the try, the issue).

## The pages, and which question each answers

| Page | Address | Who | Question |
| --- | --- | --- | --- |
| Home | `/` | all three | 1, 2 and 3 |
| Set up a line | `/start` | the person who sets it up | 1, while there is a step left |
| A try | `/tries/:id` | the person who sets it up | 1 and 2 for the try, then what it found |
| One issue | `/items/:id` | all three, the teammate most | the issue's story, with the decision on top when it waits |
| Needs you | `/needs-you` | the teammate, the person who sets it up | 1, as a list |
| Numbers | `/numbers` | the person who only looks | 4 |
| A line | `/lines/:id` | the person who sets it up | 5 |
| Settings | `/settings` | the person who sets it up | 5 |

The strip "Next" under the top bar is on every page that does not say the next step itself. Home, Set up a line, a try, the issue the strip would lead to and a finished issue of a try say it themselves, so the strip stays away there: a page has one main button. It is how question 1 is answered wherever a person wandered to.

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

A step that was skipped says so: a line turned on without a try shows "Try it: skipped".

**Which line the path is about.** A line is in setup until one of its issues has a pull request (or, on a line that changes no repository, until one is done). Home shows the whole path for one line: the one that moved last. Up to three more are one row each ("Bugs, reproduced first: next, turn it on"), and the rest are counted. A team with a hundred lines that all have work behind them sees no path at all.

**When it goes away.** The finished path stays on Home for a day after the first pull request, with what is left for the person and two sentences on how to use the line from now on. A person can close it sooner. The strip "Next" can be hidden line by line. Both are kept in the browser, so hiding it for yourself hides it for nobody else.

## Home

Three parts, each under a small heading that is the question in three words.

1. **Needs you.** The path, while a line is in setup. Under it, or alone once setup is behind: what waits for you as rows (the issue, what is asked, how long it has waited, and a button that leads to it), the first three with a link to the rest. When nothing waits: "Nothing needs you." and one sentence on what happens by itself. Someone who may only see is told "You can see what the lines do. Nothing is asked of you." and who can change that.
2. **Working now.** Each issue that is being worked on: its number and title, the step it is at, what the step says it is doing, and a clock that counts. A try that is running is here too, marked as a try. Under them the picture of each line, as before. When nothing is being worked on, one sentence says what starts the next issue.
3. **What it did.** The last eight things that ended, newest first, each a row that opens the issue: "Opened pull request #501" with the link to GitHub and whether it was merged, "Stopped at Triage" with the reason, "Failed at Build" with the reason, and tries marked "a try". When nothing ended yet, one sentence says so and what will be listed.

With more than four lines the pictures give way to the sorted view of lines, as before. Parts 1 and 3 stay.

**The one main button of Home** is in its first part, where the eye lands. It is the path's button while a line is in setup. Once setup is behind it is the button of the first thing that waits for you. The buttons in the pictures of the lines ("Answer", "Resume") are plain ones. When nothing waits there is no main button, and the page says that nothing needs you.

**The demo.** In the made-up world a line a person just made gets no issue by itself. Its first issue is the person's to give, as it is for real. After that the demo feeds it.

## Set up a line

One flow of five steps, one in focus at a time. A step that is done is one line that says what was chosen. A step that is ahead is one line that says what it will be.

1. **Choose the repository.** The repositories Sensei can start from. Others are listed with the reason they cannot be used.
2. **Choose what Sensei does with an issue.** Three ready shapes, each drawn as a small line, or a sentence to draft one from. Then the line's name and the label that starts it. The page checks the label against the repository: it says when the label is there, and when it is not it says so, offers the labels that are, and links to where a label is made on GitHub. Genba cannot make a label. "Save the line" saves it, off.
3. **Try it.** Pick up to five open issues. The button says how many and the sentence beside it says what a try costs at most and that it changes nothing on GitHub. A person can skip the try.
4. **Turn it on.** What turning on means, in two sentences, then the plan of what is made on Sensei, then the button.
5. **Give it its first issue.** Pick issues and start them for real, here. Or the label: which one, whether the repository has it, a link to the repository's issues, and what the person will see next.

Coming back to `/start`, from anywhere, shows the line in setup at its step, with its last try as the one line of step 3. It is never a blank form while a line is in setup. "New line" is its own button and its own address (`/start?new=1`).

Nothing is under a bar that sticks: the buttons of a step are inside the step, and a long list of issues scrolls inside its own box. In a short window (under 600 pixels high) the lines around the step in focus take less room and the sentence under the page's title is left out, so the step's button is in view without scrolling.

## A try

While it runs:

- Headline: "Sensei is trying (name) on 3 issues." Meaning: "Nothing changes on GitHub during a try. This page updates by itself." A clock counts from when the try began, and when Genba has finished issues of this line to go by it says how long one took.
- The picture of the line, each station with a word under it: how many of the tried issues are done there, and how many are at it now.
- One card an issue. The card says the step the issue is at in that step's own words ("Build: Running the tests"), a clock for that step, and each step of the line as a row that fills in: done with its time, at work, or still ahead.

Genba reads a working issue's steps again every few seconds while a page is open, two issues a round at most, so what a step says it is doing is fresh. It stays inside the few calls a second Genba keeps to.

When it ends:

- The verdict: "It worked on 3 of 3 issues." What it means: "For each, Sensei made the change and the tests pass." What it did not do: "Nothing changed on GitHub. No pull request was opened and the issues are as they were. A try is a rehearsal."
- The one next step, with what it does: "Turn the line on. From then on Sensei works for real on each issue you give it, and asks you before it opens a pull request."
- Each card: what Sensei did in a sentence or two, the files, the proof from the step that made the change ("214 tests pass"), and "Open this issue's story".

Every outcome has its own words: all worked, some were stopped, some failed, none worked (the next step is then "Try other issues", with "Change the line first" beside it, not to turn it on), cancelled, a try that cost nothing, one issue, five. A step where an issue was stopped, failed or was cancelled says so under the picture and on the card. A step of a cancelled issue never reads as still working.

## One issue

The page is the issue's story.

1. **Where it is.** Home, the line, the try when it is of one, the issue.
2. **The state, on top.** One headline, what it means, and what is needed now. When it waits for you the three answers are here, each with what it does: "Open it: Sensei opens a pull request on GitHub with this change." "Say what to change: Sensei works on it again with your words, then asks you again." "Do not open it: the change is dropped and nothing is opened. The issue stays as it is."
3. **What was asked.** The issue's number and title, with the link to it on GitHub.
4. **What was done.** The route through the line's steps as a picture, then step by step in words.
5. **The proof.** What was checked, what Sensei was not sure of, and the change with its files.
6. **What happens after.** For an open pull request: its number, the link to GitHub, and what is left ("read it and merge it on GitHub. The issue closes then."). A pull request that opened as a draft says so, and what is left starts with marking it ready ("read it, press Ready for review on GitHub, then merge it"), because GitHub merges no draft. For an issue of a try: that it was a rehearsal, the way back to its try, and the next step of the path.

## Walking it as three people

### One who has never seen Genba

| Step | Sees | Does | Leaves and comes back |
| --- | --- | --- | --- |
| Opens Genba | The sign-in page | Signs in | The same page |
| Home, no line | The path with step 1 lit, and what a line is in one sentence | Set up a line | Home again, the same |
| Setup, steps 1 and 2 | The repository, then the shapes, the name, the label and whether the repository has it | Save the line | Before saving, the choices are not kept: nothing was made. After saving, `/start` opens at step 3 |
| Setup, step 3 | Open issues to pick | Try it on 3 issues | `/start` shows "A try is running" with the way to it. Home says the same |
| The try, running | Headline, clocks, each issue's step | Nothing: it says the page updates by itself | Home and the strip both say "Watch the try" |
| The try, ended | The verdict, what it did not do, the next step | Turn the line on | Home: "The try worked on 3 of 3 issues" with the same button. Step 2 of the path links to the try |
| Turned on | Setup, step 5 | Start an issue for real | Home: "(name) is on. It has no issue yet." |
| The issue works | Home, "Working now", with its step and a clock | Nothing | The same |
| It waits | The path, the count beside Needs you, and the count in the browser tab | Look at #471, then Open it | The same from any page |
| The pull request | The number, the link, what is left | Opens it on GitHub | Home keeps the finished path for a day |

### One who comes back the next day, in the middle

Home opens on the path at the step they left, with the steps behind it ticked and each linking to its result. A second tab shows the same, since the place is read from what Genba keeps. A refresh changes nothing. If Sensei cannot be reached the banner says so, the path stands as it was last read, and a button that needs Sensei says why it failed.

### A teammate invited after the line runs

- Arrives from a link to an issue that waits: the page says where it is, "It is waiting for you", what was done, the proof, and the three answers with what each does. Nothing about setup.
- Opens Home: no path, because the line has pull requests behind it. "Needs you" lists what waits for them. If they arrive while the first issue still waits, the path is there with its steps ticked and "#471 is waiting for you": that is where things are, and it asks nothing of them but the answer.
- A person who only looks sees the same pages. Where an action would be, a line says who can do it.

## What the walks found, and what was changed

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

## What could not be closed here

- Genba cannot make a label on GitHub, and cannot put one on an issue: Sensei has no route for either. Genba can see whether a label is there, for the first hundred labels of a repository.
- The work of a finished try cannot be opened as pull requests: Sensei ends a dry run for good. Turning the line on and giving it the same issues does the work again.
- The choices of steps 1 and 2 are not kept before "Save the line".
- Hiding the strip and closing the finished path are kept in the browser, not for the person across browsers.

## Later

A page that lists all work across lines with tries marked, the line's page listing its tries, the palette finding tries, the words of the top bar, and the empty states of Numbers and the other pages.
