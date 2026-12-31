# Lumen on Windows, Mac and the web

The desktop edition packages the existing Lumen web interface and local server
inside Electron. The source-based web edition continues to use the same frontend,
backend and `.lumen` data format. Desktop users do not need Git, Node.js, npm,
Chrome, FFmpeg or a terminal to operate their station.

## Install on the church Windows laptop

1. Download the Windows installer, `Lumen-<version>-win-x64-setup.exe`, from the
   build supplied for this test. Use this installer on a 64-bit Intel or AMD
   Windows 10/11 computer. Windows ARM packages are not included in this build.
2. Run the installer, then open **Lumen** from the Start menu or desktop shortcut.
   The application starts its local server automatically.
3. Sign in with your church's Lumen account, or create one, then choose
   **Activate this computer**. The installed app has no built-in username or
   password.
4. Open **profile image → Settings → Data & defaults → Open data settings → Import**, choose your `.lumen` file,
   select **Preview file**, review the selected content, then **Import selected**.
5. Connect your camera through its capture card. In Studio, add a Camera source,
   allow camera access, select the card and check its preview. Device selections
   are specific to the laptop; choose resolution, frame rate and audio again.
6. Click **Start engine**. Check the external display, playback and recording
   before using the station for a service.

The first desktop package is a test build. If it is unsigned, Windows may show an
unrecognized publisher warning. A signed distribution requires a configured
publisher certificate; packaging alone does not provide that identity. Use only
the exact installer provided by the Lumen project, and check it first.

### Check an installer before opening it

When an update is available, Lumen shows the installer's **SHA-256** beside each
download link. That value comes from Lumen's signed release record, not from the
download page, so a replaced installer cannot match it.

- **Windows:** open PowerShell, type `Get-FileHash` and a space, drag the
  installer into the window and press Enter.
- **Mac:** open Terminal, type `shasum -a 256` and a space, drag the installer
  into the window and press Return.

Compare every character; capital letters make no difference. If they differ,
delete the file and do not open it.

## Install on a Mac

Choose the **arm64** build for Apple silicon or **x64** for an Intel Mac. Open
`Lumen-<version>-mac-<arch>.dmg`, drag **Lumen** into **Applications**, then open it.
Follow the same sign-in and import steps as Windows. Allow camera and microphone
access when requested. Screen sharing may also require permission in macOS
**System Settings → Privacy & Security → Screen & System Audio Recording**.

In Studio, add a **Screen share** source. The desktop picker separates **Windows**
from **Screens**: select an app window, then **Share window**. Use search to find a
window and **Refresh** after opening or restoring one. To change an existing
source, open its properties and choose **Choose screen or window**. If macOS only
shows Lumen or hides other apps, use **Open Settings** in the picker to enable
screen recording for Lumen; reopen Lumen if macOS requests it. Minimized windows
or windows on another desktop may need restoring first. A closed window is never
replaced automatically with a whole-screen capture.

If access is already enabled but no windows appear after a local update, turn
Lumen off and on in **Screen & System Audio Recording**, then quit and reopen it.
If needed, remove the stale Lumen entry there and add `/Applications/Lumen.app`
again. Ad-hoc builds have a different code requirement after each package;
macOS can reject the updated app while still showing the old permission as on.
Release builds need a consistent Developer ID signing identity to retain that
permission across updates. Do not reset all system permissions or edit TCC data.
If the stale identity persists, with the operator's approval quit Lumen and run
`tccutil reset ScreenCapture app.lumen.studio`. Reopen Lumen, request screen
sharing, enable its fresh entry in System Settings, and quit/reopen once more.
This targets only Lumen's screen-capture consent; it does not grant access.
The picker distinguishes denied access from source-list failures and retries
failed preview enumeration without thumbnails. Diagnostic entries in
`desktop.log` include permission status and source counts, not window titles.
macOS window discovery also uses a bundled ScreenCaptureKit helper to include
windows on other Spaces. It returns window metadata and app icons, and only runs
after capture consent. The selected window is checked again before capture.
Restore a minimized window before sharing it. Screen capture still goes through
Electron; the helper does not record video or audio.

Development builds are not Developer ID signed or Apple notarized unless signing
credentials were configured when packaging. macOS may therefore block the first
launch. Verify the build's source and use macOS's approval flow for that app;
do not disable Gatekeeper globally.

## Move your library from the development Mac

In the existing Lumen station, open **profile image → Settings → Data & defaults → Open data settings → Export**.
Select the Bibles, songs, media, presentations, scenes and other content you want
to take, then export the `.lumen` file. Copy it to the destination computer and
import it there. Accounts and device-specific camera/microphone selections remain
local. The installer contains no development-station accounts, media, scenes,
recordings or screenshots.

In **Data settings**, **Notes** lists Notes channels separately from Presentations.
Selecting a Notes channel includes its saved slides, private writing drafts,
saved transcript phrases and every saved creative set (content and design).
Images used only by a private draft are included automatically. Studio scene
exports also include the Notes channels they depend on. Imported Notes are new
copies, with their slide links and media references updated; existing notes and
live outputs remain unchanged. Cleared phrases are not restored to the transcript;
saved creative sets keep their own source text. Active listening sessions are not
transferred. Older archives still open and identify when only
published Notes slides are available. Creative sets use the receiving station's
workspace name and logo when exported again.

The separate **Clear data** review includes Notes and saves `notes.db` in its
recovery folder before removing selected channels. It blocks removal of media
still used by a retained private draft and requires another review if Notes
change while a clear is being prepared.

## Daily use and saved data

