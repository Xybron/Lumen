# Church workspace settings

Lumen presents one church workspace and one station account on each production
computer. Its license record is keyed by the existing immutable workspace ID.
Remote helpers pair temporary devices; they do not need team membership or a
separate account. Existing local account records and permission checks are
preserved for compatibility, but account creation and team management are no
longer exposed in the production interface.

This phase adds the local profile and license-record foundation. It does not
connect a license issuer, billing service, cloud-account activation flow, or
station-adoption migration. The license is shown truthfully as **Not activated**.
That state does not restrict existing local operation or require internet to
sign in, edit content, project, or record. It is not proof of a paid entitlement.

## Settings and personal accounts

Open **profile image → Settings**, or press **Cmd+,** on Mac / **Ctrl+,** on
Windows. The sidebar groups church workspace settings, this computer's local
features, and the signed-in person's account. Studio stays mounted while Settings
is open; opening or changing workspace details does not issue a Take.
On smaller screens, a labeled section picker replaces the sidebar. Related
settings share grouped surfaces, native selects, and visible keyboard focus.
Workspace and personal-account saves use brief, dismissible Sonner confirmations
below the header without moving the form. Errors stay beside the affected form
until they are resolved; an unsuccessful save preserves the draft.

Operator dialogs, menus, popovers and notifications share the surface, corner,
shadow and spacing tokens in `tokens.css` and `operator.css`. Studio and library
context menus use the same treatment. Keep these surfaces solid: they sit above
moving production previews and should not sample the background with blur.
Notifications leave the production status bar and default channel dock clear,
include keyboard-accessible dismissal, and respect reduced motion. Touch menus
and confirmation actions use 44-pixel minimum targets. These styles belong to
operator controls; projected content keeps its own presentation design.

**Overview** holds the church's name, location and logo, with a preview of the
places people meet them. Name and location are a draft until **Save changes**. A
logo shows and is saved the moment it is chosen or dropped, because there is
nothing to combine it with; its confirmation offers **Undo**, and a logo that could
not be saved stays in view with **Try again**. A line under the fields says where
the details are kept: on this computer, and in the account when there is one.

**Profile & security** updates the station account's display name, photo and
password. A photo is cropped in a dialog (drag, scroll, pinch, slider or keys),
saved with **Save photo**, and can be undone, replaced and removed. Password changes require the current password and revoke other local sessions,
including their ability to publish over an already-open connection.
Unsaved account and church-profile edits are protected when leaving Settings.

**Offline readiness** reports actual connection and installed-resource status.
**Data & defaults** holds import/export, Presentation defaults, live keys, and
capture agents. Presentation defaults keep a local draft, report changes made elsewhere,
and stay open if saving fails. Native selects use the same spacing and chevron
treatment as the rest of the platform.

**Live keys → Up and Down keys send live** is off by default, belongs to the
station and applies to every open window at once. When it is on, ↑ and ↓ on
Lyrics, Scripture and Presentation show the previous or next part, verse or
slide immediately, as a double-click does. A held key goes one step. With nothing
live, ↓ sends what is prepared. The keys keep their normal use in fields, menus,
tabs, popovers and dialogs. Exports leave the choice out, and an import never
changes it.

Shared preparation, team presence and People & access have been removed from
navigation. Old `/team` links return to Settings. The app no longer mounts team
presence in the background. Existing cloud/local records are preserved; this is
not an account deletion or a workspace migration. AI assistance is outside this
phase. See [Remote links](REMOTE-LINKS.md) for helpers who control Lumen from
their phones.

## Storage and authority

`workspace-settings.json` is a private auxiliary file beside the station's
existing `workspace.json`. The immutable identity file is never rewritten.
Settings are initialized lazily when an authenticated user first opens them.
Church name, location and logo are shared with people using this station, and
follow the church's account as described below.

- `GET /api/settings/workspace` requires a local authenticated session.
- `PATCH /api/settings/workspace` requires a local administrator and an exact
  current revision. It accepts only `revision`, `name`, `location` and `logo`.
- `GET /api/workspace/brand` and `/api/workspace/logo/:version` give out the name,
  location and logo without a session, because sign-in screens show them.
- `GET /api/people` and `/api/people/:id/photo/:version` need a session. `PUT` and
  `DELETE /api/settings/account/photo` change only the signed-in person's photo.
