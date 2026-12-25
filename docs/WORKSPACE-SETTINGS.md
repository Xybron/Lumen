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

**Profile & security** updates the station account's display name and password.
Password changes require the current password and revoke other local sessions,
including their ability to publish over an already-open connection.
Unsaved account and church-profile edits are protected when leaving Settings.

**Offline readiness** reports actual connection and installed-resource status.
**Data & defaults** holds import/export, Presentation defaults, and capture
agents. Presentation defaults keep a local draft, report changes made elsewhere,
and stay open if saving fails. Native selects use the same spacing and chevron
treatment as the rest of the platform.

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
Church name and location are shared with people using this station; they are not
automatically synchronized to other stations or the optional cloud Team library.

- `GET /api/settings/workspace` requires a local authenticated session.
- `PATCH /api/settings/workspace` requires a local administrator and an exact
  current revision. It accepts only `revision`, `name`, and `location`.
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

## Verification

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
