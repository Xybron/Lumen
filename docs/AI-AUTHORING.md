# AI authoring and song discovery

Notes and the song editor share **Clean up** above the message field. Selected
text is edited when present; otherwise the full message is used. The context
menu includes the same action. Notes also offers **Turn into key points** and
**Make concise**. Cleanup edits only the private draft, with Undo. It does not
publish, update a slide, or save a library song. If the draft changes while a
request is running, the result waits for review instead of replacing new typing.
Leaving the editor cancels the request. Each AI request accepts up to 20,000
characters; longer songs can be cleaned in selections.

Cleaned notes speak to the congregation. A point the preacher makes in the first
person ("my family") is said to the reader ("your family"). Bible verses, words
quoted from someone, prayers and declarations said together, and what is true only
of the preacher, such as a testimony, keep the first person. Dropping phrases into
a note never calls AI: they arrive as spoken, and one **Clean up** covers them all.

Lyrics cleanup uses AI for section boundaries. All distinct source lines remain
in their original order. Exact normalized duplicate lines are removed, leaving
the first occurrence. Different verses and negations are retained. The model
returns source line indexes rather than generating replacement lyrics.

In Lyrics, **Find online** searches titles, artists and remembered lines in any
language, including Twi/Akan. Catalogue suggestions start after 350 ms without
typing; a wider web search starts after 900 ms. Both are automatic, cancellable,
and protected against stale responses. The top three results combine a fast
catalogue match with discovered web pages; an already selected preview stays
stable as more results arrive. Each result shows its source. A search miss says
“Couldn’t find matching lyrics”, never that no lyrics exist anywhere online.
Service failures are shown separately from a completed search with no matches.

LRCLIB supplies catalogue records and lyrics. Title/artist pairs such as
`Number One - Dunsin`, `Number One by Dunsin Oyekan` and
`Dunsin Oyekan - Number One` query separate fields. Artist words are checked
against artist metadata, not sung lyrics. A remembered fragment can be identified
by AI, then verified against actual catalogue records.

Web discovery uses real search results; model-supplied URLs must appear in the
search tool's sources or citations. It preserves the query language and can
search spelling variants. Web preview retrieves the selected public page and
uses strict integer line selections to extract its lyrics, preserving source
wording and Unicode. It never substitutes lyrics generated from model memory.
Pages that block fetching, require sign-in, or do not expose full lyrics show an
explicit import error and an **Open source** link. Another result or pasting
lyrics into **Add a song** remains available. Discovery and accessibility cannot
be guaranteed for every page on the internet.

**Paste link** accepts a public lyrics page address, including an address pasted
straight into the search field. Paste-link mode waits for **Fetch lyrics** (or
Enter), then retrieves that page directly without a catalogue or web search.
Known Google redirect wrappers are unwrapped and tracking parameters removed.
The same public-address, DNS-pinning, redirect, timeout and size checks apply.
No page scripts execute and no station credentials are forwarded.

The page title, heading and metadata supply the suggested song title and artist;
metadata words are checked against the source. Unknown details use an editable
“Imported song” title and empty artist. Operators can review or edit those two
fields before **Import cleaned lyrics**. Fetching changes only the preview; it
never adds a library song, publishes, or updates the service setlist. Changing
the link, switching methods or closing the dialog cancels pending work. The
source URL uses the same stable identity as a web-search result, so reimporting
preserves an existing library song and its edits.

The preview starts on Cleaned, with an Original toggle. It removes repetitions,
uses AI section grouping where available, and limits long stanzas to six lines
for projection. Exact cleanup remains available if text AI is unavailable.
Import saves the cleaned sections and source attribution. **Also add to service
setlist** is optional. Reimporting the same catalogue ID or web URL reuses its local song without
overwriting edits. Neither import nor pinning sends lyrics live.

## Station configuration (internal)

Text AI uses `OPENAI_API_KEY` from the server environment, station `.env`, or
development root `.env`, in that order. Default model: `gpt-4.1-mini`. If absent,
the existing `ASSEMBLYAI_API_KEY` is used with its gateway's
`qwen3.5-4b-32k-fast` model. `LUMEN_TEXT_MODEL` can override the selected model.
Web discovery uses the OpenAI Responses web-search tool, also with
`gpt-4.1-mini` by default (`LUMEN_SEARCH_MODEL` can override it). Web search needs
`OPENAI_API_KEY`; catalogue search still works if web search is unconfigured.
The provider must allow access to the selected models. These names and credentials are
server-only; no provider branding is added to the operator controls.

Credentials are never bundled. Desktop configuration belongs in the existing
Application Support station `.env`, alongside the listening configuration.
Only explicit cleanup text and online search queries are sent to the service;
AI authoring does not automatically consume transcripts or saved notes. Requests
use timeouts, bounded responses, author authorization and rate limits. Notes
cleanup checks the channel's author permission. No draft text or credentials
are logged. Search and preview caches are bounded, in memory only. Public page retrieval
allows HTTP(S) on standard ports, rejects private/reserved addresses and embedded
credentials, checks each redirect, and pins validated DNS addresses. It executes
no page scripts and forwards no station credentials or cookies.

## Verification

```sh
npm --prefix backend run build
npm --prefix frontend run build
cd backend
node --import tsx --test test/authoring-assist.test.ts test/web-song-discovery.test.ts
node test/authoring-browser.mjs
node test/notes-resume-browser.mjs
node test/song-paste-browser.mjs
```

Browser tests use disposable stations and synthetic AI/song fixtures. They
exercise selected edits, Undo, context menus, concurrent typing, cloud errors,
debounce, stale responses, original/cleaned previews, import and setlist handling.
They do not access operator notes, microphones, recording or live outputs.

Web tests cover grounded sources, Twi preservation, duplicate removal, blocked
pages, search outages, stale web responses, attribution, private-address rejection
and imports without publishing. Direct-link tests cover URL validation, Google
wrappers, metadata extraction, edited titles/artists, preview-before-import,
keyboard fetching, cancellation, reimport and preserving source attribution.
