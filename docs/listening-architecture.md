# Listening accuracy and long-term model development

Lumen must recognise speech, retrieve the intended passage, and decide whether the evidence warrants publication. These are separate problems. A confident recogniser can still transcribe the wrong book or number; a scripture similarity score does not measure whether a speaker said those words.

## Implemented foundation

- AudioWorklet capture follows the sample clock, with 2.5 seconds of preceding context. Inference backpressure extends the next window up to 12 seconds. Overload and failed windows stop visibly rather than silently losing speech. Silence breaks partial-reference continuity.
- Local Whisper runs without a list of Bible names in its prompt: the prior prompt produced invented words on synthetic noise. Installed Silero VAD accepts or rejects a whole window before decoding. Padding covers the full 12-second window and extra overlap is disabled: ordinary VAD trimming removed real speech in the supplied sermon, so speech-containing windows retain their original audio. Existing installations without the detector remain usable and can install it using `npm run setup:ai -- --vad-only`, then restart the station.
- Decoder evidence travels separately from scripture scores. Missing, uncertain, rejected, malformed or truncated recognition evidence prevents automatic publication and voice commands. The thresholds are operating rules, not a calibrated percentage accuracy or a promise of accent support.
- Fresh adjacent partial citations can be joined when the continuation explicitly supplies a chapter or verse. Gaps, uncertainty, corrections, conflicts, unrelated speech and workspace changes invalidate that context.
- Exact references resolve against the selected Bible edition. Distinctive quotations can also be recognised in another installed edition of the same language, then resolved to the same available passage in the selected edition. Missing or incompatible verse ranges are not substituted. Shared-word paraphrases, English inflection recovery and quotations recovered from separate sentences remain review suggestions; they cannot publish automatically. Unresolved English speech also gets a bounded indexed passage search across neighboring verses, using document frequency, word order, spoken numbers and surrounding sentence evidence. Numeric details and capitalized actors remain attached when a shorter speech window is examined. This is lexical retrieval, not a general semantic model.
- Local corpus preparation, draft transcription, human review, evaluation and training export are distinct steps. Reports identify model/runtime/audio hashes and preserve source/speaker splits. See [the evaluation workflow](listening-evaluation.md).
- [Transcript replay](listening-transcript-replay.md) isolates matching from audio recognition using an in-memory copy of the installed library. Reports distinguish missed suggestions, wrong passages, correct-but-disallowed publications and matching-only timing. Text labels and synthetic provider turns do not establish live-service accuracy or audio-to-screen latency.

## First corpus

`training/LEAD CONFERENCE.mp4` is the supplied Rev. Ogyiri Asare recording (77 minutes, 24 seconds). Initial development samples are six minutes total: 05:00–07:00, 30:00–32:00 and 60:00–62:00. They include different sections of the service; the named preacher is source metadata, not verified diarisation of every voice. Mark clips containing another speaker, music, prayer or code-switching during review.

Generated clips, drafts and reports live under ignored `data/ai/corpus/`. They are not training labels. Do not copy machine transcripts into the gold labels without listening and correcting them. English is the initial decoder setting; mixed languages need explicit annotation and a separately validated recognition path.

## Model choice

Base English remains the installer default. Turbo is installed and selected for the development station's next restart after a preliminary comparison on the supplied sermon; this is not a claim of measured accent accuracy. Compare the same human-labelled clips and actual capture conditions before promoting a station configuration for unattended use. Keep a known-good model available for rollback.

