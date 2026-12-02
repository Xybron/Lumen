# LAB distribution and first-run setup

The desktop release uses LAB (`xfppsgiothkvhndmbixx`). One confirmed email
account owns one church workspace; a manually approved workspace activates one
production installation. Pairing a remote helper does not create another account
or consume another license. There is no automatic trial.

## Operator flow

1. Create an account, confirm the email, then sign in to Lumen.
2. Enter the church name and optional location; this creates a pending request.
3. Lumen approves the request manually. The operator chooses **Check approval &
   activate**, then **Open Studio**.
4. Subsequent startup checks renew a signed offline allowance for up to 30 days.
   A shorter license end date limits that allowance. Local sign-in and saved
   content work during the allowance without internet.

A new installation has one blank Main scene, no uploaded media, no songs and no
saved notes. The bundled local speech model remains an app dependency. Existing
installations are never cleared by the updater or the onboarding flow.

The cloud Auth password is used to create a salted local password hash. Neither
that password nor the Supabase access/refresh tokens is saved in activation.json.
Password changes on managed stations require internet and update the cloud
account and this computer. The installation secret is an OS-permission-protected
0600 file, not a hardware-backed credential. The private Ed25519 signing key stays
in Supabase Vault; only its public verifier ships in shared/distribution.js.

## Manual approvals and transfers

Use the LAB dashboard SQL editor or its authenticated administration connection.
Review the request before approving. Do not grant service-role access to the app.

