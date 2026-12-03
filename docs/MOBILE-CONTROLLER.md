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

## Actual phone on the church Wi-Fi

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
   settings. The CA has authority to issue certificates; install it only on
   devices you manage/trust, protect its private key and remove this trust when
   no longer needed. Do not train operators to bypass HTTPS warnings. An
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

The desktop backend can also load an optional private
`<station>/remote-control/settings.json` created by `setupMobile(options, directory)`
from `scripts/mobile-local.mjs`, where `directory` is that exact `remote-control`
folder. On macOS the default station is
`~/Library/Application Support/Lumen/station`. Generate this once with the
station's currently connected private address. Keep TLS files in the generated
`tls` subdirectory; the loader verifies file permissions, key/certificate match,
issuer signature, expiry and address. Explicit `LUMEN_MOBILE_*` environment
configuration takes precedence.

Restart Lumen after setup. The manager shows the secure LAN link and a QR code
for each one-time pairing. Devices must trust the generated public CA before
opening the link. QR pairing does not install certificate trust. Never share the
private keys. Only the dedicated limited controller listener is exposed.

Missing, invalid, disconnected or expired station configuration disables LAN
access while allowing local production to start. An occupied remote port does
not stop Studio. Address changes require deliberate setup maintenance; the app
does not change firewall rules, OS trust or router configuration automatically.

### First connection from iPhone or iPad

Transfer only the public `lumen-mobile-ca.crt` to the intended device (for
example, using AirDrop). Open it and install the downloaded certificate profile
in Settings. Then use **Settings → General → About → Certificate Trust Settings**
to enable trust for **Lumen Local Mobile CA**. Verify its fingerprint with the
station operator; do not bypass Safari certificate warnings.

Apple documents [profile installation](https://support.apple.com/en-gb/102400)
and the separate [certificate trust step](https://support.apple.com/en-ie/102390).
After this one-time setup, join the station's network, create a fresh pairing in
**Studio → More Program controls → Remote control**, scan its QR code, open Safari,
and choose **Pair this device**, then **Take control**. Start the engine from
Studio before testing scene switches. This setup has no device-management,
VPN or additional account payload.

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
