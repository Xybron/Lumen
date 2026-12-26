# Screens and view-only output links

Studio → **Outputs** keeps the existing Follow Program / pinned scene routes,
picture blanking and per-output audio controls. Delivery setup does not change
scenes, Program selection, source settings, Main audio or saved streaming keys.
Display choices are local browser preferences; viewer capabilities are kept in
the station's separate private `outputs/links-private.json` file.

## Connected monitor or projector

1. Connect the display in the operating system and use an extended desktop.
2. In an output card choose **Set up → Display → Find displays**.
3. Grant the browser's window-management permission, choose the monitor, then
   select **Open output**.
4. Press **F** or choose **Fullscreen** in the output window if requested by the
   browser. Sound starts muted; explicitly enable it only if needed.

Display enumeration/placement depends on the browser's Window Management API.
Use a supporting Chrome/Edge browser on localhost or HTTPS. Permission denial,
unsupported browsers and disconnected displays have manual-window fallbacks:
open the output, move it onto the projector, then fullscreen it. No permission
is requested until Find displays is clicked. There is no silent fullscreen or
physical cable/device-control claim. The operating system still manages the
projector's resolution, mirroring and connection.

## Same-computer and OBS links

Select **Program links** for the actual live Program picture and mixed Main
audio, independent of any pinned screen. Or choose the link icon on an output
card to share that specific routed/blanked output.

In **This computer**, choose **Create output link**, then **Copy**. Paste it into
an OBS Browser Source (normally 1920×1080), or open it in a browser. The viewer is
a small standalone page: no Studio interface, source names, scene document,
recordings, credentials or operator API. Controls appear only on interaction.
**F** toggles fullscreen. Enable **Request sound in this viewer** before copying
if sound should play in OBS; browser autoplay policies may still require
interaction. This preference never unmutes a source or changes Main audio. A
named output with audio disabled remains silent regardless of the link option.

Links contain a high-entropy viewer capability in a URL fragment. The player
removes the fragment immediately and keeps it in memory only. Save the original
full link in OBS; re-open that original link after a page reload. Never put it in
a public document or screenshot. **Revoke link** stops connected viewer peers;
creating it again issues a different key. This does not stop the production
engine or modify the output's route/audio.

The dedicated viewer listener defaults to `127.0.0.1:3485`, starts only after an
explicit link/network action and is separate from Studio's backend. A busy port
produces an error rather than killing or reusing another application. Listener
startup is explicit again after a backend restart; saved link keys are retained.
There are at most four viewers per link and twelve across the listener.

## Local-network screens

In **Local network**, select a connected private IPv4 interface and confirm.
Then create/copy its network link for a device on the same trusted network.
The loopback listener stays available, so enabling LAN does not invalidate an
existing same-computer OBS link. Switching the interface disconnects only the
old network viewers. Selecting **Off · this computer only** disables LAN.

LAN uses HTTP/WebRTC on the selected private interface. The OS firewall and
network must allow the dedicated viewer port and local WebRTC media traffic;
guest Wi-Fi/client isolation can prevent the connection. Keep this on a trusted
church network. **Do not port-forward or tunnel this listener or Studio's
backend to the internet.** Studio's main listener remains unchanged. LAN is not
automatically reopened after restarting the backend.

## Verification

```sh
npm run build
npm --prefix backend test
npm run test:outputs
```

Tests use disposable stations, generated picture/audio and local test tokens,
never real production settings. Display tests simulate display enumeration and
exercise a real output window; final physical-monitor/projector placement and
cross-device LAN/firewall behavior must be checked on the target hardware.

References: [Window Management](https://w3c.github.io/window-management/),
[Fullscreen](https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen).