The saved [Lumen · License approvals notebook](https://supabase.com/dashboard/project/xfppsgiothkvhndmbixx/explorer/notebook/46dd88c4-a330-49dd-b039-a076ecf69bd4)
provides **Waiting for approval** and **Licenses and computers** queries. Both
query cells are read-only. The approval recipe is documentation: copy it into
SQL Editor, replace both the reviewed workspace ID and account email, then run
it. Exactly one returned row confirms approval. A zero-row result changes
nothing and should be investigated without broadening the update.

Approval does not send an automatic email. The operator returns to Lumen and
chooses **Check approval & activate**, then **Open Studio**. Run **Licenses and
computers** afterward to verify the station binding. This is a Supabase owner
workflow; a separate Lumen administration app has not been built.

```sql
select w.id, w.name, w.location, u.email, w.license_status, w.created_at
from public.lumen_workspaces w
join auth.users u on u.id = w.owner_id
where w.license_status = 'pending'
order by w.created_at;

-- Replace the UUID with the reviewed workspace ID.
update public.lumen_workspaces
set license_status = 'approved', approved_at = now(), valid_until = null
where id = '<reviewed-workspace-uuid>' and license_status = 'pending';
```

Set `valid_until` for a time-limited entitlement. `null` means approval remains
valid until suspended; each offline lease still expires within 30 days.

For a normal transfer, the operator opens **Settings → Workspace license →
Sign out & release this computer**. Stop streaming, recording, listening and the
Studio engine, and close projection windows first. A confirmation explains that
content stays on the station; exporting a `.lumen` backup is a separate action.
The server confirms the release before local sessions are signed out. The next
computer can then activate with the same account. Ordinary **Sign out** keeps
this computer activated.

Release requires internet. A durable pending marker prevents production from
restarting after an ambiguous timeout or crash; **Finish release** safely retries
the same installation proof. Confirmation removes the local lease, rotates the
installation identity and revokes local sessions without deleting content.
The server locks the workspace for both activate and release; retrying an old
release cannot revoke the new computer. A new sign-in reports the active
computer when another installation holds the license.

If the previous computer is lost or broken, an administrator can revoke its
installation manually below. For suspension, set the workspace status to
`suspended`.

```sql
update public.lumen_installations set revoked_at = now()
where workspace_id = '<reviewed-workspace-uuid>' and revoked_at is null;
```

A revoked computer already offline retains its last signed permission until
expiry. Revocation or update checks never stop an admitted production session;
they gate production in the next app session. A process left open indefinitely, a patched old
binary, copied installation files or a tampered local clock cannot be reliably
controlled by client-only code. Metered cloud services need server authorization.
Rotating provider keys does not revoke offline production capabilities.

## Manual updates

At startup the backend fetches an Ed25519-signed, platform/architecture-specific
release document with a six-second network timeout, then rechecks every ten
minutes while Lumen is open. It retains the last verified
release when offline. The network checks are outside the rendering/audio loops.

- A newer compatible release shows a dismissible branded banner. Its version is
  remembered for this window session; details remain in Settings → Workspace
  license. A new version or required-update escalation shows the banner again.
- A release whose `minimum_version` is above this app's version shows a required
  banner without a dismiss button. There is no automatic blocking modal.
- A session admitted before that requirement arrives retains permission to run
  projection, streaming and recording until Lumen closes. On the next startup,
  the workspace still opens with a valid lease, but production starts, publishing
  commands and remote controls are blocked. Notes, media and export stay available.
- The details dialog opens only on request and is closable. Download uses the
  signed HTTPS URL; the operator finishes the service, quits and installs.
- Artwork is a static 14 KB WebP, loaded only on operator surfaces. Output and
  renderer pages do not render the banner. No frame loop polls licensing.
- An unavailable update service preserves a still-valid offline allowance.
- The licensing service also refuses new activation or renewal from a version below the published minimum.
- No installer is executed automatically. Production signing/notarization remains
  a separate release requirement.

No release is published in LAB until an actual downloadable installer exists.
For each OS/architecture, verify its package, publish it over HTTPS, calculate
its SHA-256, and review the following row. Never use a placeholder URL. A minimum
version must not be above the downloadable version.

```sql
insert into public.lumen_releases
(platform, arch, channel, version, minimum_version, download_url, sha256, notes)
values ('darwin', 'arm64', 'stable', '<version>', '<minimum-version>',
        '<verified-https-installer-url>', '<64-character-sha256>', '<release-notes>')
on conflict (platform, arch, channel) do update set
  version = excluded.version, minimum_version = excluded.minimum_version,
  download_url = excluded.download_url, sha256 = excluded.sha256,
  notes = excluded.notes, published_at = now();
```

The SHA-256 is signed as part of the manifest for operator verification and future
installer verification; the manual browser download is not verified by Lumen.

## Before inviting customers

- Configure and test Supabase Auth custom SMTP and the confirmation/reset redirect
  pages. LAB currently has email confirmation enabled. Authentication tests with
  confirmed diagnostic users do not establish delivery to customer inboxes.
  Dashboard inspection on 1 December 2026 found custom SMTP enabled through
  Resend, sender name **Sanflavva**, Site URL `http://localhost:3000`, and no
  allowlisted redirect URLs. Confirm the intended sender/domain and a hosted
  Lumen confirmation destination before treating signup as customer-ready.
  These project-wide settings were inspected, not changed, during the new-user
  walkthrough. A real inbox signup/confirmation test is still outstanding.
- Enable leaked-password protection where available; LAB currently reports it
  disabled. Provide a support process for password recovery and machine transfer.
- Host and publish real installers for each supported OS/architecture. Test Windows
  on Windows; a Mac check does not qualify the Windows package.
- Replace embedded paid-provider keys with a server proxy that checks the active
  workspace entitlement and applies usage limits. Rotate the old keys afterward.
- Obtain production signing/notarization and code-signing certificates before a
  broad release. Manual installation does not replace OS trust requirements.
- Document privacy, support and commercial terms before taking payments.

## Verification

`backend/test/distribution-policy.test.ts` covers signatures, binding, expiry,
clock rollback and version comparisons. `distribution-access.test.ts` covers
pending approval, offline restart, next-session gates and session continuity with
an isolated mocked cloud service. `distribution-browser.mjs` runs an isolated signed-cloud fixture to exercise
optional/required banners, four viewport sizes, startup gating, running-engine
release refusal and offline-release retry through the real UI.
`distribution-transfer.mjs` uses the third account in the diagnostic credential
file below to verify a real LAB transfer between two disposable stations.
`LUMEN_TEST_UPDATE_BANNER=1 node backend/test/broadcast-browser.mjs` shows the
banner during measured projection, recording and loopback RTMPS/HLS streaming;
no external destination is published to. The browser fixture uses a synthetic
release and never inserts test releases into LAB.

Packaged smoke checks now require two manually approved diagnostic accounts with
no active installations. Provide an owner-only temporary JSON file containing
`[{"email":"...","password":"..."},{"email":"...","password":"..."}]` through
`LUMEN_SMOKE_ACCOUNTS_FILE`. Set their license end dates to a short test window.
The packaged binary always enforces activation, including smoke mode. Delete the
diagnostic workspaces and Auth users, temporary credentials and station folders
after the check. Source-only smoke runs retain the isolated development login.

## Private Windows hardware validation

A `HARDWARE-TEST` installer from the private repository is for verification on an
available Windows PC. It is not a public release. Its `windows-candidate.json`
retains the CI measurements and explicitly denies public distribution.

The portable test kit contains `Start-Lumen-Test.cmd`,
`windows-hardware-test.mjs`, and the smoke script/support modules in `checks/`.
Place these beside the exact installer, `windows-candidate.json`, the kit's
`windows-installed-checksums.json` and the supplied
temporary `windows-test-accounts.json`. Credentials remain a separate private
file and are never included in Git or GitHub artifacts.

1. Install that exact EXE on Windows 10 or 11, then close Lumen.
2. Double-click `Start-Lumen-Test.cmd`. For a custom installation, drag the
   installed `Lumen.exe` onto the command file instead.
3. Let the automated windows finish. The kit uses Lumen's bundled Node and
   Playwright, so development tools are not needed. It verifies the installer
   checksum and the installed app against the archive extracted from that EXE,
   then checks fresh activation, native runtimes, camera setup,
   export/import, Program, recording, Notes and shutdown. Each output phase is
   sampled for 30 seconds with the unchanged continuity thresholds.
4. Review `results/<run>/hardware-result.json`. This contains the installer hash,
   source revision, measured frame delivery and basic hardware specifications.
   `local-test.log` remains private because it can contain local paths.

Use two approved temporary accounts with no active installations, never the
operator's live account. Remove their licenses and credentials after validation.
The generated test does not open physical camera/microphone inputs or broadcast
to an external service. Follow it with a supervised check of the actual display,
audio/camera devices and intended test stream before a broad release.

## Moving to a dedicated Supabase project

Apply the committed migrations and deploy `supabase/functions/lumen-distribution`.
Provision a new Ed25519 private JWK in Vault named `lumen_license_ed25519_v1` and
put the corresponding public SPKI PEM, project URL and publishable key in
`shared/distribution.js`. Never commit the private JWK or a service-role key.
The function's JWT gateway check is disabled intentionally: account routes verify
Auth tokens themselves; renewal and computer release verify a hashed installation secret; release-manifest
reads are public and return signed documents. Database grants deny client writes
and deny all client access to installation secrets and signing keys.

Plan account/workspace migration before changing an existing customer build's
project. A new Auth project has different user IDs unless they are migrated;
changing projects is not equivalent to changing only a URL. Preserve or rotate
signing keys deliberately and reissue activations as necessary. Set up SMTP and
real installer hosting in the destination project before distributing that build.
