# Remote links

A remote link lets someone control Lumen from their phone's browser. They open it
like any other link: there is no app to install, no certificate and nothing to set
up on the phone. Remote links need Lumen Pro, or Pro time on the Free plan.

## Share a link

Open **Studio → More Program controls → Share remote** and choose **Create link**.
Send it with **Copy link**, or let people scan the code with their phone's camera.
Once a link exists, the phone button in the header opens the same dialog and shows
how many phones are in.

| Setting | Choices |
| --- | --- |
| Can control | Everything, or any of Scenes, Scripture, Lyrics, Notes, Slides and Main audio |
| Who can open it | Anyone with the link, or only the email addresses you list |
| Ask me before a new phone joins | On, unless you turn it off |
| Works until | End of today (4:00 the next morning), 7 days, or until you turn it off |

Every change applies at once and nobody needs a new link. You can have up to 20
links, for example a permanent one for the Scripture team and one for a guest that
ends today. Up to 16 phones can be in at the same time.

### Letting people in

When a new phone opens the link, every signed-in Lumen window shows a card with the
person's name and a number. The phone shows the same number, so the right one is let
in. Choose **Allow** or **Deny**. A phone you allowed comes back by itself from then
on, also next week. It has to ask again after half a year without use.

With **Only people I choose**, the page asks for an email address and sends a code to
it. If codes can't be emailed, the card shows the address and whether it is on your
list, and you decide.

### Taking access away

Remove one phone, turn the link off, or choose **Replace link**: the same link gets a
new address and the old one stops working. All of this works without internet and
without a plan. Signing out of Lumen leaves links on, because volunteers may still be
using them; the question that appears then says how many phones are in. Resetting the
password by email turns links off. Releasing the computer from its account ends them.

## On the phone

The top of the page shows the church's logo and name below the link's name, so people
always see which computer they control. Without a logo it is Lumen's mark. On a phone
held sideways both are in the menu.

- **Scenes** works like Multiview: Preview and Program on top, every scene below them,
  then Cut or Fade. Tapping a scene shows it in Preview on that phone only. Studio's
  own Preview never changes. While a [workflow](WORKFLOWS.md) runs, it says what is on
  and what comes next, with **Next**.
- **Scripture, Lyrics, Notes and Slides** show the words first. Nothing goes live until
  someone taps **Send live**, which goes on to the next one by itself, or **Previous**.
  **Tap to go live** in the menu sends with one tap. A small live Program picture stays
  on top, and **Hide**, **Show** and **Put on screen** beside it.
- **Main audio** mutes and sets the level of the Main input chosen in Studio.
- Program is live video without sound. With more than four scenes their pictures get
  smaller, so that eight phones never slow down a recording. Pictures need the Studio
  engine; without it the words and buttons still work.

Someone who helps every week can keep the page on their Home Screen: **Share → Add to
Home Screen** on an iPhone, **Add to Home screen** in Chrome's menu on Android. It opens
without the browser's bars and goes to the same link. The first time, it may ask to join
once more.

Several people can work at once, one per area: one on Scripture, one on Lyrics, one
switching scenes. Others see “Ruth is on Scenes” and can choose **Take over**. An area
is free again soon after its phone shows something else or is gone. The computer is never
locked and never has to ask.

A phone can only put a channel on Program when a scene already shows it. Show a new
channel once from the computer first. Phones can't edit scenes or workflows, start or
stop a stream or recording, see stream keys or files, or control timers.

## Without internet

Phones that are in and on the same network keep working when the internet goes down.
Keep the page open: the page itself comes from the internet, so a closed page can't be
opened again until it is back.

For a building without internet, use **Share remote → Connect without internet**. This
is this computer's own address. Each phone trusts its certificate once, which takes a
few steps in the phone's settings, and then opens the same link there. The dialog has
the steps for iPhone and Android, and for the question Windows Firewall asks.

## When something doesn't work

| What you see | What to do |
| --- | --- |
| Phone: "Can't reach Lumen" | Open Lumen on the computer and check its internet connection. If it is open there, the link may have ended |
| Phone: "This link has ended" | It was turned off, replaced or its time is up. Turn it on again and reopen the page, or send a new link |
| Phone: "Live pictures are off" | Choose **Start engine** in Studio. Words can be sent without it |
| Phone: "Other phones have the live pictures" | Up to 8 phones can have them at the same time. The buttons still work |
| Phone: "No live picture on this phone" | Its network lets no direct connection through. The buttons still work |
| Phone: "The computer is busy" | Pictures pause so that the recording, the stream and the screens keep running smoothly. They come back by themselves |
| Computer: phones say "over the internet" in the building | The network may keep devices apart, as many guest networks do. On a Mac, allow Lumen under **System Settings → Privacy & Security → Local Network** |
| Computer: "Lumen can't reach its remote service" | The internet works, but `remote.lumenlive.app` can't be reached. Lumen keeps trying. If it stays like this, the network may block that address: have it allowed, or use **Connect without internet** |
| Computer: "Another computer uses this one's links" | Lumen's data was copied to a second computer. Choose **Start again** on one of them |

## How it works

Three ways lead from a phone to the station. The page chooses by itself and moves
without anyone noticing:

1. **Direct** (WebRTC) between the phone and Studio's engine page. In the building it
   stays on the local network. It carries the live pictures and, once it works, the taps.
2. **The relay** at `remote.lumenlive.app`, a small Cloudflare Worker that both sides
   connect to. It also serves the phone page.
3. **The computer's own HTTPS address**, only when someone set it up.

What protects it:

- The part of the link after `#` holds a secret and the fingerprint of the station's own
  key. Browsers never send that part to a server.
- On every path the phone checks the station's key and both sides encrypt everything
  (P-256 keys and AES-256-GCM; `shared/remote-link.js`). The relay passes on sealed
  messages and sees only a random station address, IP addresses, times and sizes.
- The relay accepts a station only with a pass from Lumen's cloud, which an activated
  computer gets every few hours, and proof that it has the key for that address.
- The station decides everything: which link it is, who is asking, what they may see and
  do. It checks again at the moment a change is saved.
- A tap says what the person saw. If something else went live in the meantime, or the
  tap took longer than 5 seconds to arrive, nothing happens and the phone says so.
- An error in this part of Lumen ends one phone's connection, never the station.

The station keeps links, people and phones in `<station>/remote-links/`, readable only by
the user who runs Lumen. They aren't part of a station export. A phone keeps a random key
in its browser; the station stores only its hash.

### Networks

The computer needs outgoing HTTPS to `remote.lumenlive.app`. For direct connections from
outside the building, both sides use Cloudflare's STUN and TURN servers. Lumen opens no
port in the router. The computer's own address listens on port 4433 of its private
addresses, only while it is set up and a link is on.

### Where the code is

| Part | Where |
| --- | --- |
| The link, encryption and messages | `shared/remote-link.js`, `shared/remote-control.js` and their `.d.ts` files |
| The station | `backend/src/remote/` |
| Pictures from the engine | `frontend/src/lib/studio/remote-peer.ts` |
| The phone page | `frontend/phone.html`, `frontend/src/remote/`, built by `vite.phone.config.ts` |
| Share remote and the join card | `frontend/src/components/remote/`, `frontend/src/stores/remote-links.ts` |
| The relay | `remote-relay/` (setup and deployment in its README) |
| Passes and emailed codes | `supabase/functions/lumen-remote/` and its migration |