The [Whisper Turbo model card](https://huggingface.co/openai/whisper-large-v3-turbo) describes a reduced decoder for faster inference and a quality tradeoff relative to large-v3. Its broader training is a reason to evaluate it, not proof of accuracy on Ghanaian sermons. [Parakeet v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) is another candidate for a future runtime adapter; its 25 supported languages are European languages, so it is not evidence of Twi support. The existing [whisper.cpp server](https://github.com/ggml-org/whisper.cpp/blob/v1.9.5/examples/server/README.md) supports local VAD without introducing a cloud service.

## Next measured improvements

1. **Establish gold data.** Review explicit citations, paraphrases, corrections, ordinary speech, audience responses, music and silence. Include multiple microphones, rooms and speaker accents. Keep entire speakers and source recordings separate across train, development and final evaluation. One recording cannot establish generalisation to African speakers or languages.
2. **Compare pretrained recognisers first.** Measure word errors, book/chapter/verse errors, missed references, wrong suggestions, incorrect automatic publications and processing latency. Review results by speaker and noise condition, not just one overall average. Live capture timing and long-session stability need their own rehearsal; offline processing milliseconds exclude window accumulation.
3. **Add semantic retrieval behind a replaceable interface.** Build an embedding index per installed edition, keyed by embedding-model revision and corpus checksum. Combine bounded lexical and vector candidates, optionally rerank them, and always resolve final verse text from the canonical library. Use multi-verse passages where the quotation spans verse boundaries. Keep semantic matches review-only until evidence supports a stronger policy. This layer is not implemented in the current change.
4. **Fine-tune only from corrected speech.** If stronger pretrained recognisers still make systematic errors, export reviewed training clips and fine-tune an ASR model on suitable hardware. Use separate development data for model/threshold selection and untouched speakers for final evaluation. Include general speech to check for regression and avoid teaching every utterance to become scripture. A corpus export does not update any model weights.
5. **Calibrate action decisions.** Use held-out labels to relate decoder evidence, reference ambiguity and retrieval evidence to actual errors. Track abstention as well as accuracy; confidently wrong book names and chapter numbers matter more than harmless punctuation. A single fixed confidence threshold cannot certify a new model.

## Keep the system replaceable

Retain a stable audio/result contract while recognisers change. Version the corpus, model, decoder settings, retrieval index and decision policy together. Require a reproducible evaluation and live rehearsal before promoting a new release. Store a rollback model and migrate indexes independently of Bible content. Periodically test new recognisers against the same held-out corpus; add newly observed failure cases to development data without repeatedly tuning on final evaluation speakers.

The five-year asset is the reviewed corpus, repeatable evaluation, canonical scripture library and replaceable pipeline. No particular model can be promised to remain the best choice for five years.

## Lumen Listen: one audio session, explicit channel links

The operator-facing feature is **Lumen Listen**. The connection choices are
**Cloud** and **Local**; cloud processing is disclosed without provider
branding. Provider configuration and identifiers remain internal implementation
and station-administration details.

The controls live in header popovers at Find a passage, Find a song and the Notes
workspace. While a Scripture channel is linked and its search field is empty, the
results area shows the heard words and the matches. As soon as someone types, or
looks at pinned passages, a strip under the field takes over, so what is heard
stays in sight beside the typed results. The first channel configures the method and audio input. Subsequent
channels see the existing source and choose their own Prepare only / Auto publish
mode before linking; they do not repeat microphone configuration.
The same mode selector remains available while linked. A mode-only update keeps
the capture, recognition session, channel links and Follow reading preference.
Enabling Auto publish requires confirmation; Prepare only applies immediately.
Neither change replays a cached match or publishes an old Notes phrase.
Scripture's Cloud Follow reading switch also remains editable while linked.
It preserves the channel's Prepare only / Auto publish mode and the shared
audio session. Changing it clears accumulated reading progress; re-enabling
follows new speech rather than completing a verse from stale progress.

Starting listening links only the channel that started it. Both Cloud and Local
use one capture and recognition session. Opening a
Scripture, Lyrics or Notes workspace does not subscribe it. Other channels join
with **Link channel**; individual Notes join with **Link this note** and receive
only speech after the link. The shared header lists linked channels and their
actions. It offers **Stop listening for all**; channel controls unlink only that
channel. Unlinking the last destination stops the source. Leaving a workspace
or unlinking the originating channel does not stop audio needed by another
linked destination.

Each linked Scripture channel has its own selected Bible edition, matching
context and explicit Prepare only / Auto publish mode. Auto publish still
requires confirmed final evidence; interim, uncertain, stale and draining turns
cannot authorize it. Manual Scripture controls disarm that channel without
ending the shared audio. Lyrics defaults to Prepare only; its optional Auto
publish requires two finalized matching turns and retains the publication
cooldown. Notes defaults to private transcript capture; its optional Auto publish
sends completed, clear phrases as transient live cues without overwriting the
written draft. Manual Notes slide controls restore the written slide and disarm
Auto publish. Ordinary viewer synchronization does not disarm it. A channel's
Auto publish mode never arms another channel.

The station matches linked targets once per distinct transcript update and
caches their results. The frontend keeps one result request in flight per
linked destination and coalesces newer work rather than building an unbounded
queue or repeatedly postponing a debounce. Stale sessions and unlinked
requests cannot update the workspace. Notes fetch persisted phrases after
finalized turns rather than every interim word. Device discovery watches the
session identity instead of a newly constructed view object on every update.

Typing in the Scripture search field changes nothing about listening: capture,
recognition and matching go on. A passage someone found by typing stays Prepared
until it is sent or the field is cleared; a match heard meanwhile is offered in
the strip, and never replaces the typed text or that passage. Auto publish
follows its own mode as before.

Scripture retains its last suggestion and Prepared preview while subsequent
utterances contain no match; the live transcript continues updating. A newer
match replaces the suggestion. A correction within the matching turn can
withdraw its preview, and older transport results cannot restore it. Dismissal
blocks repeat delivery of the current turn. Manual preparation, edition changes,
unlinking and session replacement respect preview ownership. Retention is local
display state only: it adds no recognition request, timer or automatic publication.

Recognition processing time is measured around matching; it is not session
age and does not include microphone, network or provider finalization latency.
Duplicate/obsolete provider updates are bounded before repeated expensive
matching. These safeguards improve workload stability but do not establish
real-world, end-to-end sermon recognition speed or accuracy.

Shared Lyrics matches sung words against the indexed song library, including
songs beyond the 500-song browsing page, and includes the current setlist in
scoring candidates. It does not identify instrumental music by melody or audio
fingerprint. Local recognition shares the same source across linked destinations
and uses the local matching/evidence rules. Closing the Notes editor preserves
the capture, and expired producer leases stop abandoned sessions.

Link and result endpoints check author access to source and destination,
channel control, session identity and explicit membership. Stopped or replaced
sessions reject stale requests. Source audio capture and channel subscription
are separate; unlinking the source disables its matching/publication while
remaining linked channels continue.

`listening-links.test.ts` covers the station subscription and publication
boundaries. `listening-links-browser.mjs` uses isolated temporary data, synthetic
audio and simulated provider updates to verify explicit links, navigation,
provider-neutral controls, desktop/mobile session controls, bounded result
requests during a rapid update burst, and last-unlink microphone release.
Related shared-listening, Lyrics, Notes and publication tests retain the
existing safety gates. These are simulated regressions, not a whole-service
provider benchmark; rehearse with the actual clear preacher/vocal feed before
relying on automatic publication during a service.


## Scripture Follow reading

Online Scripture listening has one **Follow reading** option. It follows the
currently displayed passage and recognises self-contained verse/chapter
directions, corrections and installed translation names. Prepare only returns
candidates; Auto publish applies them. Manual channel commands disarm Auto
publish and reset reading progress without stopping linked Notes.

The per-channel follower matches words in order against the installed passage,
retaining progress only from finalized turns. Completing at least 85% of the
passage, including its final words, can advance once; a short verse requires a
complete finalized reading. High-confidence live words must remain complete
for at least 200 ms (duplicate transport updates are throttled to 300 ms).
Commands and numbered corrections require trusted finalized speech. No extra
recognition connection or language-model request is made. Transcript revisions,
duplicate finals and a redundant “next” immediately after automatic advancement
cannot skip another verse. Passage ranges advance from their end; chapter
changes begin at verse 1, and translation changes retain the current passage.
Conversational directions such as “let’s move to chapter 25”, “let us turn to
verse two” and “could you take us to chapter four” use the current book and
translation. A subsequent verse direction uses the newly selected chapter.
“Next chapter” and “previous chapter”, including conversational movement
wrappers, step one chapter within the current book and translation and start
at verse 1. Missing chapters and book boundaries leave the live passage unchanged.
Translation requests such as “give me this in the NIV”, “put that in KJV” and
“let’s read this in the New International Version” preserve the displayed
passage and range. Spaced and dotted initials are accepted as version aliases.
Self-contained named chapter requests default to verse 1 in Follow reading,
including the first utterance with an existing saved live cue. The normal
finalization and publication gates still apply. Incidental weak quotation
matches outside an explicitly named chapter cannot replace its candidate or
create a false conflict. Strong conflicting quotations still require review.

Direction recognition deliberately accepts bounded natural phrasing, not
arbitrary semantic interpretations. Missing editions and invalid passages stay
for review. Simulated transcript tests cover progression, corrections, ordinary
speech, confidence, manual takeover, linking and stop/drain. They do not measure
real microphone transcription accuracy or end-to-end service latency; rehearse
with the actual speaker and feed before relying on automatic publication.

Named chapter requests may include bounded reading cues or audience acknowledgements
(such as “in closing” or “you all know the story”). A complete numbered direction
between reading sentences can use the displayed passage context. Reported,
hypothetical, future, cancelled and conflicting directions remain ineligible;
numbered commands still require trusted final speech.

Quotation matching excludes generic introductions such as “haven't you read in
your Bible” from distinctive evidence. A matched prefix ending before a negative
statement's predicate cannot authorize publication. Independent quotations and
competing cross-edition references require review. Candidate work stays indexed
and bounded, but additional retrieval has a measurable CPU cost; compare the
matching timing report before a full production rehearsal.

### Changing the shared input while listening

The originating renderer owns a replaceable audio input, independent of the
shared session and recognition connection. Each Listen panel exposes **Change**
beside the shared input; the same input picker is used in Scripture, Lyrics and
Notes. A replacement microphone is opened before releasing the current device.
An unavailable device or rejected metadata update leaves the current input active.
Local audio windows and Cloud packet buffers reset at the device boundary, while
the session, transport, channel links, publication modes and Follow reading remain.
Stopping during device acquisition releases late-arriving tracks. Input changes
are available on the renderer that started listening; remote operators see the
current label without controls that would accidentally open their own microphone.
