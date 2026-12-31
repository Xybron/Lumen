# Workflows

A workflow lets the service move on by itself. The countdown ends, the church video
plays, and when it is over the Welcome scene stays until you take over. You draw it on
a canvas: **cards are what people see, and the lines between them say when it moves
on.**

Open **Workflows** in the workspace dock, next to Multiview. It is there for everyone
with Studio author access. Workflows run on the station itself, so internet access and
an open Workflows page are not required.

## Draw one

**New workflow** gives you a start. The **+** on the right of a card adds the next one:
click it, or drag from it to an empty spot or to another card.

- A card shows a **scene** or **one slide** of a presentation, on **Program** or on one of
  your screens. Click its screen to choose another one. A screen can also follow Program
  again. **Music** fades the background music out.
- Click the words on a line to choose **when** it moves on: **When the video ends**,
  **After a time**, **When I press Next**, or **At once**.
- **A time begins when the card's video has ended**, and the line says so: “30 s after it
  ends”. The video plays through, its last picture stays for 30 seconds, and then the next
  card comes. For a card without a video, or with one on **Loop**, the time begins when the
  card appears: “After 30 s”.
- Several lines from one card go side by side. At the same moment Program can show the
  film, the stage screen “Time is up”, and the music can fade.
- A line back to an earlier card repeats that part until you stop it. It needs a time or a
  Next somewhere on the way round.

Drag the background to move around, and pinch, or hold ⌘ or Ctrl while you scroll, to
zoom. **Tidy up** puts the cards in order. Undo and Redo go back over everything. Every
change is saved at once, also when the page is closed. In a second window you see it
too; if both change the same workflow, the later one is told and nothing is overwritten.

## What Lumen points out

Nothing below stops you from drawing. The card is marked and says what is wrong:

- **Two cards want one screen at the same moment.** The last one wins.
- **Two screens need different slides of one presentation at the same time.** A
  presentation has one position, so both would show the same slide.
- **A scene, slide, presentation or screen was deleted, or a video can't be opened.** That
  card is skipped. Before a scene is deleted, Studio names the workflows and timers that
  still use it.
- **No line leads to a card**, so it never comes.

## Rehearse, then start

**Rehearse** plays the workflow on the canvas only, with short times. No screen changes.

**Start** runs it for everyone, and starts the engine first if it is off. To begin in the
middle, choose a card and **From here**.

A timer can start it as well. Choose the timer at the start of the canvas, or open the
timer: **After timer → Run workflow**. The timer's other actions stay, and the workflow
comes last. Ten seconds before, every operator sees the card with **Cancel**, as for
every timer ([Timer channels](TIMERS.md#ten-seconds-before)).

One workflow runs at a time. The one that was started last takes over, and the screens
keep what they show.

## While it runs

**Its tab on the dock shows how it goes**, like the time of a timer: how long until the next
change, **Your turn** when it waits for Next, or **Paused**. **Engine off** means that a
video waits for the engine. A collapsed dock shows the same, and nothing else is in your way
on any page.

**A click on the tab opens the workflow**, with **Next**, **Pause** and **Stop** right above
the dock. **Next** does now what would come next, also in the middle of a video, and a double
click counts once. On a phone, **Scenes** shows what is on with **Next**, but nothing can be
edited there ([Remote links](REMOTE-LINKS.md)).

- **If you change a screen yourself, you have the word.** The workflow pauses.
  **Continue** brings its own picture back, a video where it was; **Next** goes on with
  what comes next; **Stop** leaves everything as it is. Only the screens that the workflow
  still changes or waits for count.
- **Videos.** With several videos in a scene, the line waits until the last one is over. One
  with **Loop** counts only if there is no other and a line waits for its end, and then plays
  once: a film over moving clouds is over when the film is. Only **Next** cuts off a video
  that is waited for. One that can't be played, or has not begun after 20 seconds, is
  skipped, so nobody looks at a black screen; words in front of it stay for the time on
  their line. If a line waits for the end of a video and there is none, it moves on after 10
  seconds.
- **What was deleted meanwhile is skipped**, and the workflow's page says so. If you were to
  press Next after it, it still waits for you.
- **After a restart nothing switches by itself.** The tab says **Paused**, the page says
  where the workflow stopped, and **Continue** goes on from there. After an hour it is over.
  A computer that slept through a change waits for you as well.

At the end the last picture stays, and the screens are yours.

## What is kept where

`workflows.json` in the station data has the workflows, up to 60 with 120 cards each.
`workflow-run.json` has the one that is running. If `workflows.json` can't be read, it
stays untouched, and everything except workflows opens.

Workflows belong to their station. They are not part of an export in Data settings: a
timer that starts one comes without it, switched off, and the import says so. Lumen
1.1.32 and earlier don't know workflows. If you go back to one of them, a timer runs its
other actions there and starts nothing.

They can't yet start at a time of day, when a scene goes live, by a key or from a phone,
and a card shows one slide, not a presentation that runs through by itself. For a time of
day, use a timer with a start time and let it run the workflow when it ends.

## Checks

`npm run test:workflows` builds Lumen and tests the rules of the lines, the station's runs
(changes by hand, failing videos and saves, restarts, sleep), real videos in the engine and
the picture they leave on Program, the canvas with mouse, keyboard and fingers from a phone
to a large screen, and the tab on the dock of every page, using disposable station data.