In **Outputs → Screens**, choose **Add screen** or open an existing screen's
settings. Choose a connected display, select **Follow Program** or a scene,
then choose **Show on screen**. **Movable window** is an explicit alternative.
Screen names and audio controls are under **Name & audio**; **Hide picture**
remains available directly on each screen card. Viewing links have their own
**Share a link** tab, where you choose the content and sharing destination.
Screen setup never starts an output just because you select a display.
The desktop app opens assigned outputs fullscreen automatically, including after
reopening Lumen. **Esc** exits fullscreen; **F** or the Fullscreen button toggles
it. On macOS, fullscreen outputs stay above the menu bar and Dock across focus
and desktop changes. The View menu's fullscreen shortcut uses the same output
mode; the operator window keeps its usual window behaviour. macOS's own fullscreen
is off for output windows: the green button only makes them larger. **Manual window**
opens windowed. Assignments stay on this computer; if an
assigned display disconnects, its output closes rather than moving onto the
operator's screen. Reconnect the screen and open the output again.

Open Lumen using its app icon. The backend and required runtimes start with the
app; there is no command window to keep open. Keep the Lumen app running during
production. Stopping a recording before quitting lets it finish saving. Quitting
the desktop app stops its local engine and outputs.

While the engine is starting/running or a recording is active, the desktop app
prevents idle display sleep, including when its controls are minimized. It
releases that protection after stopping. This does not disable manual locking,
override lid closure, or change system power settings; rehearse with the display
awake before a service.

Use **File → Open data folder** to locate this station's data. It is separate
from the installed application, under the operating system's per-user application
data folder. Application upgrades reuse that station rather than replacing its
library. A fresh install on another computer creates a fresh station. Make a
`.lumen` export or copy the station folder while Lumen is closed before moving
machines or removing local data.

### Several accounts on one computer

Each account has a space of its own: a station folder with its notes, scenes,
media, recordings and settings, and its own browser storage. The first one stays
in `station`, where it always was; the others are in `stations/<id>`. The open
one is named in `desktop.json`. A folder set with `LUMEN_DATA_DIR` holds one
station and offers no other accounts.

**Account menu → Switch account** signs out and lists the accounts. Choosing one
closes Lumen and opens it again in that space, and asks for its password. Stop
streaming, recording, listening and the Studio engine and close projection
windows first; Lumen refuses to switch otherwise. Only the open space runs, so
schedules, phones and outputs of the others wait.

The bin beside an account moves its folder to the Trash after a confirmation and
frees its license, which needs internet. It asks for no password, like the folder
itself. The open account can't be removed. An empty new space takes about 160 MB.

If an account was deleted, choose **Create account → Create it again with the
same email**. Once the address is confirmed and the service no longer knows the
old activation, the station and everything in it belong to the new account.

`node desktop/scripts/check-account-spaces.mjs` checks all of this in the real
desktop shell, with a stand-in service and a disposable folder. Set
`LUMEN_SMOKE_APP=/absolute/path/to/Lumen.app` to check a built Mac app instead.

Cloud listening is ready after signing in and activating an approved workspace.
Open **Lumen Listen → Cloud**, choose the microphone or audio input and select
**Start listening**. New Macs do not need a provider account, API key, terminal
command or a copied `.env` file. An internet connection and microphone permission
are required. Notes, Scripture and Lyrics use the same workspace access check.
Use **Check again** to retry after reconnecting or activating the workspace.

The installed app requests a short-lived streaming credential from the hosted
listening service using this computer's activation proof. The permanent provider
key stays on the server. Tokens are held only in backend memory and never saved
in station exports, application resources or the frontend. Revoked, suspended or
expired activations cannot start cloud sessions; an offline license does not
grant cloud access. Existing local speech models remain available offline.

Source/development stations can still configure `ASSEMBLYAI_API_KEY` in the
process environment, project `.env`, or a private station `.env` (in that order).
Existing stations with an explicitly configured key retain that configuration;
fresh managed installations use workspace access automatically. Provider keys
must never be bundled with a distributable. Starting from Scripture links only that
channel. Lyrics and individual Notes can explicitly link to the same audio
session; unlinking the last channel stops listening.

Notes has one permanent entry in the dock. New Notes channel instances cannot
be created. Existing Notes-only channels appear together in the visual library
while retaining their original storage identities, slides, private drafts and transcripts;
Notes in mixed presentations stay where they are. In Studio, use **New source →
Lumen channel** to add Notes, select its layer, then choose **Full screen**, **Bottom** or
**Top** in the inspector. Full screen uses the saved slide design. Bottom and
Top use the layer's own text and background controls over the scene.

Notes, Presentation, Timer and Studio share 30 built-in backgrounds. In Notes,
choose **Background → More backgrounds**; in a Presentation slide, **Background →
More**; for Timer, open **Edit timer → Appearance → Channel design**. The gallery previews each
style and works offline. Presentation changes apply when saved; Notes keeps
them in its private draft until you update the slide. Timer saves its design
automatically. Studio's **Full design** includes the Timer background, while
**Timer only** leaves the scene behind it visible. Choosing a custom Timer
colour replaces its gradient with that solid colour.

For a Studio scene, choose **Scene** in the Design inspector, then
**Background → More backgrounds**. The background sits behind every layer and
saves with the scene. Edits stay in Preview until **Cut** or **Fade**; an already
live or pinned scene keeps its committed design. Custom colour replaces the
gradient. Scene thumbnails, Multiview and phone previews use the same design.

### Scripture layers and media fills

In **Studio**, add a **Lumen channel → Scripture** source to a scene and select
its layer. The **Design → Scripture** section controls verse body, reference,
Bible version and copyright line separately. Select an element row to change its
font, size, color, alignment, case and spacing; use its eye button to hide or show
it. Reference formats include the full reference, chapter/verse over the book, or
numbers only. All elements follow the same live Scripture channel. The **Copyright
line** of a Bible is off until you switch on its eye. Apart from that line, existing
layers retain their previous rendering until a Scripture control or preset is
applied.

