# Lumen distribution and first-run setup

Builds from `shared/distribution.js` at or after 19 December 2026 use the
production project **Lumen App** (`fccuggjjzvcmnxjimnto`, Frankfurt), which
started empty; no LAB accounts were moved. Earlier installers (1.1.11 and
older) still use the test project LAB (`xfppsgiothkvhndmbixx`). Notes below that
name LAB describe that test history. See "Production project" below. One confirmed email
account owns one church workspace. Confirmed accounts receive an approved Free
workspace by default, with one active production installation. Pro is a manual
commercial upgrade. Helpers who open a remote link need no license or account.

## Operator flow

1. Lumen opens on **Sign in**. New users choose **Create account**, enter the
   eight-digit email confirmation code, then sign in.
2. Enter the church name and optional location to create a Free workspace.
3. Activate this computer, then choose **Open Studio**.
4. Subsequent startup checks renew a signed offline allowance for up to 30 days.
   Local sign-in and saved content work during that allowance without internet.
   Pro expiry falls back to Free and does not expire the core production license.

**Forgot password?** sends an eight-digit recovery code. Enter it in Lumen with
a new password, then sign in again. This requires internet. Codes and passwords
are not saved in the browser or station settings.

A new installation has one blank Main scene, no uploaded media, no songs and no
saved notes. The bundled local speech model remains an app dependency. Existing
installations are never cleared by the updater or the onboarding flow.

The cloud Auth password is used to create a salted local password hash. Neither
that password nor the Supabase access/refresh tokens is saved in activation.json.
Password changes on managed stations require internet and update the cloud
account and this computer. The installation secret is an OS-permission-protected
0600 file, not a hardware-backed credential. The private Ed25519 signing key stays
in Supabase Vault; only its public verifier ships in shared/distribution.js.

## Manage Free and Pro in Supabase

