# Update and computer-release verification — 1 December 2026

Lumen 1.1.2 adds a static branded update banner and an explicit computer-release
flow. LAB migration `20261201192124_lumen_release_computer` and version 3 of
`lumen-distribution` provide the server-side release operation. Client roles
cannot call the release RPC directly. LAB still has no published release rows;
no placeholder installer was advertised to users.

Verified on macOS / Apple silicon:

- Signed release-policy and access tests: optional/required version thresholds,
  offline restart, current-session continuity, production gating on the next
  startup, preserved library access, and local session revocation.
- Release recovery: offline request, lost reply after the server commits,
  concurrent engine-start rejection, restart with a pending release, expired
  lease recovery, and repeat confirmation. Notes and media remain intact.
- Real LAB transfer using a disposable, approved account and two isolated
  stations: second activation denied, prior computer identified, release from
  the first station, successful second activation, old renewal rejected,
  incorrect secret rejected, and old release retry unable to revoke the second
  installation. No customer workspace was modified.
- Browser UI: optional dismissal and reload, required escalation, closable
  download details, no automatic modal, running-engine release refusal, legacy
  projection-tab detection, offline release feedback and successful retry.
  Studio, Media, Recordings and Settings were checked at 1440×960, 1024×768,
  390×844 and 844×390. Audience output contains no update banner or artwork.
- 35 targeted regression tests passed across access policy, channel WebSockets,
  timers and remote controls; the additional lost-response checks also passed.
- Live-media rehearsal with the banner visible: two 10-second projection samples
  during recording and streaming, three actual loopback RTMPS receivers and HLS.
  No Program pauses or projection gaps over 250 ms. Longest observed projection
  gap: 117 ms at the 720p streaming profile, 100 ms at 1080p. The 46.55-second
  recording decoded completely (1,401 frames), with no audio silence over 250 ms.
  All three RTMPS connections retained certificate verification and no retries.

- The installed `/Applications/Lumen.app` version 1.1.2 passed the packaged
  smoke check: bundled runtimes, camera setup, native export/import, Studio,
  Notes preview/update/present, playable recording, and clean shutdown. At
  1920×1080, projection presented 30.0 fps with controls visible and 29.8 fps
  minimized; both 12-second samples had a longest frame gap of 67 ms.
- The prescribed Mac updater was confirmed only after these checks. One recent
  working app backup remains. Diagnostic accounts, sessions, stations, generated
  test media and build staging were removed; operator station data was preserved.

UI captures and the browser report are in `work/update-verification/`.
The media rehearsal uses generated inputs and local receivers, not an external
live destination. These samples do not replace a full service rehearsal on the
church network or Windows validation. Customer-facing update availability still
requires a real hosted installer and its signed release metadata.
