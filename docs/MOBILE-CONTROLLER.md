# Remote control

Lumen's `/remote` surface is a focused phone, tablet and PC controller, not another production
engine. The station continues rendering, recording and streaming if a phone
closes, loses Wi-Fi or releases control. No cloud connection or paid service is
required on a functioning local network. A public Lumen Watch link grants no
controller access.

## Controls

On a phone, navigation sits along the bottom in portrait and moves to a side
rail in landscape. Scene actions and channel publishing/navigation have their
own space; scenes, search results and long passages scroll independently.
Rotating or switching tabs retains the selected scene and prepared content.
Quick Switch returns to Preview & Take when leaving Multiview or losing control.

The header shows **Take control**, **Take over** or **In control**. Open the
device options button (or **In control**) to see this device's permissions,
release control, view Home Screen installation instructions or disconnect.

- **Multiview:** a muted live Program monitor at 640×360 / 15 fps, plus actual
  rendered scene previews from the station's shared 320×180-per-scene atlas.
  The atlas targets at most 7.5 fps with a 1.5 Mbps ceiling per viewer and
  preserves tile resolution where supported; audience outputs keep their own
  encoding settings.
  Cameras, media and channel content are rendered into the tiles; inactive
  scene previews do not start a new production output or audio route. These
  compact confidence previews adapt to device/network load and are not full
  quality audience feeds. Scene animations appear at their final pose.
- **Preview & Take:** tap a scene to inspect it locally, then Cut or Fade (0.5s).
  Program and the selected scene remain visible. The switching bar has reserved
  space below the scrollable grid and never floats over scene tiles. Phone
  landscape uses a split layout; tablet and PC show more scenes at once.
- **Quick Switch:** explicitly enable one-tap switching using Cut or Fade. All
  remote scene takes preserve the main operator's prepared Studio Preview.
- **Channels:** Browse, Prepared and Live workspaces for Scripture, lyrics and
  presentations. Choose an installed Bible version, search a reference or words,
  review the full text and deliberately Send live. Browsing versions never
  changes the station's active version. Prepared content remains available after
  publication, live verse/section navigation, and switching remote tabs.
  Recent preparations are held only in this open device session. Live controls
  step backward/forward and hide/show the channel. Channel control never takes a
  Studio scene or changes the audio mix. Existing channel ownership is respected.
- **Audio:** identify the existing Main input and its connection/mute state, see
  signal level, mute/unmute and adjust that input's volume. Main input selection,
  the rest of the mix and output mute stay in Studio.

New pairings default to scene switching only. Channels and Main audio are opt-in.
Pairing grants Studio, channels and/or Main-audio control explicitly. It does not
grant scene editing, key access, recording/stream start/stop, device capture,
file access or local administrator login. Pairing and opening the controller do
not change any production settings. Deliberate accepted controls do change the
requested live state, so rehearse using test scenes/channels first.

## Local desktop rehearsal

Build, start the normal station and open `/remote` on the **same desktop** for a
loopback rehearsal. In Studio, sign in with the existing local operator account,
open **Remote control**, choose permissions, generate a one-use pairing code,
then paste it into the controller. No additional account or team membership is required. Use a different browser context to rehearse
another phone. The default local development password is not a production
credential; use trusted local operator accounts and change weak/default
passwords before normal use.

`127.0.0.1` on a phone means the phone itself, not the station. For an actual
phone, enable the dedicated HTTPS listener below. Do **not** expose the backend
port or Vite dev server on `0.0.0.0` to work around this.

## Actual phone on the church Wi-Fi (development)

