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

Appearance includes Minimal, Flip and Digital styles, typeface, color, heading,
subheading and background. Studio supplies the surrounding media and composition.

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

Expand **After timer** in Timing. Add an ordered list of **Scene**, **Wait**, and
**Presentation** actions, then explicitly enable it in Program. A Presentation
action sends that channel's first saved slide to Program. Rehearse walks through
the sequence locally without changing Program.

Actions run once when a countdown or date timer ends while visible in Program.
They can continue after their own scene change. A manual Program change, stopping
the actions, or disabling them cancels the remaining sequence. Missing targets
stop the sequence with an explanation. Restarting a timer creates a fresh run.

A station restart retains running timer anchors and paused values, but does not
replay expired or interrupted actions. This prevents unexpected Takes on launch.
Only users with Studio author access can enable automatic actions or send a
timer to Program; channel authors can operate their timers.

Timers export under Presentations in Data settings. Include the destination
scenes and presentations in the same export to keep action links. Imports start
with automatic actions disabled: review the destinations and enable them on the
new station. Runtime clocks are station-specific and are not transferred.

## Checks

`npm run test:timers` builds and tests clock persistence, Program entry rules,
overtime, time zones, action order and cancellation, offline browser operation,
Studio designs, direct output and narrow layouts using disposable station data.
