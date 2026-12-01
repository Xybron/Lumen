# Encoder startup and output reliability

`desktop/scripts/encoder-reliability.mjs` exercises fresh production-renderer
launches, real desktop output receivers, and local recording using generated
motion and audio. It creates disposable station and Electron storage, uses the
selected runtime's Chromium and FFmpeg, and leaves the operator's station alone.
Run GPU/browser checks sequentially; another renderer, encoder, or stress test
can change the result substantially.

## Reproduce

Run commands from the repository root. Keep the machine, power mode, application
visibility, receiver count, test duration, and runtime versions consistent when
comparing changes.

For current source, prepare the native runtime resources described in
[DESKTOP.md](DESKTOP.md), then build the current source and supply the exact
Electron version pinned in `desktop/package.json`:

```sh
npm run build
node desktop/scripts/encoder-reliability.mjs --source /absolute/path/to/Electron.app
```

Source mode verifies that `desktop/build/resources` matches the backend
lockfile, checks build freshness, and creates a temporary runtime snapshot with
the current compiled application. It does not rebuild or download native
dependencies. Keep each run's artifact directory to identify the snapshot that
was actually tested; later source edits do not change that running snapshot.

For an existing package:

```sh
node desktop/scripts/encoder-reliability.mjs --app /absolute/path/to/Lumen.app
```

On Windows, pass the unpacked `Lumen.exe` path instead. A packaged run tests that
package's code and resources; it does not pick up newer checkout changes.

The defaults are six renderer launches, three receiver connections per launch
(initial connection and two reloads), and six seconds per connection. An initial
investigation can use fewer cycles; the repeated run should retain the defaults
or document why they changed:

```sh
LUMEN_RELIABILITY_CYCLES=2 LUMEN_RELIABILITY_SECONDS=12 node desktop/scripts/encoder-reliability.mjs --source /absolute/path/to/Electron.app
```

`LUMEN_RELIABILITY_CYCLES` accepts 1–30; `LUMEN_RELIABILITY_SECONDS` accepts
3–120. Each cycle launches a fresh production browser, but the Electron app and
host remain running. These are not six whole-machine cold boots.

The harness starts diagnostics before requesting the engine, instruments output
frames before connecting, records while receivers reload, and decodes the saved
recording. Its gates include engine startup under 15 seconds, receiver first
frame under 8 seconds, at least 20 presented frames per second, and no one-second
renderer, receiver-frame, or decoded-motion hold. These are regression limits,
not a service-level guarantee. Actual delivered resolution is reported; a pass
does not establish sustained 1080p or 30 fps delivery.

This harness does not start a broadcast. Streaming plus recording plus projection
requires the separate isolated broadcast fixture and browser checks described by
`backend/test/broadcast-browser.mjs`, followed by a longer test on the intended
church computer. Keep social destinations intercepted by that fixture; do not
substitute real stream credentials for a diagnostic run. Physical capture cards,
microphones, projectors, and network conditions require their own verification.

## Retained evidence

The console prints a temporary `lumen-encoder-reliability-*` directory containing:

- `run.json`: selected package/source runtime, test settings, and runtime paths.
- `diagnostics.jsonl`: sequential backend/renderer samples with request time,
  elapsed sampling time, and test phase.
- `report.json`: startup, receiver continuity, recording checks, and summary.
- `failure.json`: failure phase, latest available diagnostics, and receiver data
  when a run fails.
- `desktop.log` and per-cycle recording decode logs.

The generated media and recordings remain in the separate disposable station
directory listed in the report. The script retains artifacts for investigation;
do not commit runtime trees, station data, logs, or recorded media. Test session
cookies stay in memory and are not intentionally written to traces.

## Interpret diagnostics

