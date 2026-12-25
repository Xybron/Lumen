# Offline operation

Lumen Desktop runs its station on this computer. Internet access is optional for
local production: launching/signing in, presentation and Notes editing, saved
lyrics, installed scripture translations, uploaded images/video/audio, Studio,
local outputs, recording, and local clip export use station files and services.
Fonts and the operator interface are included in the app, not loaded from a CDN.

A browser or phone connected to another station still needs that station's LAN
connection. Internet loss and losing the station are different conditions. Lumen
must never pretend a failed station write was saved, or replay a live command
when a connection returns. There is no service worker caching API responses or
stale station credentials.

## Connection status

The navigation shows Offline, Connecting, or Station not responding only when
attention is needed. Station not responding means this window cannot reach the
Lumen station itself, which is separate from internet access. It stays hidden
when online and never floats over workspace controls. Click the indicator for
details and Check again. It does not appear on audience, engine, or virtual
output pages. Status uses bounded HTTPS checks from the station to two
independent connectivity endpoints; these send no user content or credentials.
Checks begin after the local server has started, repeat approximately every 20
seconds, and are shared across windows. On a network that is connected but has
no internet, hostname lookups can hang for tens of seconds; the station keeps at
most one lookup per host outstanding and gives up at each check's deadline, so
local work never waits behind them. The UI polls the station separately and
repeats a station read once when a network change cuts it off. A captive portal
does not count as internet access. Restrictive networks blocking both check
endpoints may be reported as offline; allow `www.gstatic.com/generate_204` or
`cp.cloudflare.com/generate_204` when those networks should offer cloud
features.

The browser's online/offline hint alone never disables local station commands.
Cloud team sync runs on the client device, so its connection can differ from the
station's connection. Team also reports its own sync state.

## Feature availability

| Feature | Without internet |
| --- | --- |
| Presentations, private Notes drafts, saved songs, imported scripture | Available on the station |
| Uploaded image, video and audio library, usage tracking and deletion protection | Available |
| Studio, cameras, local display output, recording and clip exports | Available with the normal local devices/runtime requirements |
| Phones that are already in with a remote link, local Watch and network outputs | Available while devices can reach the station over the LAN |
| Opening a remote link on a phone | Requires internet, except at this computer’s own address: see [Remote links](REMOTE-LINKS.md#without-internet) |
| Local speech recognition | Available after installing a speech model on the station |
| Cloud speech recognition and AI cleanup | Disabled with an explanation; drafts remain intact |
| Online song search and fetching lyrics from web links | Disabled; saved songs and already loaded import previews remain usable |
| YouTube, Facebook, Instagram and hosted Watch | Require internet; stop controls and local recording remain usable |
| Team sign-in, invitations, membership changes and fresh downloads | Require the client device's internet connection |
| Previously synced team workspace edits | Retained locally and queued by the existing durable sync store; resume when authenticated connectivity returns |

Online features become available again after a successful check. Reconnection
never starts listening, publishes a slide, or begins a stream automatically.
Existing active streams retain their own transport recovery behavior. Cloud
listening capture is stopped on a detected outage; select Local or explicitly
start Cloud again after reconnecting.

## Moving between workspaces

Navigation retains loaded station content and refreshes it in the background.
Studio, Media, Recordings, and the clip editor keep their workspace controls
visible during an initial local read. A failed refresh keeps the last loaded
content visible and provides a retry beside the affected section. Saved scenes
do not wait for engine status; live controls still require a successful status
read. Returning to Media or Recordings restores session filters and browsing
position. Clip projects retain their normal unsaved-change confirmation.

These session caches are for navigation, not offline copies of a remote
station. They clear on account changes and never acknowledge failed writes.
Navigation and background refreshes do not start playback, recording, listening,
or live output. The desktop's local station remains available without internet;
a browser connected to another computer still needs that station connection.

## Opening Lyrics and Scripture

These workspaces read saved songs and installed Bible editions from the station,
not the internet. The interface remains visible while individual local sections
load. Returning to a channel retains its search and browsing position for the
current session. Optional listening settings or a failed library metadata read
do not block the whole workspace. Section-level retry controls handle a failed
station read; live controls wait for authoritative channel state.

## Prepare a station before a service

Install Lumen Desktop and check that your content and media are present locally.
Import any additional scripture translations and save the songs you need. If
using local speech recognition, install and test the chosen model while internet
is available. A URL to a remote resource is not an offline copy; import/download
needed resources in advance. Cloud-only content that has never been downloaded
cannot be recovered while offline.

Turn off internet access while keeping the station running, then rehearse your
presentation, Notes, media playback, output and recording. For phone control,
open the remote link first, keep that page open and keep both devices on the same
local network. The desktop app must keep running for other browsers and devices
to reach its station.

## Regression checks

- `backend/test/connectivity.test.ts`: bounded probes, captive portals, recovery,
  deduplication, request classification and local broadcast exceptions.
- `backend/test/offline-platform-browser.mjs`: local sign-in/reload, media and
  usage protection, Studio, status/recovery, external-asset independence and
  absence of status chrome on audience output.
- `backend/test/offline-authoring-browser.mjs`: offline private Notes, cloud
  controls, local speech choice, and search/import recovery.
- `backend/test/platform-navigation-browser.mjs`: cold workspace chrome, warm
  navigation state, failed local reads, and absence of production commands.
- Team browser fixtures cover offline queued changes and expired-token reload.

Browser fixtures use temporary station data and block or mock external requests.
They do not replace a hardware rehearsal with actual cameras, microphones,
projectors and network adapters.