The installed app needs none of this: use **Turn on phone access** (see
[Installed desktop station](#installed-desktop-station)). For a development
checkout:

1. Find the station's connected private IPv4 address:

   ```sh
   npm run mobile:setup -- --help
   ```

2. Generate local-only TLS files (OpenSSL must be on PATH):

   ```sh
   npm run mobile:setup -- --address 192.168.1.20
   npm run build
   ```

   Replace the example with the actual address. This creates private
   `.mobile-local/` settings, a local CA and a 90-day server certificate. It
   never changes OS trust, installs software, changes firewall/router settings
   or overwrites an existing trust anchor. The files are Git-ignored. Never
   share `ca-key.pem` or `server-key.pem`, and never upload them to GitHub.

3. Transfer **only** `.mobile-local/tls/lumen-mobile-ca.crt` to the authorized
   phone using a trusted method. Verify the displayed SHA-256 fingerprint with
   the station operator before trusting it using the phone's certificate
   settings. The CA can issue certificates only for private IPv4 addresses
   (10/8, 172.16/12, 192.168/16, 127/8) and `localhost`, never for a website;
   still install it only on devices you manage/trust, protect its private key
   and remove this trust when no longer needed. Settings made before this limit
   existed are refused: remove the old CA from each phone, rename
   `.mobile-local` and repeat setup. Do not train operators to bypass HTTPS warnings. An
   administrator-managed certificate already trusted by the phone is preferable
   for permanent installations.

4. Stop the old development command yourself, then start:

   ```sh
   npm run dev:mobile
   ```

   Occupied ports fail without killing an existing station. This starts the
   normal station on loopback and a **separate** HTTPS mobile listener bound to
   the selected LAN interface. It reuses the existing station directory; it
   does not reset scenes, saved stream keys or Main audio. No stream or
   recording starts automatically. Opening a new browser/phone cannot reconnect
   microphones/cameras captured by a different browser; those remain managed
   by the station operator.

5. Open **Studio → More Program controls → Remote control** on the station. Generate a pairing code
   with only the needed permissions. Open the displayed HTTPS `/remote` link
   on the phone and pair. An optional pairing link carries its one-use code in
   the URL fragment, which the controller immediately removes from history.
   Treat the code/link as a temporary secret and share it only with the intended
   operator. Codes expire after a short interval and work once.

6. The phone starts in monitor-only mode. Tap **Take control**. Another phone
   must explicitly confirm takeover; releasing/disconnecting does not stop
   production. Desktop operation remains available and an authorized desktop
   operator can revoke a paired device in **Remote control**.

No firewall, router port forwarding, domain, cloud resource or paid add-on is
created. Guest Wi-Fi/client isolation may prevent phones reaching the station;
ask the network administrator to provide an appropriate trusted team network,
not to disable security globally. If the station IP changes or certificates
expire, deliberately archive the old `.mobile-local` directory and repeat setup
for the new address, then replace/remove old device trust as appropriate.

## Installed desktop station

Open **Studio → More Program controls → Remote control** and choose **Turn on
phone access**. This one step makes a private certificate authority for this
computer in `<station>/remote-control/` (on macOS
`~/Library/Application Support/Lumen/station`) and a 90-day server certificate
for every private network the computer is on: wired LAN, Wi-Fi and its own
hotspot (macOS Internet Sharing, usually 192.168.2.1; Windows Mobile hotspot,
192.168.137.1). It needs no OpenSSL or restart and changes no firewall, router
or OS trust setting. VPN, virtual-machine and container adapters are left out.

The station re-issues the server certificate from the same authority whenever
the computer's addresses change (a new network, the hotspot turned on) or the
certificate nears expiry, so a phone that trusts the authority keeps working. It
listens on port 4433 of each private address only while Remote control is open,
a pairing code is waiting or a phone is paired, and stops after ten idle
minutes. When phones can't connect, the dialog says why: not set up, no network,
set up for another network (an older one-address setup), expired, needs repair,
port 4433 in use, or port 4433 reserved by Windows. Turning it on again reuses a
working authority; anything it replaces is renamed, except the private key of an
authority without the limit below, which is removed. The authority
lasts a year; after that each phone trusts the new one once.

The authority carries a critical name constraint: it can vouch only for private
IPv4 addresses (10/8, 172.16/12, 192.168/16, 127/8) and `localhost`. Even with
its key, nobody can use it to pose as a website to a phone that trusts it.
Lumen 1.1.18 and earlier made authorities without this limit. Lumen no longer
serves them: Remote control asks you to turn phone access on again, which sets
the old files aside and makes a limited authority. On every phone that trusted
the old one, **remove the old certificate first** (iPhone or iPad: **Settings ›
General › VPN & Device Management › Lumen Local Mobile CA › Remove Profile**;
Android: remove it from the user certificates in the security settings), then
save and trust the new one. A phone keeps trusting the old authority until
someone removes it.

The dialog shows one pairing link per network (**Network** or **Computer
hotspot**) and a QR code for the chosen one. **Connection help** offers **Save the
certificate** (the public authority only) and the one-time phone steps below.
Never share `ca-key.pem` or `server-key.pem`. Only the dedicated limited
controller listener is exposed. Explicit `LUMEN_MOBILE_*` configuration takes
precedence and keeps its single fixed listener. A `settings.json` made by
`setupMobile()` in `scripts/mobile-local.mjs` (version 1, one address) still
loads if its authority has the limit above; turning phone access on upgrades it
and keeps that authority.

Missing, invalid, disconnected or expired configuration disables LAN access
while local production starts normally. An occupied port does not stop Studio.
On a Mac with its firewall on, allow Lumen or “node” when asked.

On Windows, Lumen's engine is its bundled Node.js, so Windows Firewall asks
about **Node.js JavaScript Runtime** the first time phones can connect, right
after **Turn on phone access**. Tick **Private** and **Public** networks, then
choose **Allow access**: Windows often treats a new network, and its own Mobile
hotspot, as Public. The dialog says this before and after the step. If phones
still can't connect, use **Windows Security › Firewall & network protection ›
Allow an app through firewall › Change settings** and tick both for Node.js
JavaScript Runtime. Windows has no AirDrop, so send the saved certificate by
email or another trusted way. If Hyper-V or WSL reserved port 4433, the dialog
says so; restarting the computer usually frees it. The Windows installer runs
without administrator rights, so Lumen never adds firewall rules itself.

### First connection from iPhone or iPad

In **Remote control → Connection help**, choose **Save the certificate** (or use
the public `lumen-mobile-ca.crt` of a script setup) and transfer only that file
to the intended device (for example, using AirDrop). Open it and install the
downloaded certificate profile in Settings. Then use **Settings → General →
About → Certificate Trust Settings** to enable trust for **Lumen Local Mobile
CA** (an app setup adds the computer's name). Verify its fingerprint with the
station operator; do not bypass Safari certificate warnings.

Apple documents [profile installation](https://support.apple.com/en-gb/102400)
and the separate [certificate trust step](https://support.apple.com/en-ie/102390).
After this one-time setup, join the station's network or its hotspot, create a
fresh pairing in **Studio → More Program controls → Remote control**, scan its
QR code, open Safari, and choose **Pair this device**, then **Take control**.
Start the engine from Studio before testing scene switches. This setup has no
device-management, VPN or additional account payload.

## Use as a Home Screen app

On iPhone or iPad, open the remote address in Safari, choose **Share → Add to
Home Screen**, enable **Open as Web App** when offered, then Add. Launch the new
Lumen Remote icon and pair there; Safari and a Home Screen app may use separate
sessions. The icon launches a dedicated app window with portrait/landscape
layouts, safe-area spacing and a keyboard-aware Scripture search workspace.
The phone header and pairing screen include these instructions.

See Apple's [iPhone instructions](https://support.apple.com/en-az/guide/iphone/iphea86e5236/26/ios/26)
and [iPad instructions](https://support.apple.com/en-gb/guide/ipad/ipad8f1f7a29/ipados).
Other browsers may offer their own Install app option. A manifest and icon are
served through the limited HTTPS gateway. There is no service worker caching
station state or live commands: the station must be running and reachable.

## Production configuration

The same backend can load administrator-managed TLS without the development
launcher:

```sh
LUMEN_MOBILE_ORIGIN=https://station.example.org:4433
LUMEN_MOBILE_HOST=192.168.1.20
LUMEN_MOBILE_PORT=4433
LUMEN_MOBILE_TLS_KEY=/absolute/private/server-key.pem
LUMEN_MOBILE_TLS_CERT=/absolute/private/server-cert.pem
```

Use a trusted certificate matching the exact origin, keep its private key
owner-only and configure the service environment securely. The main backend
must remain trusted/loopback. The mobile listener exposes only the phone UI,
built static assets and limited `/api/mobile/` controller endpoints—not the
legacy station APIs, media library, admin endpoints or raw Studio WebSocket.
Missing/partial TLS configuration fails closed. This phase is for a trusted LAN;
it is not a public multi-tenant control gateway or an internet relay. Remote
internet control needs a separate reviewed deployment/access layer.

## Connection and command safety

The screen distinguishes current station connection from production-engine
status. Missing/stale state, hidden/offline tabs, absent control lease and
in-flight actions disable mutation controls. Read-only state reconnects
automatically. Live commands are never saved in the offline draft outbox,
automatically retried or replayed after reconnect. If a command's response is
lost, inspect refreshed Program/channel/audio state before trying another action.

Server-side authority enforces scoped permissions, short-lived one-use state
tickets, revision checks, bounded requests and a renewable single-phone lease.
A phone also sees only what it was paired to control: scenes and Program need
**Scenes**, channel text and items need **Channels**, and the Main input needs
**Main audio**. Every phone sees the engine state and who has control.
The listener holds at most 256 connections, 128 from one address, closes one that
sends no request within about ten seconds, and refuses compressed requests.
Expiry, revocation, restart and changes in the authorizing operator's permissions
invalidate control. Sessions are temporary HttpOnly cookies, not shared desktop
credentials. Exact Origin/Host checks supplement SameSite cookies; see
[OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
Network phones use HTTPS; loopback rehearsal is treated separately, consistent
with [secure-context requirements](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Secure_Contexts).

## Verification

```sh
npm --prefix backend test
npm run test:mobile
```

Browser tests use disposable station data, test certificates and generated
media—not the operator's scenes, saved keys, microphones or Main audio settings.
Accepting the test CA in an automated browser is isolated test behavior, not a
production TLS bypass. Test on an actual authorized phone/network before relying
on the controller during a service; phone sleep, Wi-Fi and certificate trust are
device-specific operational checks.

The remote browser fixture also checks exact-scene switching while desktop
Preview changes, Quick Switch, real inactive media previews, twelve scenes,
three simultaneous Program/scene-atlas viewers, and phone/tablet/PC layouts. Screenshots and measured monitor frames are retained
under `work/remote-control/`. This is a local browser load test, not proof of
physical-device Wi-Fi performance. Run the packaged desktop output/recording
smoke check separately before installing.

For a focused layout and control regression, run
`LUMEN_REMOTE_UI_ONLY=1 node backend/test/mobile-controller-browser.mjs` after
building. This covers small-phone portrait/landscape layouts, reachable touch
targets, rotating device options, retained selections, channel actions, Main
audio and reconnection. It skips the concurrent-viewer production load check.

For combined production checks, use disposable fixtures:

```sh
LUMEN_BROADCAST_REMOTE_LOAD=1 LUMEN_REHEARSAL_SECONDS=12 node backend/test/broadcast-browser.mjs
LUMEN_DESKTOP_REMOTE_LOAD=1 LUMEN_DESKTOP_OUTPUT_PROFILE=1080p30 LUMEN_DESKTOP_OUTPUT_SECONDS=30 node desktop/scripts/smoke.mjs --app /absolute/path/to/Lumen.app
```

The first exercises a paired remote alongside local RTMPS/HLS streaming,
projection and recording; it never contacts real streaming platforms. The
second uses the packaged runtimes, twelve moving scene previews and an actual
Electron audience window. `LUMEN_DESKTOP_REMOTE_LOAD` accepts 0–3 devices.
Browser load measurements retain both presented frame rates and the output
baseline; a 15 fps monitor target is not a guarantee of physical-device decode
cadence. Native 1080p/30 checks remain a separate gate.