| Evidence | Meaning and limit |
| --- | --- |
| `startup.phase` | Backend startup stage. `running` means startup checks completed; it does not prove a receiver is decoding frames. |
| `rendererHealth.generation`, `startedAt`, `launchAgeMs` | Backend launch sequence and age. Generation labels observations; it is not a renderer-authentication nonce. |
| `rendererHealth.heartbeat` | Actual received heartbeat count, age, FPS, and largest completed gap. `ageMs` describes an outstanding gap; `longestGapMs` increases when another heartbeat arrives. A lifecycle transition to running is not counted as a heartbeat. |
| `rendererHealth.events` | At most 24 lifecycle and significant heartbeat observations. `heartbeat-resumed` records receipt after a timeout; it does not clear engine errors or revive recordings/streams. |
| `rendererDiagnostics.state` | Whether the bounded page inspection was available, unavailable, or timed out. A timeout is missing evidence, not zero FPS. `discarded: renderer-replaced` means the page or generation changed during the read; old renderer data is omitted. |
| `renderer.timing.longestPauseMs` | Largest gap between completed compositor draw ticks. This is not necessarily time spent inside the draw function. |
| `renderer.timing.longestDrawMs` | Longest measured synchronous draw duration. Compare it with draw gaps to distinguish expensive drawing from time spent elsewhere or waiting to be scheduled. |
| `renderer.heartbeatTiming` | Independent heartbeat timer gaps and HTTP request timing. A late timer suggests delayed scheduling; a pending request can also reflect transport/response delay. Request timeout handling does not recover the backend engine state. |
| `renderer.peerOperations` | Bounded timing history for peer creation, negotiation, configuration, and close. Async elapsed time includes waiting and is not CPU time or proof that an operation blocked drawing. |
| `renderer.closedPeers` | Bounded last-known diagnostics from replaced peers, including requested encoding and the latest available RTP sample. Missing stats must not be interpreted as zero encoded frames. |
| RTP `framesEncoded`, codec, resolution | Actual information for that peer at that sample. Counters restart with a replacement peer. Requested H.264, negotiated H.264, and a hardware H.264 encoder are different claims. |
| Receiver first-frame time and frame/picture gaps | Time to actual displayed frames and their subsequent continuity. Receiver connection/negotiation delays can occur while the compositor remains healthy. Moving pixels distinguish changing pictures from repeated frames of a frozen source. |

Correlate wall timestamps and peer IDs across the histories. A receiver startup
gap without compositor or heartbeat gaps points toward connection, negotiation,
or delivery. A compositor gap accompanied by a heartbeat timer gap indicates a
broader renderer scheduling problem, but the cause still requires operation
timing or additional profiling. One sample cannot prove continuous audio clock
progress throughout an earlier interval.

## Original failure and uncertainty

The historical packaged-run artifact
`lumen-desktop-checks-9xAY3R/failure.json` (2026-11-30) records:

- Startup reached `running`, then the heartbeat watchdog set the engine to
  `error` with “Renderer is not responding. Restart the engine.”
- The compositor reported a 17,238 ms gap between completed draw ticks.
- Recording creation returned HTTP 409 because the engine was already in error;
  this failure occurred before a recording or broadcast started.
- The retained connected peers used VP8 and had 4, 7, and 5 encoded video frames.
  One Program peer carried `preferred-codec-zero-frames` as its retry reason.
- The audio context was `running` with approximately 29.96 seconds on its clock.
  This single observation does not show whether that clock advanced continuously
  during the draw gap.

The retry reason is consistent with a failed preferred-codec startup attempt.
The application policy requested H.264 for full audience outputs, but the
artifact did not preserve the failed peer's negotiated codec, encoder
implementation, or operation timings. It therefore does not establish H.264,
hardware encoder initialization, or `RTCPeerConnection.close()` as the cause of
the 17-second pause. The surviving VP8 peers also do not prove the original
preferred peer was healthy. The watchdog's latched error explains the later
recording rejection; it does not explain the preceding stall.

Do not weaken the watchdog or silently resume interrupted captures to make a
comparison pass. Request timeout robustness prevents a hung heartbeat HTTP
request from suppressing later reports; it cannot repair a blocked renderer
thread or establish the encoder root cause.

## Current candidate scope