- A simultaneous or stale save receives HTTP 409; the interface must preserve
  the operator's draft so they can review current values before retrying.
- Workspace identity, license status and operator privileges cannot be changed
  through this profile endpoint.
- Missing, malformed, foreign-workspace, or unsafe existing settings are not
  silently replaced. A settings error does not prevent production startup.

Writes publish a complete private file atomically. The store serializes writes
within the station process, checks revisions, and preserves content, Notes,
production settings and the workspace identity. Existing station-process locking
continues to prevent multiple production processes sharing a data directory.

## Logos and people's pictures

`WorkspaceMark.vue` shows a church everywhere: its logo, or its initials until there
is one (also when the picture can't be loaded). Pages read it from the
`workspace-brand` store, which follows `workspace-updated` messages, so a change
shows in every window at once. `shared/logo-tile.js` picks what is behind a logo:
its own flat background, a light tile for dark lettering, or Lumen's dark tile.
Phones on a remote link get a small copy with their first message.

`PersonAvatar.vue` shows a person. Without a photo, `shared/avatar.js` draws a piece
of stained glass from a fingerprint of their username, so it is theirs alone, the
same on every computer, and needs no internet. **Changing that file changes
everybody's picture**; a test holds on to one drawing. Photos are kept in the
station database (`user_photos`) as 320-pixel WebP pictures without the camera's
details, such as where they were taken.

The browser makes pictures small before sending them (`frontend/src/lib/identity/`),
and says in plain words what is wrong with a file it can't use. iPhone photos in the
HEIC format open only where the browser can read them.

## Following the account

On an activated computer, the church's name, location and logo and the person's name
and photo follow their Lumen account (`backend/src/identity-sync.ts` and the
`lumen-identity` function). This computer's copy always comes first: everything shows
and can be changed without internet, and nothing waits for the account.

- A change is noted in `identity-sync.json` on disk before the save is confirmed, sent
  a moment later, and kept there until the account has it, also through a restart.
- For each detail the newest change wins. Changes carry their age instead of a time,
  because clocks of two computers differ. The account dates them by when they arrive,
  so one made while another is still on its way counts as made after that one arrived.
- What a computer already had before it first asked only fills gaps in the account,
  and only once it is activated: one that was put away long ago may still have an old
  name.
- Signing in waits at most 2.5 seconds for the account, so the church is there on the
  screens before activation. Releasing a computer sends what is still unsent first,
  for at most 4 seconds, and goes ahead whether or not that worked.
- Another account on the same computer starts afresh and is never offered what the
  one before had.
- Stations without a Lumen account keep to themselves.

The computer asks again when the internet comes back, after a problem at growing
intervals of up to an hour, and otherwise once an hour. If the function doesn't exist
yet, or gives an answer that makes no sense, the station goes on by itself.

## Verification

`backend/test/identity-stations.test.ts` starts two real stations on one account with
a pretend cloud: sign-in on the second one, a change without internet, a restart, and
moving Lumen to the other computer. `identity-sync.test.ts` covers the rules between
them, `cloud-identity-service.test.ts` and `cloud-functions.test.ts` the function,
`identity-policy.sql` the database, `people.test.ts` photos and logos on the station,
and `identity-pictures.test.ts` the drawing, cropping and file checks.

`backend/test/workspace-settings.test.ts` uses disposable station data to check
authentication and administrator permissions, a shared license across operators,
validation, revision conflicts, persistence after reopening, and preservation of
identity and production data when settings are corrupt or unsafe.

`backend/test/account-settings.test.ts` covers personal-account authority,
password verification and session revocation. `backend/test/settings-browser.mjs`
uses disposable stations for offline settings, account changes, draft guards,
select spacing, responsive layout and preservation of existing content, Notes
and Studio state. It also checks that removed team navigation does not initialize
cloud preparation and that legacy team links return to Settings.

`backend/test/platform-surface-browser.mjs` checks shared and custom menus,
confirmation focus, notification dismissal and placement, reduced motion and
touch targets on an isolated station. It verifies that these interactions do
not start capture, streaming or recording, or change production state. Pair it
with the dialog keyboard and overlay-stacking fixtures after shared UI changes;
use the broadcast rehearsal and packaged desktop smoke checks to assess output
continuity independently.

See [offline operation](OFFLINE.md) for feature availability and
[workspace isolation](TENANCY.md) for the existing immutable station namespace.
