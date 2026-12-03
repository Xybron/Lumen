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
- Provision the hosted listening credential described below before distributing
  the managed-listening build. No permanent provider key belongs in an installer.
- Obtain production signing/notarization and code-signing certificates before a
  broad release. Manual installation does not replace OS trust requirements.
- Document privacy, support and commercial terms before taking payments.

## Verification

Cloud listening checks: `cloud-listening-service.test.ts` covers token scope,
readiness without token issuance, rejected activations and safe provider errors.
`distribution-access.test.ts` also checks fresh activation without a station
`.env`, offline cloud refusal, revocation and credentials staying out of saved
activation data. `cloud-listening-policy.sql` checks the deployed database policy
with fixtures that roll back. `listening-availability-browser.mjs` verifies the
Notes, Scripture and Lyrics controls and retry behaviour with synthetic audio.
`cloud-listening-install.mjs` runs the exact packaged backend with a disposable
empty station and a signed activation-service fixture. It verifies Notes and
Scripture start preflight without provider configuration, offline/revoked access
and recovery, and confirms that readiness/preflight never mint a token. It does
not replace the real hosted transcription acceptance check below.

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

## Managed cloud listening

Deploy `supabase/functions/lumen-listening` after applying the cloud-listening
migration. With the credential owner's authorization, store the provider API key
in encrypted Vault as `lumen_listening_api_key_v1`. Provision it separately from
migrations and application builds; never commit its value. The service-only
`lumen_listening_key()` function reads that one named secret. Client roles cannot
execute either listening function or read the counters. Missing server setup
fails closed with a retryable message; it never requests a key from operators.

Fresh managed desktop apps use their existing installation proof. Stations with
an explicitly configured provider key retain the previous direct connection;
those credentials are never copied to a fresh installation. Every managed
status and token request validates the proof,
non-revoked installation, approved workspace and expiry against the server.
Status checks do not mint tokens. Only the authenticated backend WebSocket
bridge obtains a credential on Start. Audio goes directly from the station
backend to the speech provider, not through Supabase.

The token disables all non-streaming products, has a 15-second redemption window
and caps a streaming session at three hours. It remains in backend memory and
is never returned to the interface. Provider tokens are **not single-use**:
a token copied during that short window can open concurrent sessions. Server
counters limit issuance attempts to one per five seconds, 30 per hour and 120
per day per workspace; they are not a strict cap on paid audio minutes. Maintain
provider account usage/billing limits and monitoring. These counters contain no
audio, transcripts or credential values. Approval changes block new starts;
already-issued tokens and active streams are not remotely revoked by this flow.

Fresh-install acceptance: activate a disposable station without any provider
environment variables or `.env` files, check Cloud readiness, then transcribe a
synthetic audio clip from both Scripture and Notes. Confirm that the installer,
station export, frontend responses and saved activation contain no provider key
or temporary token. Test offline and expired/revoked activation rejection too.
This cloud service setup must accompany deployment to a different project.

### Live Mac acceptance check

Run the installed application with a newly created disposable profile and an
approved diagnostic workspace that has no active installation:

```sh
LUMEN_SMOKE_ACCOUNTS_FILE=/private/path/diagnostic-accounts.json \
LUMEN_SYNTHETIC_SPEECH=/private/path/synthetic-speech.wav \
node desktop/scripts/test-cloud-listening.mjs
```

The account file must be owner-only and contain email/password objects. The
script uses the first account unless `LUMEN_CLOUD_TEST_ACCOUNT` selects another
index. It refuses to activate a workspace whose name does not identify it as a
diagnostic workspace. `LUMEN_CLOUD_TEST_APP` can select a different native Mac
package; the default is `/Applications/Lumen.app`.

This check uses real activation, hosted token issuance and cloud transcription
from both Scripture and Notes. It strips provider environment variables, checks
that the app and station contain no `.env`, supplies synthetic audio instead of
a physical microphone, verifies final transcripts and clean stopping, then
restarts to verify cloud readiness. It releases its diagnostic activation and
removes its temporary station afterward. Screenshots and a result report remain
in the reported temporary artifact directory; never commit diagnostic credentials
or runtime station data. A failed release preserves the diagnostic station for
recovery rather than losing its activation proof.

Verified on 2 December 2026 with the installed arm64 Mac application: both live
transcription flows and restart passed without local provider configuration.
The approved speech-service credential is provisioned in LAB Vault. Anonymous
and authenticated client roles cannot execute the key-reading function.


### Managed authoring service

`lumen-authoring/generate` accepts only `notes-cleanup`, `lyrics-cleanup` and
`recap`. The local backend supplies the activated installation ID and proof;
the renderer never receives that proof or the provider credential. The Edge
Function validates the current installation, workspace approval and expiry on
every request, then reserves usage before contacting the provider.

The existing owner-approved OpenAI credential is encrypted in LAB Vault as
`lumen_authoring_api_key_v1`; only the service-role-only `lumen_authoring_key()`
function can retrieve it. No credential is bundled, logged, returned to the
app, or saved in station exports. Requests use `gpt-4.1-mini` with `store:false`.
The service does not persist transcripts or responses. The provider's own data
handling still applies; `store:false` is not a zero-retention guarantee.

`shared/authoring-cloud.js` defines the fixed prompts, model and request budgets
for the three operations. The service does not accept custom endpoints, models,
system prompts or arbitrary chat messages. Notes/lyrics are limited to 20,000
characters and recaps to 160,000. Provider responses are bounded to 1 MB.
Lyrics output contains section indexes; the station validates them and uses the
original lines, preserving distinct verses and removing exact repetitions.

The private `lumen_authoring_limits` table stores counters only. A cleanup costs
one unit, a recap eight; the current limits are 60 units/hour and 240/day per
workspace. Consecutive actions are allowed; failed provider attempts count.
These bounds complement provider account budgets; they do not constitute a
precise monetary cap. Anonymous and authenticated client roles have no access
to counters, authorization RPCs or the Vault reader. RLS with no client policy
is intentional for these server-only tables.

Deploy the migration and function together, including the shared request module.
`verify_jwt=false` is intentional: activation proof authentication is performed
inside the function, as with managed listening. Release or revocation prevents
new authoring requests, while existing local authoring and saved exports work.
Run `backend/test/cloud-authoring-policy.sql` against LAB to test permissions,
approval, expiry, revocation and quotas; its fixtures roll back.