**Explore design presets** offers Broadcast split, Glass ribbon and Minimal.
Presets replace this layer's geometry, fill and Scripture typography. Composition
controls adjust layout, column width, gap and vertical alignment. **Shared text
effects** controls the layer's outline and shadow; Layout includes padding.

Lyrics sources have the same controls in **Design → Lyrics**. Choose **Lyric
lines**, **Song title**, **Section label** or **Credits** to style and show/hide
it independently. The title comes from the song; credits use its author and
copyright fields. The **Section label**, such as Verse 1 or Chorus, is off until
you switch on its eye. A name that only counts, like “Section 3”, is never on
screen. Line and stanza breaks are preserved. The **Worship clean**, **Glass
ribbon** and **Full screen** presets provide starting layouts. Composition adds
stacked, title-above and split-details layouts. Apart from the section label,
existing Lyrics layers keep their previous appearance until an element control or
preset is applied. The same image/video fills and shared outline/shadow settings
work with Lyrics.

**Fill** on text, shapes and styled channel layers opens Solid, Gradient, Image
and Video settings. Choose existing media or upload artwork. **Crop** fills the
frame, **Fit** preserves the entire image/video with transparent uncovered areas,
and **Stretch** changes its aspect ratio. The nine-position grid places the media
inside the frame. Fill opacity leaves text opacity unchanged. Dimming preserves
PNG/WebP alpha and uncovered space. Transparency inside a video requires a file
and codec the playback engine supports; an ordinary opaque video remains opaque.
MOV files prepared as H.264 do not preserve an alpha channel. Video fills are
always silent. Their preview stops when the fill popover closes.

Design edits stay in Preview until a Cut or Fade. Committed Program and pinned
output snapshots keep their previous styles. Clearing a Scripture channel also
hides that layer's fill, revealing the scene beneath. Styles and media references
are retained in scene copies, saved station data and portable Studio exports.

Run `npm run test:studio:scripture` for the isolated UI/Program regression; the
test uses synthetic media and a temporary station, never the operator's data.

### Crop, frame masking and smooth source morphing

In **Studio**, every layer includes a **Crop & frame** section in the Design
inspector (with Focus and Zoom framing for camera, screen share, image and video
layers, and full masking across shapes, text and channels). Masking and framing
belong to each layer in that scene, leaving the underlying shared source
untouched in other scenes. Choose a quick frame ratio (`16:9`, `4:5`, `9:16`,
`1:1`), switch between **Rectangle** and **Oval** mask shapes, adjust **Focus**
(nine-point anchor or exact X/Y%) and **Zoom** (100%–300%) on media sources, or
trim **Top / Right / Bottom / Left** edge crops. Double-click any unlocked layer
on the canvas (or select **Crop on canvas** in the inspector or context menu) to
drag crop edges and pan directly; press **Enter** or **Esc** to finish.

When fading between scenes that share a source (matched by `sourceId`, such as a
camera appearing full-screen in one scene and masked to a portrait frame in the
next), **Fade** smoothly morphs the shared source's position, mask, framing,
corner shape and opacity without double-exposure or audio interruption, while
scene-only layers and backgrounds blend cleanly around it. A text or colour layer
that looks the same in both scenes (same content, style, place and size) stays on
screen at full strength; an entrance it has in the next scene still plays.
Interrupting a morph mid-transition smoothly redirects from the current on-screen
position. **Cut** always remains an immediate switch. Toggle **Morph shared sources
on Fade** (on by default) in **Settings → Data & defaults → Studio transitions**.

Run `npm run test:studio:morph-crop` for the isolated Crop & frame and live
Program morph regression.

### Scene templates

In **Studio**, **New scene** (or **+** in the Scenes sidebar) opens a
categorized template gallery with a one-click **Blank scene** option. Filter by
category (**Camera & Teaching**, **Split & Side-by-Side**,
**Picture-in-Picture**, **Worship & Lyrics**, **Preaching Combos**, and
**Service & Timers**) or search by keyword. Cards show a clean layout wireframe
at rest and crossfade to a live-style production preview on hover (or toggle
**Example** to preview all layouts filled). Selecting a template auto-binds your
station's existing cameras, screen shares, image slideshows, and
Scripture/Lyrics/Notes/Presentation/Timer channels (reusing shared sources so
**Morph on Fade** works immediately between scenes), or creates editable
placeholder frames for any unconnected slot. Creating a scene from a template
only adds a draft in Preview and never changes Program or live audio.

### Dynamic image slideshows

In **Studio → New source → Media library → Image slideshow**, build a reusable
live-rendered photo reel from your Media Library (multi-select existing images
or upload/drop multiple photos at once, then reorder or edit anytime without
rendering a video). Slideshows render smoothly in real time with **Apple Grow**
Ken Burns motion that continues moving through overlapping crossfades, optional
Netflix-style dark scrim vignettes, optional editable per-slide captions
(**Tag / Eyebrow**, **Title**, **Subtitle** — leave blank for photo-only slides),
and automatic **Blurred backdrop** framing so square or portrait church flyers
never have text cropped. Combine a slideshow source standalone or with any Timer
channel using the pre-service presets under **Service & Timers**, and control
motion, pacing, scrim, shuffle, captions, and Play/Pause/Next/Jump live from
the **Slideshow** panel in the Design Inspector. All slideshow images are
tracked in Media Library usage and packaged automatically in `.lumen` exports.

The floating channel dock stays available above workspace panels, including
Notes and nested pickers. Choose Studio or another channel directly; Notes saves
its private draft before switching and stays open if that save fails. Unfinished
song and slide edits are kept privately for the current signed-in session and
return when you reopen that editor. Switching workspaces does not publish them.
Leaving Notes with a note open and coming back through the dock shows that note
again, with its transcript panel, selected phrases, scroll positions and writing
cursor. Closing the note, or choosing Notes in the dock once more, goes to the
visual library, and Notes then opens there. This lasts until Lumen quits or the
person signs out. A slide opened from Media is shown on its own, without the note.
Opening or switching cards does not change Program. Use **Present now** to present
the opened workspace; its slide controls stop at that workspace’s boundaries.