Use the [production Table Editor](https://supabase.com/dashboard/project/fccuggjjzvcmnxjimnto/editor)
to edit `public.lumen_workspaces`. Find the reviewed workspace by its ID from
**Settings → Account & billing**, or join its `owner_id` to `auth.users` in SQL.

- `plan`: `free` or `pro`. New workspaces and existing workspaces start on Free.
- `pro_expires_at`: optional Pro expiry, in UTC. Leave null for open-ended Pro.
  An expired Pro row behaves as Free even while its stored `plan` says `pro`.
- `license_status`: keep `approved` for active Free or Pro. `suspended` controls
  whole-account access; it is not how to downgrade Pro.
- `valid_until`: legacy whole-account expiry. Leave null for ordinary plans;
  use `pro_expires_at` for commercial expiry so Free production stays available.

Example after reviewing both workspace and owner:

```sql
select w.id, w.name, u.email, w.plan, w.pro_expires_at, w.license_status
from public.lumen_workspaces w join auth.users u on u.id = w.owner_id
order by w.created_at desc;

update public.lumen_workspaces w
set plan = 'pro', pro_expires_at = null
from auth.users u
where w.owner_id = u.id and w.id = '<reviewed-workspace-uuid>'
  and u.email = '<reviewed-account-email>'
returning w.id, w.name, w.plan, w.pro_expires_at;
```

Exactly one returned row confirms the change. To downgrade, set `plan = 'free'`.
Plan and expiry changes are recorded in `lumen_plan_events`. This is a restricted
administrative history; ordinary accounts cannot read or alter it. Client roles
cannot change plans, and neither service-role keys nor signing secrets ship in
Lumen. No payment collection or automatic billing is configured yet. The upgrade
button opens a confirmation and saves a concierge request; it does not collect payment or grant Pro.

### Pro time, the free budget and Pro fair use

Free workspaces get a one-time allowance of Pro time (24 hours by default). It
runs down only while Pro is working: Lumen Listen (Local or Cloud) and Remote
Control by the minute, counted by the app and sent with each licence renewal
(every 10 minutes and shortly after Pro use stops); AI jobs a fixed amount each,
charged by `lumen-authoring`. A job that fails gives its Pro time back; when
the provider had already run it, it stays in the budget and at most 10 a day are
given back. At zero, new Listen
sessions, phone control and AI lock. A session that was running when time ran
out may reconnect for the grace period (3 hours) and is never cut off by the app.

Two limits protect what free use can cost:

- **Free budget**: estimated Cloud listening and AI spend by all Free workspaces
  per calendar month (UTC). At the budget, new free Cloud listening and AI pause
  until the 1st; Local listening and Remote Control keep working and Pro time is
  untouched. Running sessions continue.
- **Pro fair use**: Cloud listening hours per Pro workspace per month. Over the
  limit, new Cloud sessions are refused; Local listening has no limit.

The app reports its own use, so the server checks it. Every Cloud listening token
is recorded in `lumen_listening_grants` when it is issued, and reported Cloud time
counts only as far as those tokens could have produced it. For Free churches:

- **One church's part** (`free_workspace_monthly_usd`, $12): the most one church
  can take from the Free budget in a month. Past it, only that church's new Cloud
  listening and AI pause, and you get an alert naming it.
- **Starts** (`free_daily_grant_hours`, 180, `free_total_grant_hours`, 360, and
  `free_monthly_grant_hours`, 120): a start allows up to 3 hours, so 60 starts a
  day and 120 in total, plus 40 more for every 30 days since the church joined.
- **Unreported use** (`free_grant_assumed_share`, 0.1): when a church reports
  less than a tenth of the time it was granted, the budget counts that tenth. It
  never uses up Pro time.

A session that was running when a limit was reached can reconnect for the grace
period, if that computer had a token in the last 3 hours. These limits bound the
estimate, not the provider's bill: one token can open several streams at the
provider. Only a spending limit on the provider account is strict (below).

Change the numbers in `public.lumen_pro_time_settings` (one row). Apps pick
them up within 10 minutes; no build is needed. If you change the allowance,
also change the "24 hours" wording on the website and in the terms.

```sql
update public.lumen_pro_time_settings
set free_allowance_minutes = 1440,    -- Pro time for each Free workspace
    free_monthly_budget_usd = 50,     -- monthly cap on free Cloud listening + AI
    pro_cloud_listen_hours = 40,      -- Pro fair use per workspace per month
    grace_minutes = 180, updated_at = now();

-- This month's usage and estimated cost, per workspace.
select * from public.lumen_usage_this_month order by estimated_usd desc;

-- Give a church more Pro time (or reset it).
-- See "One trial per mailbox and computer" below if that is not enough.
update public.lumen_pro_time set used_seconds = 0, exhausted_at = null
where workspace_id = '<reviewed-workspace-uuid>';
-- If it also used all its Cloud listening starts, clear the old ones.
delete from public.lumen_listening_grants
where workspace_id = '<reviewed-workspace-uuid>' and granted_at < now() - interval '1 day';
```

A full 24 hours of Cloud listening costs about $10.80, so a church given its time
back in the same month soon meets its $12 part. To help one church without raising
that limit for everyone, set its `plan = pro` with a `pro_expires_at` a few days away.

Pro's 40 hours rely on what the app reports. A modified app could report less, so
compare `cloud_hours_granted` with the reported hours in `lumen_usage_this_month` now
and then; the spending limit on the provider account is the strict cap.

`listen_usd_per_hour` (0.45, AssemblyAI) and `ai_usd_per_job` (0.01, a
conservative estimate) are only used for the budget; keep them in line with
provider prices. Counters hold numbers only, never audio or text. The rules are
tested by `backend/test/pro-time-policy.sql` on a throwaway local Postgres (see
`supabase/README.md`); never run it on a real project.

### Concierge upgrade queue

In the Table Editor, open `lumen_upgrade_requests` and filter `status = pending`.
Each row includes the workspace ID/name, verified account email, owner and
request date. The account owner must confirm **Upgrade to Pro** in Lumen before
an entry is saved. Status checks never submit requests; retries return the same
pending row, including after a lost response or app restart.

After arranging the upgrade manually, set that workspace's `plan = pro` and its
optional `pro_expires_at`. The pending request automatically becomes `fulfilled`
with a review date. To close a request without upgrading, set `status = declined`
and `reviewed_at` to the review time. Request status alone never grants features.

The queue is administrative: client roles have no direct table or RPC access.
The service verifies the installation proof and snapshots the owner's confirmed
email. It never trusts a client-supplied email, workspace ID or plan. Requests
from revoked or suspended stations are rejected. No email or payment link is
sent by this flow. Test it with `backend/test/concierge-upgrades-policy.sql`;
its synthetic rows are rolled back.

The operator chooses **Refresh license** in **Settings → Account & billing**
after a change. Online installations also check automatically every ten minutes.
Signed offline permission lasts up to 30 days; scheduled Pro expiry is enforced
locally, while an unscheduled downgrade reaches offline local tools on renewal.
Cloud AI checks the current database plan for every new request immediately.
A temporary cloud listening token or an already-running request can finish.

Free keeps Studio, manual Scripture, Lyrics, Notes, timers, projection, recording
and streaming. Pro enables Lumen Listen (local and cloud), Remote Control,
Create & Share generation and AI writing assistance. Saved creatives remain
viewable, editable and exportable after downgrade. New paid operations are gated
at both the UI and backend, including direct provider-key paths. Plan changes
never stop Program, recording or streaming. Development source stations have Pro
for development; installed distribution builds enforce signed workspace plans.

Run `npm run test:licensing` for signed claims, local API enforcement, remote
control and managed Free/Pro browser checks on disposable stations. After
migrations, run `backend/test/license-plans-policy.sql`,
`backend/test/cloud-listening-policy.sql` and `backend/test/cloud-authoring-policy.sql`
in the project's SQL editor; each rolls back its synthetic accounts and data.

### One trial per mailbox and computer

Free Pro time counts on three clocks: the workspace, the owner's mailbox and the
computer. A church has what is left on the fullest one, and an hour used counts
on all of them. So a second account on a computer goes on with that computer's
time, and an account that moves to a fresh computer keeps what it had left.
Signing up, the core of Lumen and Pro are never limited by this. The sign-up
screen says how much is left when it is less than the full allowance.

- `lumen_trial_clocks` keeps the mailbox and computer clocks under one-way
  hashes. They stay when an account is deleted.
- Gmail addresses are one mailbox whatever their dots; `+tags` are ignored
  everywhere.
- The app hashes the hardware ID (macOS: platform UUID; Windows: the board's
  UUID, or else MachineGuid). Without one, and with apps before this version,
  only the mailbox and workspace count. A modified app can lie about it; the
  monthly budget and the limits per church still hold.

A real church on a second-hand or shared computer can be given time:

```sql
select public.lumen_give_pro_time('<workspace-uuid>', 24);  -- at least 24 hours
```

Deploy `20261227150000_lumen_trial_clocks.sql` before `lumen-distribution`. It
works with or without `20261224210000_lumen_abuse_limits.sql`; if both are
pending, apply the limits first. The limits replace three functions that the
trial clocks change, so if they land second, only the workspace counts again.
Mend that by running the `do $$` block under "The checks read one line of
lumen_pro_time" in the trial clocks file once more. It refuses to run when
there is nothing to mend.

## Manual approvals and transfers

Legacy pending requests may still be approved by an administrator after review:

```sql
update public.lumen_workspaces
set license_status = 'approved', approved_at = now(), valid_until = null
where id = '<reviewed-workspace-uuid>' and license_status = 'pending';
```

New confirmed accounts no longer need this approval step. Existing suspension
and one-computer activation rules remain in place. Approval sends no email.

For a normal transfer, the operator opens **Settings → Account & billing →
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

A workspace can be activated on 10 new computers in 24 hours; activating the same
computer again does not count. To let a church continue sooner, remove its
released computers from the count:

```sql
update public.lumen_installations set created_at = created_at - interval '1 day'
where workspace_id = '<reviewed-workspace-uuid>' and revoked_at is not null;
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
  remembered for this window session; details remain in Settings → Account & billing. A new version or required-update escalation shows the banner again.
- A release whose `minimum_version` is above this app's version shows a required
  banner without a dismiss button. There is no automatic blocking modal.
- A session admitted before that requirement arrives retains permission to run
  projection, streaming and recording until Lumen closes. On the next startup,
  the workspace still opens with a valid lease, but production starts, publishing
  commands and control from phones are blocked. Notes, media and export stay available.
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

- Lumen 1.1.4 confirms signup and recovers passwords inside the app using email
  codes, so these flows do not depend on a hosted callback or the project Site URL.
  On 5 December 2026, LAB's **Confirm sign up** and **Reset password** templates
  were updated from `supabase/templates/confirmation.html` and `recovery.html`;
  subjects are **Confirm your Lumen email** and **Reset your Lumen password**.
  The existing Resend SMTP configuration is retained, with sender name **Lumen**.
  Email confirmation remains required; the app matches the project's existing
  eight-digit OTP setting (one-hour expiry). Keep these settings aligned when
  provisioning another project. No service-role key is needed in the app.
  The confirmation email retains a legacy link for older clients; its redirect
  still needs a hosted destination before public release (Site URL remains
  `http://localhost:3000`). The product owner confirmed real inbox password
  recovery on 5 December 2026; a fresh signup delivery walkthrough remains.
  Recovery validates the code and owner server-side before changing the password,
  updates the local offline password, revokes local sessions, and requires a fresh
  sign-in. A rejected password (including one matching the old password) keeps
  a verified recovery authorization for up to ten minutes in backend memory,
  bound to an HttpOnly, SameSite=Strict cookie. The cloud token never reaches the
  UI or disk. Corrections reuse that authorization instead of consuming the
  single-use email code again. Resending, cancelling, signing in, success,
  expiry or closing the app clears it. It never changes station ownership,
  notes, media or licenses.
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

Packaged smoke checks require two approved diagnostic accounts with no active
installations. Grant temporary Pro access when checking paid features. Provide an owner-only temporary JSON file containing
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
`windows-hardware-test.mjs`, and the smoke script/support modules in `checks/`,
including `inspectable-app.mjs` (the check copies the installed app, about 2 GB,
to the temporary folder and removes the copy when it ends).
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

## Production project

Set up on 19 December 2026 in **Lumen App** (`fccuggjjzvcmnxjimnto`):

- Migrations `20261020133159` and `20261201164036` to `20261205174715` were
  applied. The LAB-only team rehearsal migrations `20261020133013` and
  `20261020133523` were **recorded as applied without running** (`supabase
  migration repair --status applied`). Production has no team tables,
  invitation RPCs, team Realtime policies or `powersync` publication. Those RPCs
  would let any confirmed account store about 2.5 GB of drafts, and the
  shipped app never calls them. Do not run those files on production; a
  future team launch needs its own reviewed migration.
- All three functions are deployed from the repository root with `--use-api`.
  `verify_jwt=false` comes from `supabase/config.toml`.
- Vault has a new `lumen_license_ed25519_v1`. Its public key is in
  `shared/distribution.js`; LAB leases and release documents do not verify
  against it. `lumen_listening_api_key_v1` and `lumen_authoring_api_key_v1`
  must be added by the credential owner in the SQL Editor.
- The four `backend/test/*-policy.sql` checks pass on production and roll back.
  Never run `supabase/tests/team-schema-*.sql` on a real project.
- Do not run `supabase config push`: `config.toml` has no `[auth]` section and
  would replace the dashboard Auth settings with CLI defaults.
- Auth emails: paste `supabase/templates/confirmation.html` into **Confirm sign up**
  (subject **Confirm your Lumen email**) and `recovery.html` into **Reset password**
  (subject **Reset your Lumen password**). Both show only the eight-digit
  `{{ .Token }}`; production has no legacy link clients. Their logo and banner load
  from `https://lumenlive.app/images/email/`, so deploy the website first. The copy
  says codes expire in one hour: keep the OTP expiry at 3600 seconds or edit both.
  Send from a Resend-verified `lumenlive.app` address with sender name **Lumen**.
- Public pages: `https://lumenlive.app/privacy` and `/terms`, generated from
  `downloads-site/content/pages/` (operator: Xybron Labs). No support address is
  published yet: set `supportEmail` in `downloads-site/content/releases.json` once a
  monitored mailbox exists, which restores the site's Support link, help answer and
  the policies' contact sections. The policies need a contact before wide sharing.
- Functions log only a step name, error type, provider HTTP status or database
  error code, never request bodies, secrets or provider output.

### Applying the abuse limits (24 December 2026)

`20261224210000_lumen_abuse_limits.sql` and the changed `lumen-listening`,
`lumen-authoring` and `lumen-distribution` functions work in either order, and
installed apps from 1.1.14 need no update. Preferred order:

1. Outside service hours, look for churches already past the new $12 part:
   `select workspace, estimated_usd from public.lumen_usage_this_month where usage_plan = 'free' order by 2 desc;`
   Real ones need a higher `free_workspace_monthly_usd` right after step 2, or
   they pause until next month.
2. Apply the migration. It keeps running services going: tokens issued in the
   last day are carried over. `supabase db push` asks for `--include-all`,
   because the later one for remote links is already applied. Look at
   `--dry-run` first: only this one may be listed.
3. Deploy the three functions from the repository root with `--use-api`.
   `lumen-alerts` has not changed.
4. In AssemblyAI, create a separate project and key for Free with a hard
   spending limit and a low concurrency limit, then add it in the SQL Editor:
   `select vault.create_secret('<key>', 'lumen_listening_free_api_key_v1');`
   Free uses it from the next start; without it Free shares the Pro key. This is
   the only strict cap on what Free listening can cost.

To undo step 4, delete that secret. To loosen a limit, raise its number in
`lumen_pro_time_settings`; it applies at once.

### Adding remote links

[Remote links](REMOTE-LINKS.md) need four things online before any church gets an
app that offers them. Installed apps don't notice any of it. Never near a service,
and in this order:

1. The migration `20261224220000_lumen_remote_links.sql`. It needs nothing from the
   abuse limits above.
2. The function, from the repository root: `supabase functions deploy lumen-remote
   --project-ref <ref> --use-api`. Then open `/functions/v1/lumen-remote/key` once:
   it makes the key pair for passes and shows the public half.
3. The relay at `remote.lumenlive.app`, with that public half in `PASS_KEYS`:
   [its README](../remote-relay/README.md#put-it-online) has the steps, the account
   it belongs to and what to set in the dashboard.
4. The privacy page. It is published with the website, and has to say what the relay
   and the codes do before churches use them. Set its date to that day.
5. The app.

Live since 25 December 2026: 1 to 3, with TURN for pictures away from the building.
The first computer to use it is the owner's own Mac. Before any other church gets an
app with remote links: the privacy page, an alert on how much TURN is used, and the
Workers Paid plan. The [relay's README](../remote-relay/README.md#costs) says why.

Codes by email are off until the owner turns them on: see
[the function's setup](../supabase/README.md#remote-links). Until then, people on a
chosen list are let in at the computer.

### Adding logos, names and photos

[Following the account](WORKSPACE-SETTINGS.md#following-the-account) needs two things
online. Until then the app works as before, keeps everything on the computer, and
sends it once they are there. Installed apps don't notice any of it. In this order:

1. The privacy page, published with the website. It has to say that logos, display
   names and photos are kept before the first one is. Set its date to that day.
2. The migration `20261226190000_lumen_identity.sql`, alone: a plain `supabase db push`
   would also list the abuse limits. Use a scratch folder without that file, as for
   remote links. It needs nothing from them, only adds tables and functions of its own,
   and can be applied twice. Afterwards ask once in the SQL editor, which writes
   nothing: `select public.lumen_identity_sync(gen_random_uuid(), repeat('a', 64), null,
   '{}');` must answer with status 403. The rules themselves are tested beforehand on a
   throwaway Postgres (`backend/test/identity-policy.sql`), never on the real project.
3. The function, from the repository root: `supabase functions deploy lumen-identity
   --project-ref <ref> --use-api`. A made-up computer must be answered with 403.
4. The app, 1.1.26 or later.

Live since 26 December 2026: 1 to 3. The first computer to use it is the owner's own
Mac, which sent its logo, name and place by itself. The
[phone page](../remote-relay/README.md#put-it-online) that shows the logo is live since
the same evening.

One church's logo and one photo take at most 600 KB of the database, usually far less.
To pause it without a deploy, set `enabled` to false in `lumen_identity_settings`:
computers keep their own copy, go on, and catch up later. A logo is deleted with its
workspace, a name and photo with their account.

## GitHub deployment secrets

A repository-level secret can be read by any workflow on any pushed branch, so
the checks inside `delivery.yml` do not protect it. As the repository owner:

1. In **Settings → Environments**, create `staging` (deployment branch
   `cloud-staging` only) and `production` (branch `prod` only, with yourself as
   required reviewer if the plan offers it).
2. Create a Cloudflare token limited to editing the one Worker, and save it as
   `CLOUDFLARE_API_TOKEN` in each environment.
3. Add `environment: staging` and `environment: production` to the two deploy
   jobs in `delivery.yml`, and run a staging deployment.
4. Delete the repository-level `CLOUDFLARE_API_TOKEN` and revoke the old token.
5. Do the same for `LUMEN_SMOKE_ACCOUNTS_JSON` with a `windows-build` environment
   (branch `prod` only) and the job in `windows-installer.yml`. Until then, keep
   only short-lived diagnostic accounts in it.

Add the `environment:` lines only after steps 1 and 2: GitHub creates a missing
environment by itself, without any protection.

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
non-revoked installation, approved workspace, active Pro plan and expiry against
the server. Direct-provider-key paths also enforce the local signed Pro plan.
Status checks do not mint tokens. Free and Pro can use different provider keys
(see "Applying the abuse limits"). Only the authenticated backend WebSocket
bridge obtains a credential on Start. Audio goes directly from the station
backend to the speech provider, not through Supabase.

The token disables all non-streaming products, has a 15-second redemption window
and caps a streaming session at three hours. It remains in backend memory and
is never returned to the interface. Provider tokens are **not single-use**:
a token copied during that short window can open concurrent sessions. Server
counters limit issuance attempts to one per five seconds, 30 per hour and 120
per day per workspace; they are not a strict cap on paid audio minutes. Maintain
provider account usage/billing limits and monitoring. These counters contain no
audio, transcripts or credential values. Approval and plan changes block new starts;
already-issued tokens and active streams are not remotely revoked by this flow.

Fresh-install acceptance: activate a disposable station without any provider
environment variables or `.env` files, check Cloud readiness, then transcribe a
synthetic audio clip from both Scripture and Notes. Confirm that the installer,
station export, frontend responses and saved activation contain no provider key
or temporary token. Test offline and expired/revoked activation rejection too.
This cloud service setup must accompany deployment to a different project.

### Live Mac acceptance check

Run the installed application with a newly created disposable profile and an
approved Pro diagnostic workspace that has no active installation:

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

`lumen-authoring/generate` accepts only `notes-cleanup`, `lyrics-cleanup`,
`recap` and `shorts` (the clip editor's **Find moments**). The local backend supplies the activated installation ID and proof;
the renderer never receives that proof or the provider credential. The Edge
Function validates the current installation, workspace approval, active Pro plan
and expiry on every request, then reserves usage before contacting the provider.

The existing owner-approved OpenAI credential is encrypted in LAB Vault as
`lumen_authoring_api_key_v1`; only the service-role-only `lumen_authoring_key()`
function can retrieve it. No credential is bundled, logged, returned to the
app, or saved in station exports. Requests use `gpt-4.1-mini` with `store:false`.
The service does not persist transcripts or responses. The provider's own data
handling still applies; `store:false` is not a zero-retention guarantee.

`shared/authoring-cloud.js` defines the fixed prompts, model and request budgets
for the four operations. The service does not accept custom endpoints, models,
system prompts or arbitrary chat messages. Notes/lyrics are limited to 20,000
characters and recaps to 160,000. Shorts receive numbered transcript sentences
(at most 6,000 sentences and 200,000 characters) and return structured clip
suggestions. Provider responses are bounded to 1 MB.
Lyrics output contains section indexes; the station validates them and uses the
original lines, preserving distinct verses and removing exact repetitions.

The private `lumen_authoring_limits` table stores counters only. A cleanup costs
one unit, a recap or shorts request eight; the current limits are 60 units/hour and 240/day per
workspace. Consecutive actions are allowed; failed provider attempts count.
These bounds complement provider account budgets; they do not constitute a
precise monetary cap. A social set costs four units and one minute of Pro time. Anonymous and authenticated client roles have no access
to counters, authorization RPCs or the Vault reader. RLS with no client policy
is intentional for these server-only tables.

Deploy the migration and function together, including the shared request module.
A function deployed before `shorts` existed answers **Find moments** with HTTP 400
("Choose valid notes, lyrics or a transcript to prepare."), and the station
falls back to its offline keyword suggestions. Redeploy it from the repository
root with `supabase functions deploy lumen-authoring --project-ref <LAB ref>`.
`verify_jwt=false` is intentional: activation proof authentication is performed
inside the function, as with managed listening. Release or revocation prevents
new authoring requests, while existing local authoring and saved exports work.
Run `backend/test/cloud-authoring-policy.sql` against LAB to test permissions,
approval, expiry, revocation and quotas; its fixtures roll back.