The managed Mac production browser disables Chromium's `webrtc-hw-encoding`
feature, retaining software H.264 for its WebRTC senders. This is narrower than
the initial `--disable-accelerated-video-encode` experiment: recording
`MediaRecorder`, broadcast WebCodecs, video decoding, and canvas retain their
previous acceleration policies. The separate Electron operator windows, input
publishers running in those windows, and backend FFmpeg processes do not inherit
this renderer policy.
Existing engine processes keep their launch policy; testing a change requires
a new engine process after active captures have been stopped.

The adaptation preference has a narrower scope. `OutputEncodingPolicy` explicitly
requests `maintain-resolution` only for Mac full audience H.264 outputs.
`StudioPeer` applies it with the existing 8 Mbps ceiling only after RTP statistics
confirm encoded frames in the requested codec. Private monitors, compact
Program views, and input publishers receive no such preference; recording and
broadcast do not use this per-sender output policy. Shared Program tracks are
unchanged. A rejected preference gets one bitrate-only retry using fresh sender
parameters and the previous adaptation policy. Codec-negotiation and proven
startup-failure fallbacks remain available.

Resolution preservation can trade frame rate for picture size under load. Both
dimensions must pass the runtime checks, including concurrent recording and
streaming. The candidate is a reliability workaround under evaluation; its
scope and any successful run do not establish the historical pause's cause.

## Broadcast remux startup

The combined fixture `lumen-broadcast-browser-xUaCWh` reached live output, but
all three social remuxers first failed with `dimensions not set` / `Could not
write header`, then recovered on one retry. TLS verification succeeded and the
Watch packager remained healthy. All first-attempt remuxers were running before
the shared encoder started, so this failure was not caused by launching those
sinks after the first encoded bytes. The original encoder TS was not retained;
the repackaged HLS segments cannot establish its original packet ordering.

An in-memory CPU fixture reproduces the same FLV header error with valid H.264
and AAC when audio precedes video by 1.4 or 2.4 seconds. Raising the remuxer's
media-analysis budget from one to three seconds allows both cases to publish
on their first process and fully decode. The 1 MiB probe cap, sink queue limits,
watchdogs, and retry limits remain unchanged. This can add approximately two
seconds to initial connection or reconnection when media arrives in real time;
it does not add a fixed sleep or change ongoing delivery. Inputs whose video
header remains unavailable beyond the bounded probe window still fail visibly.
The unchanged zero-retry gate in the combined runtime fixture must confirm the
observed startup case with the final build.

Run the focused CPU regression from `backend`:

```sh
node --import tsx --test test/broadcast-remux-startup.test.ts
```

It checks the original failure, successful complete audio/video decoding, output
before EOF with at most 3.5 seconds of aligned media supplied, and visible failure
when video metadata arrives beyond the probe budget. It does not contact stream
platforms or use hardware encoding.

## Comparison results — 2026-11-30

Source comparisons on this arm64 Mac used Electron 45.0.0 and the bundled
Chromium 156.0.8078.4. The first two comparisons below each used six engine
launches and 18 output connections. These short samples include startup rather
than removing warmup.

| Policy | Initial first picture | Largest subsequent frame gap | Presented FPS, including startup | Resolution at every sample end |
| --- | --- | --- | --- | --- |
| H.264 baseline | 589–808 ms | 972 ms | 22.3–24.3 | 1920×1080, after initially adapting to 720p |
| VP8 with default adaptation | 349–415 ms | 117 ms | 29.1–29.5 | 480×270: unacceptable quality regression |

Retained directories are `lumen-encoder-reliability-SxFVa4` and
`lumen-encoder-reliability-c8VbrW` under the Mac's temporary directory. The
baseline maximum compositor gap was 158 ms, heartbeat gap 358 ms, and peer close
2.6 ms. The first VP8 candidate measured 128 ms, 303 ms, and 1.9 ms respectively.
Neither reproduced the historical 17-second stall. The VP8 candidate applied
the 8 Mbps ceiling, reported no CPU limitation, and still retained a low
resolution under the browser's bandwidth adaptation. Passing a frame continuity
gate therefore did not qualify it for installation.