In **Go Live**, each new stream starts with **Stream only** selected. Choose
**Stream + record** to save Program video and Main audio on this station for
that stream. **Review stream** shows the destinations, quality and recording
choice before anything starts. An existing recording is shown separately and
continues without creating a second one. When ending a stream, **Keep recording**
is selected by default; choose **Stop both** to finish that recording as well.

The top-bar **Record** button opens an illustrated confirmation showing the
current Program and audio status. Only **Start recording** starts capture (and
starts the engine if needed); Cancel, Escape and closing the dialog do not.
Stopping an existing recording remains a direct action.

Original recordings are in the `recordings` subfolder of that station folder.
The **Recordings → Storage** window shows its exact path. To put future
recordings on another drive, close Lumen, move the **entire station folder**
there, and set the user environment variable `LUMEN_DATA_DIR` to the moved
folder's absolute path before reopening Lumen. On Windows, for example, run
the following in PowerShell, then sign out and in so the Start menu uses the
new environment variable:

```powershell
[Environment]::SetEnvironmentVariable('LUMEN_DATA_DIR', 'D:\Lumen\station', 'User')
```

Keep `recordings`, `clips`, and the other station files together; saved clip
projects refer to originals in that folder. The **Delete recording** action
removes an original from the library only when no retained clip project or
export needs it. Lumen places a recovery copy in `backups/data-clear` inside
the station folder, so deleting from the library does not immediately reclaim
disk space. Review and remove old backups from the data folder separately when
you are certain they are no longer needed.

On a Mac, Lumen makes the station folder readable only by the person who runs it.
A drive that cannot store permissions (such as exFAT) still works, but other
users of that computer can read the folder.

The production engine's Chrome runs in its browser sandbox. If a computer cannot
start it that way, Lumen starts it once more without the sandbox and writes
`[chromium] Running without the browser sandbox` to `desktop.log`; report that
line, because imported media is then less well contained.

The package includes Electron, a Node.js runtime, the production Chromium
renderer, Windows/Mac FFmpeg and native database/image libraries. It also includes
the local Whisper runtime and the **Base English** listening model. Larger and
multilingual listening models are optional; installing them is separate from
the core desktop setup. Cloud collaboration and remote streaming still need
their normal network/service configuration.

Full audience outputs prefer H.264 when both endpoints support it. Once the
running sender confirms H.264, it may use up to 8 Mbps; congestion control still
adapts to available bandwidth. Other negotiated codecs retain their previous
bitrate settings. Compact operator previews, Multiview, input publishing and
recording keep their existing encoding settings, and phones on a
[remote link](REMOTE-LINKS.md) get small pictures of their own. Output
diagnostics report the negotiated codec and configured bitrate ceiling. Initial
connection bandwidth estimation can briefly reduce resolution before full HD
settles; a frame-rate check alone does not prove full-resolution delivery.
The managed Mac renderer uses software WebRTC video encoding. After its full audience
H.264 sender produces frames, it requests resolution-preserving adaptation;
under constrained bandwidth or processing power this can reduce frame rate.
The preference is per sender and does not change shared Program tracks,
recording, private monitors, or other platforms. Unsupported browsers retain
their previous adaptation policy with a bitrate-only update.
If a connected preferred encoder repeatedly reports zero frames, the affected
viewer retries with the browser's default codec and bitrate. That decision is
retained for that viewer until it disconnects, while other viewers keep their
encoding settings. Missing or failed stats alone do not trigger a codec change.

## Building a desktop package

These instructions are for the computer producing the installer. Computers
receiving that installer do not need any of these build tools.
Build on the target operating system and architecture: Windows x64, Mac arm64 or
Mac x64. Native database/image dependencies, FFmpeg and the bundled Node runtime
must match that target. Do not copy the Mac's `node_modules` into Windows.

### Build the Windows installer locally

Install these on the Windows build computer:

- Git for Windows, Node.js **22 x64**, and CMake for Windows. In the CMake
  installer, enable its **Add CMake to PATH** option.
- Visual Studio 2022 Build Tools with **Desktop development with C++**, including
  the MSVC compiler and a Windows SDK. This compiles the bundled Whisper runtime;
  people installing Lumen do not need a compiler.
- The VS2022-compatible Windows Driver Kit (26100), its Visual Studio integration,
  ATL/Spectre libraries, and NSIS on PATH for the virtual-device package. The
  unsigned development driver cannot be installed as a production audio driver.
