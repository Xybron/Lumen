# Timer channels

Choose **+ → Timer** in the workspace dock. Each timer is a reusable channel:
its clock is shared by the channel preview, Studio scenes and direct outputs.
The station runs and saves the clock locally, so internet access and an open
Timer workspace are not required. Keep Lumen running for scheduled actions.

The main workspace has the preview, Start/Pause, additional controls and
**Send to Program**. **Edit timer** opens the Timing and Appearance inspector.

- **Countdown:** set minutes and seconds; pause, resume, restart, or add/remove
  a minute. At zero, hold, show a message, or count overtime.
- **Date & time:** count down to a fixed date in the station's local time zone.
  This follows the clock regardless of Program changes.
- **Count up:** measure elapsed time, with pause and restart.
- **Clock:** show the current time in a chosen time zone.

Appearance includes Minimal, Flip and Digital styles, any font and weight for the
time, a font for the headings, color, heading, subheading and background. Studio
supplies the surrounding media and composition.

## Program and Studio

For countdowns and count-up timers, **On Program** chooses **Continue** from the
current time or **Start afresh**. This happens when the timer becomes visible in
Program, including through a Studio scene or channel insert. A timer already
visible across two scenes keeps running. Choose whether it keeps running or
pauses when it leaves Program. Sending a timer directly to Program uses its
full channel design.

**Use in Studio** adds or selects the timer in the current scene. In the layer
inspector, **Timer only** shows the styled digits on transparency. **Full design**
includes the channel's heading, subheading and background. Switching these modes
fits the layer to a compact strip or a 16:9 frame; position and resize it in Studio.
Timer only can use the channel color or a layer color override.

## After-timer actions

Expand **After timer** in Timing and add an ordered list of **Scene**, **Wait** and
**Presentation** actions. **Scene** opens a window with a picture of every scene, so
you choose by what it looks like; type part of a name to find one faster. Choose for
each action where to **Show on**: **Program**, or one of your screens. Then turn on
**Run when this timer ends**. **Rehearse** walks through the list without switching
anything.

On a screen, only that screen changes: Program and the other screens stay as they
are. A countdown for the speaker can show “Time is up” on the stage, and the hall
never sees it. The screen keeps what it was given, also one that followed Program
before. End with the scene **Follow Program** to bring it back.

**Run workflow** starts one of your [workflows](WORKFLOWS.md) when the timer ends: a
video, for example, and after it the scene that stays. It comes after the timer's other
actions, because it takes the screens over. The arrow next to it opens its canvas.

A Presentation action shows that channel's first saved slide. If the presentation is
already on Program or on another screen, a change of one screen leaves it at the
slide it has there. A video without **Loop** starts from its beginning, even if it
has already played.

### Always, or only on a screen

- **Always** runs the actions wherever the timer is, even if nobody can see it. A
  countdown to midnight starts its scene while a scripture is on Program. This is
  the choice for new timers and for those made before there was one.
- **Only when it's on a screen** runs them if, at the moment it ends, the timer is on
  Program or on a screen with its own scene. Use it for a timer that is often left
  counting. After its own scene change such a timer is usually on no screen any more:
  send it, or a scene with it, to Program again for the next run. With two timers in
  one scene, the first to end leaves that scene, so the second switches nothing.

### Ten seconds before

Ten seconds before a change every operator sees a card with what switches to what, or
which workflow starts, on every page, over an open window and in full screen. It is
never on Program, a screen or a phone. **Cancel** stops the change; the timer keeps
running. Until the timer ends, **Undo** in the message or under the timer's preview
brings the change back. What follows a **Wait** is announced in the same way, and
cancelling it stops the rest. If less than ten seconds are left, the card comes at once.
The next run has its actions again. People who may not operate the timer see the card
without **Cancel**.

### What stops them

Actions run once, each time a countdown or date timer ends. Changing Program or a
screen yourself while they run stops the rest for that screen; the others go on.
**Stop actions**, switching them off, or resetting the timer stops all of them. If a
scene, presentation or screen was deleted, the rest for that screen is stopped with an
explanation, and a removed screen is never replaced by Program.

The line under the preview says beforehand what will happen, or why nothing will (not
on a screen, switched off, cancelled, or something was deleted). If the actions could
not run when the timer ended, the line keeps the reason until the timer is reset, and a
notice names the timer on every other page.

An automatic change starts from the newest saved state. Someone editing in Studio
at that moment neither stops it nor loses their own change. A save that fails, for
example while a Windows virus scanner holds the file, is tried again and never
stops the actions.

A station restart retains running timer anchors and paused values, but does not
replay expired or interrupted actions. A computer that slept through the end, or was
more than five seconds late, switches nothing either. This prevents unexpected Takes.
Lumen 1.1.30 and earlier know Program only: if you go back to one of them, a timer with
a screen in its actions is switched off there instead of showing that on Program.
Lumen 1.1.32 and earlier start no workflows.
Only users with Studio author access can enable automatic actions or send a
timer to Program; channel authors can operate their timers.

Timers export under Presentations in Data settings. Include the destination
scenes and presentations in the same export to keep action links. Imports start
with automatic actions disabled: review the destinations and enable them on the
new station. Screens and workflows belong to a station, so choose them again there.
Runtime clocks are station-specific and are not transferred.

## Checks

`npm run test:timers` builds and tests clock persistence, Program entry rules,
overtime, time zones, action order and cancellation, actions for single screens, the
card before a change with Cancel and Undo, actions that could not run, Studio edits and
failed saves at the moment a timer ends, offline browser operation, Studio designs,
direct output and narrow layouts using disposable station data.
