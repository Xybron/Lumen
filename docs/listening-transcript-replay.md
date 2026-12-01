# Transcript replay before audio rehearsal

Use transcript replay to separate scripture matching from microphone quality and
speech recognition. It sends synthetic transcript turns through the production
listening session, streaming evidence gate, and quotation continuation code.
It does not contact a provider, exercise browser capture, or measure Program.

```sh
node --import ./backend/node_modules/tsx/dist/loader.mjs \
  backend/scripts/listening-transcript-replay.ts \
  --input data/ai/transcript-replay/my-sermon/cases.json \
  --database '/absolute/path/to/station/worship.db' \
  --out data/ai/transcript-replay/my-sermon/baseline.json \
  --version KJV --mode automatic --follow-reading true
```

The database opens readonly. Only Bible editions and canonical verses are copied
into a fresh in-memory library. Notes, channels, preferences, and real outputs are
never copied or changed. Each case starts with fresh session/display state;
turns inside a case share context. Every output filename must be new.

Private transcripts, fixtures and reports belong under ignored `data/ai/`.
Fixtures contain `schemaVersion: 1`, a title, notes, `labelStatus` (normally
`provisional-text-only` until an actual review),
`timing: "synthetic-finalized-turns"`, and cases. Each case has an ID, category,
expected references, `automaticAllowed`, and one or more turns:

```json
{
  "id": "reference-example",
  "category": "reference",
  "expected": [{"book": 43, "chapter": 3, "verse": 16, "accept": "exact"}],
  "automaticAllowed": true,
  "turns": [{"text": "John chapter three verse sixteen"}]
}
```

An empty `expected` array labels ordinary speech or an ambiguous fragment for
which no unique suggestion is justified. Multiple references are acceptable
alternatives, not a requirement to output several verses. `within-passage`
accepts any verse or range entirely inside a labelled passage; `exact` requires
the same start/end. These choices are visible in every report.

Turns default to finalized text with synthetic confidence `.99`, spaced one
second apart. Override `confidence`, `final`, `turn`, or `atMs` to exercise
uncertainty, revisions, and continuity. They are test inputs, never measured ASR
evidence. `initialLive` sets a synthetic displayed passage for a case. A setup
turn can use `score: false` with its own expected references and publication
permission: its retrieval is excluded from case recall, but any incorrect
automatic action is still counted. Turn-level labels override the case labels.

For source excerpts, record an optional `source` object with the absolute
transcript path and its SHA-256; each turn can include `source.lineStart` and
`source.lineEnd` (inclusive, one-based). Replay checks the source hash and that
turn text occurs verbatim in those lines. Preserve transcription mistakes until
the audio is actually reviewed. Assistant annotations are provisional and must
not be labelled human-reviewed.

Reports include positive case recall, negative false-positive rate, per-turn
candidate precision, wrong-passage versus policy-disallowed automatic actions,
reasons, per-case results, Bible-content hash, and pipeline source hashes.
Matching wall and process CPU p50/p95, maximum, and first measured turn exclude library setup, audio accumulation,
recognition, network, and display. CPU time can exceed wall time when native
workers run concurrently. These timings are not audio-to-screen latency.

For timing comparisons, add `--repeat 4` to record the first replay plus three
warm replays using the same in-memory Bible snapshot. Every replay resets its
channels and sessions. The first run is reported separately; it is not a cold
OS-cache measurement because import has already touched the database. The
optional `benchmark` section retains each run, reports whether all outcomes
agree, and computes warm p50/p95 from the pooled per-turn timings rather than
averaging percentiles. Top-level accuracy still counts each fixture case once.
The default `--repeat 1` retains the original report structure.

Inspect the maximum and each run's `firstTurn` timing alongside percentiles.
A single expensive lazy index build can disappear below p95. The first measured
turn need not be the first turn to use a particular retrieval path; retain the
per-turn rows to locate delayed setup or expensive cases. Warm aggregate timing
includes a maximum, while first-turn timing remains specific to each run.

Run comparisons sequentially on the same machine with the same fixture,
library-content hash, settings, and repeat count. Record other substantial
workloads on that machine. A few repeated warm runs show timing variability;
they do not isolate all host load or prove a latency guarantee. Do not treat
repeated runs as additional independent accuracy observations.