- [MSYS2](https://www.msys2.org/) in its default `C:\msys64` folder. Its MinGW
  compiler builds the bundled FFmpeg and codecs from the included source set.

Open the **MSYS2 MINGW64** terminal and update its packages:

```sh
pacman -Suy
```

If the update asks to close the terminal, reopen **MSYS2 MINGW64** and run that
update command again. This is MSYS2's [normal full-update procedure](https://www.msys2.org/docs/updating/).
Then install the build tools, accepting the default package selection:

```sh
pacman -S --needed base-devel mingw-w64-x86_64-toolchain perl diffutils
```

Close the MSYS2 terminal when installation finishes. The Lumen build invokes
its compiler automatically; do not run the npm commands below inside MSYS2.

Open a new **Developer PowerShell for VS 2022** window after installation. Run
each command only after the preceding command succeeds:

```powershell
cd $HOME
git clone --branch prod https://github.com/Xybron/Lumen.git
cd Lumen
node --version
cmake --version

npm.cmd ci
npm.cmd --prefix frontend ci
npm.cmd --prefix backend ci
npm.cmd run desktop:install
npm.cmd run desktop:test
npm.cmd run desktop:package
# Set LUMEN_SMOKE_ACCOUNTS_FILE to two approved diagnostic accounts first;
# see docs/DISTRIBUTION.md. Do not use operator credentials.
npm.cmd run desktop:smoke
```

`node --version` must report `v22...`. Authenticate to GitHub if requested using
an account with access to the repository. If this checkout already exists, open
that folder and use `git pull --ff-only` instead of cloning a second copy.
If MSYS2 was installed elsewhere, set
`$env:LUMEN_MSYS2_ROOT = 'D:\msys64'` (using its actual folder) in the same
PowerShell window before `desktop:package`.
Use an MSYS2 installation folder without spaces; the repository folder may
contain spaces.

The build needs internet access to obtain its pinned runtimes, the browser and
the default speech model. The first FFmpeg/codec source build takes several
minutes; later builds reuse their compiler cache. The generated installer bundles
those files, so the recipient does not repeat the downloads to run the local
application.

When the build and smoke check succeed, the installer is:

```text
desktop\dist\Lumen-<version>-win-x64-setup.exe
```

`desktop\dist\SHA256SUMS.txt` contains its checksum. Run the installer on the
church laptop, then follow the first-run and import steps above. The native
Windows build and smoke check must be run on Windows; a successful Mac build
does not verify the Windows executable.

### Rebuild on the same Windows PC

After the one-time setup above, rebuild from any terminal (PowerShell, cmd or
Hyper) in the repository folder:

```powershell
desktop\scripts\build-windows.cmd
```

It loads the Visual Studio 2022 build environment itself, so a Developer
PowerShell is not required. It finds NSIS in its default folder, pulls `prod`
with `--ff-only`, reinstalls the dependencies of any project whose lockfile no
longer matches its last install (or whose `node_modules` is missing), runs
`desktop:package`, and prints the installer path, size, SHA-256 and source
commit. Each install records its lockfile's SHA-256 in that project's
`node_modules`, so a manual `git pull` or an interrupted run still triggers the
reinstall. Options:

- `-Smoke` also runs the packaged smoke check; set `LUMEN_SMOKE_ACCOUNTS_FILE`
  first. Use it before distributing an installer.
- `-Install` reinstalls every project's dependencies.
- `-NoPull` builds the checkout as it is.

Bump `desktop/package.json`'s version for each distributed build so the
installer name changes. `LUMEN_MSYS2_ROOT`, `LUMEN_MAKENSIS` and
`WindowsTargetPlatformVersion` are honored if set.

To publish a checked installer on lumenlive.app, run
`node scripts/publish-installer.mjs` in the repository folder. It checks the
installer against `SHA256SUMS.txt` and asks for a short-lived R2 key at hidden
prompts; `downloads-site/README.md` (**Add real installers**) has the steps.

### Installer branding

Both installers use the Refract artwork in `desktop/assets/installer`. The
Windows wizard (`installer.nsh`) has a Lumen welcome and finish page, charcoal
header and Segoe UI text, is DPI-aware, and swaps in sidebar/header bitmaps
drawn for 100, 125, 150 or 200% display scaling. The Mac disk image shows a
drag-to-Applications window whose icon positions come from `layout.json`.
Finder draws icon labels black in Light mode and white in Dark mode, so the
label pills use a mid-tone that reads with both. After changing the design,
re-render on a Mac with Google Chrome and commit the output:

```sh
node desktop/scripts/render-installer-art.mjs --preview
```

`--preview` writes both Finder label colors to `desktop/.cache/installer-preview`.

### Build on a Mac

Install Git, Node.js 22 for the Mac's architecture, and Apple's Xcode Command
Line Tools (`xcode-select --install`). The preparation script obtains CMake when
it is absent. From the repository root, run:

```sh
npm ci
npm --prefix frontend ci
npm --prefix backend ci
npm run desktop:install
npm run desktop:test
npm run desktop:package
npm run desktop:smoke
```

The desktop scripts build the existing web application, prepare an allowlisted
resource tree and package it with Electron Builder. They do not require GitHub
Actions. The normal web build and `npm start` commands remain available.

The staging area is `desktop/build/resources`; distributables go into
`desktop/dist`. Neither directory belongs in Git. The package includes compiled
application code and runtime assets only. Station `data/`, `.env` files, screenshots
and working-directory secrets must never be copied into the resource tree.

For a native unpacked build, run the packaged smoke check. Without arguments it
finds the current platform's build in `desktop/dist`:

```sh
node desktop/scripts/smoke.mjs
```

You can also select an explicit Mac application:

```sh
node desktop/scripts/smoke.mjs --app /absolute/path/to/Lumen.app
```

On Windows, pass the unpacked executable instead:

```powershell
node desktop/scripts/smoke.mjs --app .\desktop\dist\win-unpacked\Lumen.exe
```

The smoke check restricts PATH to system tools, runs two disposable stations,
checks bundled native dependencies, warms up the bundled Whisper model without
a microphone, signs in, exports and imports a synthetic
`.lumen` archive, starts the bundled production browser, makes a short recording,
and checks shutdown. While recording generated 1080p motion, it measures the
output for 12 seconds with the operator window visible and another 12 seconds
with that window minimized. Both phases require at least 20 presented frames per
second, no one-second frame gap, and changes in the decoded picture. The retained
`output-continuity.json` includes actual received resolution, frame gaps, dropped
frames and renderer diagnostics; WebRTC may reduce transmitted resolution under
load, so passing this check does not establish full-HD delivery or a sustained
30 fps service. It tests the package selected by `--app`, not unbundled source
changes. Packaged apps ignore Node's inspector, which the check needs, so it runs
a temporary copy of that app with only the inspector switched back on (and, on a
Mac, signed again for this computer). The package itself is not changed. It never reads the operator's station or opens a physical
camera/microphone. Its artifacts remain in a temporary directory for diagnosis.
Its temporary stations are deleted when the check ends unless
`LUMEN_KEEP_TEST_DIRS=1` is set.

Automated checks do not establish compatibility with every capture card, audio
device, display or GPU. Test those on the actual church computer, including a
restart and a longer recording. A build is ready to distribute only after its
native packaged smoke check succeeds. Signing and notarization are separate
release steps.

### Test current desktop source with existing runtimes

For a quick performance regression run, build the current source and supply an
already-installed or checksum-verified Electron runtime matching the exact
version in `desktop/package.json`:

```sh
npm run build
LUMEN_DESKTOP_OUTPUT_SECONDS=30 node desktop/scripts/smoke.mjs --source /absolute/path/to/Electron.app
```

`--source` clones `desktop/build/resources` into a temporary directory, verifies
that its backend lockfile matches the current checkout, and overlays the newly
built frontend, backend and shared modules. It rejects stale builds. It launches
the current `desktop/app` code with disposable stations; it does not patch an
installed app or use the operator's library. Existing native runtimes must
already be prepared for the current platform and architecture. No downloads or
native rebuilds occur in this mode.

The duration is per phase (12–300 seconds): output plus recording with the
operator visible, then with the operator minimized. The report identifies
`source` versus `packaged` mode and retains frame measurements and renderer
diagnostics. Source mode supports quick comparisons; validate the finished
package separately with the default packaged smoke command before distribution.

To qualify full-HD output on a target machine, add
`LUMEN_DESKTOP_OUTPUT_PROFILE=1080p30`. Each phase then requires at least 28
presented fps, 1920×1080 for at least 95% of the measured time, no frame gap of
250 ms or longer, and a 95th-percentile gap of at most 70 ms. The default
`continuity` profile remains the broader startup/recovery check described above.
Neither short profile replaces a service-length test with the actual displays,
capture devices and content.

For repeated startup/reconnection checks, retained encoder diagnostics, and
interpretation of frame versus heartbeat delays, see
[Encoder reliability](ENCODER-RELIABILITY.md).

### Grouped channel dock

The floating dock groups channels by type. Its count is the number of channels,
not slides. Click a type to return to its last-used channel, or use its arrow to
choose another. Individual channel options (rename, duplicate, reorder and
delete) live in the workspace sidebar. Scripture is one permanent shared channel:
its dock entry opens the Bible workspace directly, with no instance switcher,
duplicate, rename or delete action. Opening Scripture on a station without one
initializes it once. Existing channel IDs, Bible settings and scene connections
are preserved. Lyrics exposes its list through the switcher above the service
setlist. **Manage** opens that workspace directly; no channel-manager dialog opens.
The Timers dock entry shows the selected timer's running value in place of its
name, including while working in another channel. Pausing freezes that value;
**Reset timer** stops it and restores the name. Other running timers never take
over this entry: choose a different timer from its dropdown to follow it.
An armed timer shows **Scheduled** in the dock until it starts.
The dock's **Delete all** action names the affected channels and scenes before
confirmation. **Undo** restores saved content and connections; it does not
reconnect Lumen Listen. Shared songs, Bible versions and media stay in the library.

### Scheduled timer starts

In **Timers → Edit timer → Schedule → Start timer**, choose **Manual**, **At a
time**, or **After a delay**. Countdown and count-up timers support scheduled
starts. For a countdown, **Finish at** calculates the start by subtracting its
duration. For example, a one-minute countdown ending at midnight starts at
23:59. Dates and times use the displayed schedule time zone; ambiguous or missing
daylight-saving times must be corrected before arming.

The Schedule pane keeps the calculated start/finish summary and its controls
together. A compact status under the preview reopens it. Timing contains the
duration and after-timer actions; Appearance remains a separate tab.

A Sonner notification names the timer when it starts or resumes, including while
the operator works in Notes or Studio. Automatic Program starts update that same
notification when the take completes; a failed take is reported separately from
the running clock. Notifications are excluded from audience outputs and are not
replayed for timers already running when the app opens or the station restarts.

Saving settings does not arm a timer. Press **Arm timer** in the Schedule footer to commit the start;
**Cancel schedule** disarms it, and **Start now** consumes the trigger and starts
from the full duration (or zero for count-up). **Edit schedule** disarms before
unlocking timing fields. Appearance can still be edited while armed. Timing
changes from another operator also disarm the schedule. **Reset timer** cancels
the pending trigger. Scheduled timers ignore the ordinary Program entry/restart
and exit/pause policies so scene changes cannot shift their deadline.

**While waiting** can show the prepared timer, a holding message, or hide the
entire timer layer. **Show on Program at start** is optional and
requires Studio access. Arming this option prepares the engine; the timer takes
Program only at its start. Otherwise, it runs wherever it has already been placed.
Existing **At zero** and **After timer** settings apply. After-timer actions run
wherever the timer is, or only while it is on a screen, as chosen there; the line
under the preview says so beforehand, and why they did not run afterwards. Ten
seconds before, every operator can cancel them ([Timer channels](TIMERS.md)).
**Show on Program at start** applies to an armed start. After a reset, arm the timer
again or use **Send to Program**.

Keep Lumen open on an awake computer. The station persists the absolute start
time (including delays) and owns all timing; navigating or reloading an operator
page does not change it. A delayed tick catches up to the scheduled clock.
Reopening before the start retains the schedule and prepares its optional output.
Reopening after the start catches up the clock without an automatic Program take.
An entirely missed countdown or completion more than five seconds late does not
replay Program actions. The timer reports what happened.

### Floating and Docked Multiview

An open Multiview stays visible when moving between channels, Studio, Media,
Settings, Recordings, the Clip editor and Switcher. Its position and size remain
unchanged; collapsing it stays respected during navigation. On channel workspaces
(**Notes**, **Scripture**, **Presentation**, **Lyrics**, and **Timer**) on wide
windows, drag the Multiview header to the left or right edge—or use its header
placement buttons—to dock it beside the channel content. Docking is shared
across all channels, preserves live feeds without reconnecting, adjusts to a
stacked monitor rail when narrowed, and includes a draggable resize divider;
drag the docked header away from the edge to return to floating. The open Notes
editor and floating toolbar automatically stay clear of the docked panel.
Reopening or reloading an operator page restores its saved layout. Audience
outputs and the separate full-page Multiview do not show an extra floating
window.

### Music queue

In Studio's audio panel, open the current track to manage music. **Add music**
offers the Media library or an audio upload. Drag a track's handle to reorder it;
the focused handle also supports Up and Down arrows. Removing a track from the
queue keeps the file in Media.

The four playback icons are **Play once**, **Repeat track**, **Play queue** and
**Repeat queue**. Hover or focus an icon to see its name. Play queue stops after
the final track; Repeat queue returns to the first track. Changing modes never
starts music: press Play or choose a track. **Monitor** controls local listening;
music continues to feed Program's Main mix independently of monitoring.

### Account-screen acceptance check

After building and installing a local Mac update, the focused check below launches
that installed app in a new `lumen-desktop-smoke-*` temporary station. It signs in
with the first account in an explicitly supplied diagnostic-accounts file, checks
Studio and Notes editing/presentation, and releases that diagnostic activation.
Use an approved diagnostic workspace with no active installation. The check never
opens or changes the operator's station, and never requests a recovery email or
changes an account password.

```sh
LUMEN_SMOKE_ACCOUNTS_FILE=/absolute/path/to/diagnostic-accounts.json \
  node desktop/scripts/check-account-entry.mjs /Applications/Lumen.app
```

Email delivery and a real password reset are a separate operator walkthrough:
choose **Forgot password?**, enter the account email, then enter the eight-digit
code and a new password. Sign in again after the success message. This does not
reset station content or change the workspace license.

### Local Mac update retention

Use `node desktop/scripts/update-mac.mjs /absolute/path/to/Lumen.app` for future
local updates. Quit Lumen first. The updater verifies signatures, stages an APFS
clone, and keeps the previous app in `desktop/backups` for rollback until the
update is confirmed. It never writes to Application Support, notes databases,
media, recordings or training data.

Launch the installed app and check Studio and Notes. Once it works, run
`node desktop/scripts/update-mac.mjs --confirm-working`. This moves the previous
app, and any older timestamped app backup, to the Trash. No app backup is kept
after that; until the Trash is emptied, the old app can still be put back, and
emptying it frees about 2 GB for each version. Confirming is refused while an old
app from `desktop/backups` is open. A pending update blocks another installation
until confirmed, preventing backup accumulation. On a failed launch, restore the
previous app; do not confirm it. Station-data snapshots are deliberately outside
app-retention cleanup.


### Test Scripture Follow reading

In Scripture, open **Lumen Listen**, choose **Cloud**, enable **Follow reading**
and select **Auto publish**. Start listening and cite a passage. Read the displayed
verse through to its end; Lumen follows to the next verse. Try “next verse”,
“go back”, “next chapter”, “previous chapter”, “let’s go to verse seven”,
“no, verse nine”, “let’s move to chapter four” and
“give me KJV” or “give me this in the NIV” (or another installed translation). Prepare only shows suggestions
without publishing. Manual Scripture changes disarm Auto publish; unlink and
relink the channel to explicitly arm it again.
Chapter directions start at verse 1 and retain the current book and translation.
At the first or last chapter, an unavailable chapter leaves the live passage unchanged.
A named chapter such as “if you go to the book of Ecclesiastes 3” also starts at
verse 1 with Follow reading enabled. Prepare only previews it; Auto publish
updates the channel live cue. Saved live content survives app restarts until
replaced or cleared; a new listening session does not replay old speech.

While listening, the panel shows the input, current publishing mode and live
transcript. Open **Settings** for microphone testing, local model preferences,
and **Save last 12 seconds for review** or previously saved listening examples.

### Offline operation

See [Offline operation](OFFLINE.md) for local and internet-only capabilities,
connection indicators, speech-model preparation, and offline regression checks.

### Managed distribution builds

Packaged builds require a confirmed church account. New workspaces receive an
approved Free license; Pro upgrades are managed manually in Supabase. See
[Distribution](DISTRIBUTION.md) for LAB setup, 30-day offline permission, manual
releases, customer readiness and diagnostic smoke accounts.
The local update and `--confirm-working` procedure above is unchanged.

### Notes recaps and sharing

Notes opens as a visual library. **New creation** starts a blank note for the next
service and keeps every previous note, transcript and creative set. Each compact
card shows its preview, date, title and slide/phrase counts. Clicking anywhere on
the card opens its workspace. Generated slides stay together on one card. Search
finds private titles and saved sets. Cards use the latest creative cover’s actual
title and chosen style. New creations start only from the library.

Use a card’s **⋯ → Delete note…** menu to permanently delete that note after a
confirmation naming it. Deletion removes its grouped slides, private draft,
transcript and creative sets. There is no Trash or Undo. Shared media stays in the
library. Stop or unlink an active listener before deleting its note; a note
currently shown on an output must be blanked or replaced. Stale workspaces cannot
restore a deleted note. Only deletion identities are retained to prevent stale
writes and finish interrupted cleanup after a restart. Existing recovery
snapshots and previously archived data are not purged by this update.

The Notes workspace keeps Transcript, Your notes and Slide preview together.
Narrow windows stack the panes. Lumen Listen lives in the Transcript header;
opening Notes does not start audio. Empty transcripts show the graphite-and-glass
illustration, then a waiting message when linked, and live words as speech arrives.
Completed phrases reveal the selection/insertion controls and the Transcript
options menu for Copy and Clear. Returning from another workspace preserves the
draft, transcript selection and scroll positions.

Notes and Create & share use the full window height with a small outer inset.
The movable dock floats over these workspaces; moving or collapsing it does not
resize the workspace. Create & share uses the same charcoal UI theme as Notes,
while exported artwork retains the selected design theme.

Open a Notes workspace and choose **Create & share**, or **View creatives** when
a saved set exists. Generate a recap from the captured transcript or paste a raw
service transcript. A centered editorial panel pairs the original prism artwork
with a compact form; it stays bounded on wide screens and stacks on small screens.
The source switch uses neutral platform colors. **Return to Notes** leads back
to the workspace when no transcript is captured. The form keeps **Service details**
collapsed for the optional title, preacher, Scripture and date. Activated desktop installations
use the managed authoring service automatically; no station API key is needed.
Explicitly configured stations retain their existing provider/model settings.
Generation requires internet; reviewing, editing and exporting saved recaps
work locally. A transcript is sent only when **Create recap** or
**Create new set** is pressed.

The result opens as an editable, already-generated recap. Review names,
references and any flagged uncertainties. Edits save privately to this note;
the original transcript and live slide are unchanged. Reopening loads the saved
recap without another AI request. **View creatives** opens the illustrated sharing
choices directly. The **Creative options** menu contains **New creative set** and
**Transcript source**. A title picker appears only when multiple sets exist, and
reopens any previous set for editing, design and export.
Existing recaps upgrade additively and retain their content and revisions.
Select transcript phrases and choose **Create & share** beside **Insert into
notes**, or right-click the selection. The source preview shows exactly those
phrases, and only their server-validated text is sent when you create the set.
Clearing the current transcript does not remove saved creative sources.
**Transcript source** opens the exact text used for the saved recap in its own
view. **Create a new recap** opens a separate form; **Back to recap** returns to
the previous workspace without discarding an unsubmitted transcript. Notes,
Design and Share always open directly, without a generation form above them.

**Design** offers 18 styles in three groups, Classic, Bold and Crafted, and each
has several backgrounds: 96 looks in all. The study images come in portrait,
square, story and landscape, the PDF in portrait and landscape, and the Social set
in portrait, square and story. Visual format cards show each shape and orientation.
Image and PDF choices save independently. Style changes keep the selected page and
scroll position, prepare the next design behind the current preview, then crossfade.
Rapid choices settle on the last selected style. Reduced Motion skips the fade.
Long sections continue across readable pages rather than clipping.

The **Social set** is six cards: a cover, three key points, **This week** and
**Scriptures**, the list of passages used in the message. The station builds that
list from the recap's references and fills it from the transcript; AI does not write
it. It can be edited, taken out and put back in **Design**, and writing the set
again keeps an edited list. Sets saved before 1.1.23 gain the third point and the
list when they open. The church logo from Settings shows on the cards while
**Show church logo** is on.

Styles and backgrounds are listed in `shared/creative-styles.js`. Their pictures in
the picker are drawn from the styles themselves: after changing a style, run
`node scripts/render-creatives.mjs --only <style>`. Keep new style files as `.js`
files directly in `shared/`, because the desktop packager copies only those.

The recap browser regression also runs in the Mac runtime with
`LUMEN_TEST_ELECTRON=1 node backend/test/notes-recap-browser.mjs` after building.
It uses a disposable station and checks painted previews with and without a
logo, style transitions, page retention, formats and actual image/PDF downloads.
`node backend/test/creatives-browser.mjs` covers the picker, the Social set and the
Design tab's layout in the same way.

**Share** presents four equal choices: download the Social set with its caption,
copy the complete text (WhatsApp or plain text, with optional emojis), download
numbered PNGs in a ZIP, or download a PDF. Images and PDFs include a discreet **Created with** credit beside Lumen’s
official mark and wordmark on every page. Copied text keeps **Created with Lumen**.
Each **Preview** action opens its own text, image or PDF view. Text formatting
has an **All share options** return action, and Design has **Ready to share**.

Administrators upload a church logo once in **Settings → Overview**, by choosing
or dropping a PNG, JPG or WebP up to 25 MB. It is saved at once and can be undone;
the notes preview shows it on image and PDF examples. See
[Church workspace settings](WORKSPACE-SETTINGS.md). Recap
images and PDFs use that saved workspace logo automatically, preserving its
aspect ratio. **Show church logo** can hide it for an individual recap; Create &
share has no second upload control. No placeholder logo is exported.


### Managed intelligent authoring

Fresh activated Mac installations can clean Notes, organize Lyrics and generate
Create & share recaps through the LAB authoring service. The UI remains provider
neutral. Only the selected text or transcript is sent when the operator invokes
an action; generation never publishes a slide. Saved recaps and exports remain
available locally. Internet and a currently approved workspace are required for
new generation. Provider failure leaves the original content intact.

Run the real installed-app acceptance check using an approved, unused diagnostic
workspace (the file must be owner-only and must not be committed):

```sh
LUMEN_SMOKE_ACCOUNTS_FILE=/absolute/path/to/diagnostic-accounts.json node desktop/scripts/test-cloud-authoring.mjs
```

The harness launches a disposable packaged Electron profile, strips provider
configuration, activates only a diagnostic workspace, and uses synthetic text.
It checks actual Notes/Lyrics cleanup, recap creation, copy text, PDF and PNG ZIP
exports, and restart persistence. It releases its diagnostic installation and
removes its temporary station afterward. The operator station is never used.