The baseline's generated Main audio was not selected, so it establishes video
startup/reconnection behavior only. The corrected VP8 run verified Main audio
and fully decoded six recordings, with no generated-tone silence over 250 ms.
The final candidate also adds bounded heartbeat requests; the comparison is not
an isolated benchmark of codec implementation alone.

A second VP8 candidate requested resolution preservation only for the confirmed
full-size audience sender. It restored 1920×1080 but failed the unchanged frame
rate gate: 13.4 presented fps, a 328 ms maximum frame gap, and approximately
61 ms encoding time per frame. The compositor still drew at 30 fps. Evidence is
in `lumen-encoder-reliability-etn5qv`. Both VP8 candidates were rejected and
their codec/adaptation policy changes removed.

Disabling accelerated video encoding on the managed Mac renderer while retaining
H.264 removed the large startup gaps, but default adaptation still took around
14 seconds to reach full HD. The one-launch/three-connection run
`lumen-encoder-reliability-qdP5UR` measured 29.7–29.9 fps and at most a 75 ms gap;
its reload samples still ended at 720p. The complete recording decoded with
audio and approximately 30 fps.

The successful broad-flag source candidate combines software H.264 with the scoped audience
resolution preference. Run `lumen-encoder-reliability-kpFTLF` passed two launches
and six connections at 1920×1080 and 29.5–29.8 fps, with a maximum 125 ms frame
gap. Only the first 1–3 frames per connection were downscaled. Stable full-HD
sender samples averaged 7.63 ms of encoding per frame. Both complete recordings
decoded at approximately 30 fps with no generated-tone silence over 250 ms.
No compositor pause was recorded; the maximum draw duration was 1.6 ms,
heartbeat gap 391 ms, and peer close 8.5 ms.

The narrower WebRTC-only policy also passed: run
`lumen-encoder-reliability-l31DyY` measured all three connections at 1920×1080
and 29.7–29.8 fps, with maximum gaps of 126/96/100 ms. The first picture took
467 ms initially and 253/242 ms on reload. There were no compositor pauses;
the complete 38.8-second recording decoded 1,168 frames without a generated-tone
silence over 250 ms.

The combined rehearsal `lumen-broadcast-browser-Ega75u` passed 30 seconds each
at 720p and 1080p, with local projection, recording, three intercepted RTMPS
destinations, and an independent local HLS relay active together. All
destinations started without unintended retries. Projection remained full HD
for every measured frame after the five-second settling point; maximum moving
picture gaps were 100 ms and 233 ms, with no compositor pauses. Capture returned
to 30 fps in both profiles. Streamed fixture motion measured 27.6/27.2 distinct
updates per second, separately from the approximately 30 decoded video frames
per second. The complete recording decoded 89.745 seconds and 2,698 frames with
no generated-tone silence over 250 ms. Phone and desktop Go Live checks passed.

The final encoder/broadcast regression suite passed 108 tests; the desktop unit
suite passed 22. Packaged run `lumen-encoder-reliability-AdkAYZ` passed six engine
starts and 18 connections: first picture 337–447 ms initially and 224–298 ms on
reload, 28.55–30.01 presented fps including startup, and a maximum 150 ms frame
gap. Every connection settled at 1920×1080 after only 1–3 downscaled frames.
There were no compositor pauses. All six complete recordings decoded at
approximately 30 fps without generated-tone silence over 250 ms.

Packaged smoke run `lumen-desktop-checks-tpU1KE` also passed the strict `1080p30`
profile for 60 seconds with the operator visible and another 60 seconds
minimized, recording throughout. Both phases presented 30.0 fps at full HD for
100% of the measured time, with zero dropped frames. Maximum frame gaps were
71 ms and 67 ms; no compositor pauses occurred. Bundled runtimes, export/import,
Notes and clean shutdown passed as part of that packaged run.

These results
demonstrate the improvement in these fixtures, not elimination of every possible
renderer failure or proof of the historical stall's cause. No real social
stream, physical capture device, or church station data was used by the tests.