The matcher can recognize a distinctive exact quotation from another installed
edition and resolve its canonical passage in the selected edition. The target
must cover the same verse interval; this does not perform versification mapping
or supply missing Bible text. Include multiple installed editions in the
snapshot when evaluating this behavior. Competing references, generic phrases
such as “haven't you read in your Bible”, and incomplete negative statements
must not become automatic publication evidence.

Publication checks include wording next to the matched phrase in the same
sentence. Later narration must not hide a changed short ending, and an
unchanged tail must not validate a rewritten negative proposition before it.
A recognizable but approximate quotation in another installed edition may
still prepare the selected edition's passage for review; recognizing its source
does not make the altered wording exact publication evidence.

English word-form matching and a bounded sentence pass can recover some short
quotations obscured by changed pronouns, archaic verbs, or surrounding
commentary. A bounded passage retriever also uses distinctive words to search
the existing full-text index and inspect neighboring verses. This can recover
some narratives whose identifying actors, actions, and numbers occur across
verse boundaries. English number words and digit forms are normalized for
retrieval, while source actors and numerical details remain evidence checks;
cropping a phrase must not erase a contradictory name or age. Results resolve
to available canonical text in the selected edition.

For review retrieval, an explicit book hint, a short literal word pattern, or
additional evidence from the same spoken window can help distinguish passages
that share an opening phrase. Conflicting book hints and unrelated neighboring
speech do not supply that evidence. A person's name alone in a neighboring
verse must not widen the proposed passage. Generic devotional or prophetic
language remains an abstention challenge even when several common words occur
in the Bible; include those negatives in every evaluation set.

An isolated descriptor in a neighboring verse also cannot widen a narrative
suggestion. A shorter passage must independently meet the evidence checks;
otherwise the matcher abstains. Literal phrases, explicit book hints and a
continuation that distinguishes competing passages retain their separate checks.

One isolated matching word in neighboring context must not alone widen a
narrative range. The shorter passage must qualify independently, or the matcher
abstains. A literal phrase, explicit book context, or a continuation that resolves
competing passages can supply additional evidence; repeated supported words
still count when checking the neighboring verse.

Short whole-clause recovery can also accept one changed word when several other
canonical passages independently attest that replacement across installed
English editions. The surrounding words must agree in order. Unchanged
coexisting occurrences of both words and overlapping verse layouts do not count
as independent witnesses. Capitalized changed words also abstain, so alternate
proper names cannot become general substitutions. This evidence is narrow and
contextual; it does not make the words universally interchangeable. Competing canonical matches retain
ambiguity even when one is unavailable in the selected edition.

Sparse narrative recovery verifies a named grammatical subject and an asserted
event in at most three adjacent verses. A person sinking must not match a boat
sinking near that person. Death predicates and nominal forms retain the same
actor; negated, uncertain or hypothetical events cannot supply affirmative
evidence. Adjacent pronouns require a previously observed local pronoun;
unsupported intervening clauses break that continuity. Unsupported details in
the governing event statement cause abstention. Multiple
verified canonical events remain ambiguous before selected-edition availability
is checked. This is bounded lexical parsing, not general narrative reasoning.

These additional recoveries and retained quotation fragments prepare review
suggestions; they do not gain automatic-publication permission. Retrieval has
fixed input, candidate, and neighboring-passage limits and can abstain or report
ambiguity when evidence is insufficient. It uses lexical evidence and existing
indexes, with no language-model call or general semantic understanding of
narratives, synonyms, mixed quotations, or every paraphrase. Chapter and
relative-verse directions also depend on the Follow reading setting and current
displayed passage.

Keep regression cases for both retrieval and action policy: ordinary preaching,
personal vows, generic introductions, changed negation, wrong references,
parallel accounts, different translations, split quotations, and chapter/verse
directions. A newly correct suggestion can still be an incorrect automatic
action under a review-only label. Preserve those labels during comparison and
inspect the separate publication-policy metric instead of silently relabelling
the case. Keep station-specific findings and private report links outside this
tracked document. Older immutable reports retain the source hashes recorded at
their execution; new helper files are added to subsequent report provenance.

Compare the same frozen fixture/library/preferences before and after a change.
Cases chosen to fix known errors are development evidence; retain a separate
sermon for final assessment. Preserve the first results of a sealed challenge;
once inspected and used for fixes, it is development evidence too. Then replay
original audio at normal speed through
the real input path and rehearse with projection, streaming, media and Notes
active. Neither replay nor saving labels trains any model automatically.
