# LAB team collaboration schema

The migration adds a separate, opt-in editing workspace. It does **not** import
station files, local identities, stream keys, device bindings, Main audio, live
channel state or Studio Program/Preview selections.

## Tables and authorization

- `lumen_teams`: team names and their creating account.
- `lumen_memberships`: current owner/editor/viewer membership.
- `lumen_profiles`: display names, visible only to the account and team peers.
- `lumen_resources`: revisioned scene, presentation, Scripture and Lyrics drafts.

All four public tables have RLS and authenticated SELECT-only grants. Writes go
through six public **security-invoker** RPC wrappers. Their private implementations
require an unexpired, nonanonymous, confirmed Supabase Auth account with a current
`auth.sessions` row and check live team membership. Roles are database records,
never user-editable JWT metadata. Viewer accounts cannot save drafts; no team role
grants local production control.

Private tables contain SHA-256 invitation hashes and small idempotency receipts.
Invitation tokens are shown once, expire after 24 hours and can be redeemed once.
Owners can change roles or remove a member; the last owner cannot be removed.

## RPC contract

| RPC | Arguments | Result |
| --- | --- | --- |
| `lumen_set_profile` | `p_display_name` | Profile row |
| `lumen_create_team` | `p_name` | Team row |
| `lumen_create_invite` | `p_team_id`, `p_role` (`editor` or `viewer`) | `{token, expires_at, role}` |
| `lumen_join_team` | `p_token` | Team row |
| `lumen_set_member_role` | `p_team_id`, `p_user_id`, `p_role` (`null` removes) | `{user_id, role}` |
| `lumen_save_resource` | `p_id`, `p_team_id`, `p_kind`, `p_name`, `p_document`, `p_base_revision`, `p_operation_id` | `{status, resource, replayed}` |

Draft IDs and operation IDs are client-generated UUIDs. Base revision `0` creates
a draft. A save with the current revision increments it; an outdated revision
returns `status: "conflict"` and the latest remote draft without overwriting it.
Keep the local draft for review. A repeated operation ID is idempotent; reusing it
for different input is rejected. Resolving a conflict requires a new operation ID.

Documents must be objects with numeric `schemaVersion: 1`, at most 512 KiB and at
most 32 nested levels. Operational and credential keys, URLs, media sources and
audio/device settings are rejected recursively. This is a second boundary, not a
replacement for the UI's explicit safe-draft conversion: arbitrary text can still
contain anything a user types, so never paste credentials into shared content.

## Realtime and PowerSync

The migration adds only these four tables to `supabase_realtime` and creates a
`powersync` publication containing exactly those tables. It creates no replication
role, source slot, paid database option or cloud deployment. All four tables use
`REPLICA IDENTITY FULL` for membership/change filtering.

Private Realtime room topics are `lumen-team:<team UUID>`; SELECT/INSERT policies
check current membership and current Auth session. Cursor payloads are advisory
user-generated activity, never authorization or production commands. A UI must
expire stale cursors and clean up subscriptions. Membership changes are still
checked by the database for every save even while a room connection is open.

PowerSync stream rules must independently enforce membership: the replication
reader bypasses RLS by design. Never use a catch-all sync stream or publish Auth,
private invitations, operation receipts, station credentials or audio settings.

## Applying and verifying

The migration filename was generated with `supabase migration new` (CLI 2.90.0).
Apply the migration to **LAB only**. The production project records it as applied
without running it; see "Production project" in `docs/DISTRIBUTION.md`. Review advisors, and verify table grants, RLS,
RPC rejection for anonymous requests and actual account login. Do not reset LAB or
change Auth email-confirmation settings as part of this migration.

Default Supabase email delivery has restrictions. A user must confirm their email
before these RPCs can run. Configure an appropriate email sender later if needed;
the implementation does not bypass confirmation or fabricate production accounts.

Run static checks with the normal backend test suite. To additionally execute the
SQL assertions against a disposable PostgreSQL 17.11 container:

```sh
LUMEN_TEST_SCHEMA_DOCKER=1 node --import ./backend/node_modules/tsx/dist/loader.mjs --test backend/test/team-schema.test.ts
```

Docker tests use a fresh, unpublished, network-isolated tmpfs container and remove
only that owned test container. The files in `supabase/tests/` contain tiny fake
Auth/Realtime schemas solely for exercising SQL privileges, tenant isolation,
roles, invitation redemption, compare-and-swap, idempotency and revocation.
**Never run these fixture or assertion files on LAB or any real Supabase project.**

## Pro time rules on a local Postgres

`backend/test/pro-time-policy.sql` checks the Pro time meter, the free budget,
Pro fair use and AI refunds. It changes shared settings and monthly totals, so
run it only on a throwaway local database (it rolls back). With Homebrew
Postgres: create an empty database, add the `anon`, `authenticated` and
`service_role` roles and minimal `auth.users` (`id`, `email`,
`email_confirmed_at`) and `vault.decrypted_secrets` (`name`,
`decrypted_secret`) tables, apply `20261020133159_*` and every `202612*`
migration in order, then run `psql -v ON_ERROR_STOP=1 -f
backend/test/pro-time-policy.sql`. Every check prints `ok`.

To run this and every other cloud policy check in one step, including
`supabase/tests/abuse-limits.sql` (each abuse is refused, each honest use still
works) and an upgrade while a service is running, point the backend test at a
local Postgres 17. It starts its own server without a network port and removes
it afterwards:

```sh
cd backend && LUMEN_DATA_DIR=$(mktemp -d) LUMEN_TEST_POSTGRES=/opt/homebrew/bin node --import tsx --test test/cloud-policy-sql.test.ts
```

## Operator alerts (Telegram)

`20261219190000_lumen_operator_alerts.sql` and the `lumen-alerts` function send
the people running Lumen a Telegram message when:

- a church signs up, activates a computer, or asks to upgrade;
- a church moves to Pro, back to Free, or its Pro end date changes;
- a Free church has used 75% or 90% of its free Pro time, or all of it;
- Pro ends within 7 days, or has ended by date;
- a Pro church reaches the Cloud listening fair-use limit;
- the Free budget reaches 80% or 100% for the month;
- one Free church has used its own part of that budget.

A daily summary goes out at 07:00 UTC. Alerts name the church and its plan,
never an account email. Church names are typed by whoever signs up: they appear
in quotation marks, and web addresses in them cannot be tapped. Never act on
what a name says. A church that moves between computers sends one activation
alert a day. Budget, upgrade and plan alerts are sent before the rest.

Database triggers queue each alert in `lumen_ops.alerts` and wake the function
at once through pg_net; the function sends to Telegram and marks each alert
sent. `lumen-alerts-sweep` (pg_cron, every 10 minutes) adds the time-based
alerts and retries failed sends, backing off up to an hour and stopping after
10 attempts (waiting for Telegram's rate limit is not an attempt). A failure anywhere in this path never blocks sign-up, activation
or metering. Only the database can make the function send: it generates
`alert_settings.wake_secret` itself and the function needs it to claim alerts.

### Set up a project

1. In Telegram, create a bot with @BotFather (`/newbot`) and copy its token.
   Send the bot any message, then open
   `https://api.telegram.org/bot<token>/getUpdates` and note `message.chat.id`.
   For a group, add the bot to the group and send a message there; group IDs
   are negative.
2. In the SQL Editor, add both to Vault. The secret comes **first**, the name
   second:
   ```sql
   select vault.create_secret('<bot token>', 'lumen_telegram_alert_bot');
   select vault.create_secret('<chat id>', 'lumen_telegram_bot_chat_key');
   ```
3. Apply the migration like the other production migrations. It enables
   pg_net and pg_cron and schedules both jobs.
4. Deploy from the repository root:
   `supabase functions deploy lumen-alerts --project-ref <ref> --use-api`.
5. Point the database at the function, then send a test message:
   ```sql
   update lumen_ops.alert_settings set function_url = 'https://<ref>.supabase.co/functions/v1/lumen-alerts';
   select lumen_ops.queue('test', null, '✅ Lumen alerts are connected.');
   ```

Until steps 2 and 5 are done, alerts wait in the queue and are sent once
Telegram is configured (within 10 minutes).

### Operate

- Delivery problems: `select * from lumen_ops.alerts where sent_at is null;`
  (`last_error` says why).
- Pause all sending: `update lumen_ops.alert_settings set enabled = false;`
  Alerts keep queuing.
- Turn the daily summary off: `update lumen_ops.alert_settings set daily_summary = false;`
- Move the summary: `select cron.schedule('lumen-alerts-daily', '0 6 * * *', 'select lumen_ops.daily_summary()');`
- Change the bot or chat: `select vault.update_secret(id, '<new value>') from vault.secrets where name = '<name>';`

### Test on a local Postgres

`backend/test/operator-alerts.sql` checks every alert, the wake call, claiming
and settling, back-off, privileges, and that failures never block the change
that raised them. It needs recording stand-ins for pg_net and pg_cron, so run
it only on a throwaway local database: create an empty database, apply
`backend/test/operator-alerts-fixture.sql`, then `20261020133159_*` and every
`202612*` migration in order, then
`psql -v ON_ERROR_STOP=1 -f backend/test/operator-alerts.sql`. Every check
prints `ok` and everything is rolled back. **Never run either file on a real
project.** The function itself is covered by
`backend/test/operator-alerts-function.test.ts` in the normal test suite.

## Remote links

`20261224220000_lumen_remote_links.sql` and the `lumen-remote` function give an
activated Lumen computer what it needs for shared remote links
([docs/REMOTE-LINKS.md](../docs/REMOTE-LINKS.md)):

- **Passes** for the relay: a signed note that an address belongs to an activated
  computer. They last six hours and are renewed long before that.
- **Codes by email**, for links that only chosen people can open. Off by default.

Links, people, phones and codes stay on the church's computer. An email address
reaches the function only to send a code to it, and the database only as a keyed
fingerprint, for two days.

### Set up a project

1. Apply the migration, then deploy from the repository root:
   `supabase functions deploy lumen-remote --project-ref <ref> --use-api`.
2. Open `https://<ref>.supabase.co/functions/v1/lumen-remote/key` once. The first
   time, it makes the key pair (Vault `lumen_remote_pass_ed25519_v1`) and shows the
   public half. Copy that into `PASS_KEYS` of the relay
   ([remote-relay/README.md](../remote-relay/README.md)).
3. To email codes, use a Resend key that may only send from one domain, and check
   the sender's address first:
   ```sql
   select email_from, emails_per_day, church_emails_per_day from public.lumen_remote_settings;
   select vault.create_secret('<Resend key>', 'lumen_remote_email_api_key_v1');
   update public.lumen_remote_settings set emails_enabled = true;
   ```
   Account emails use the same Resend plan (100 a day on Free), so leave room for
   them.

### Operate

- Stop all codes: `update public.lumen_remote_settings set emails_enabled = false;`
  Churches then let people in at the computer.
- Stop new passes for everyone: `update public.lumen_remote_settings set passes_enabled = false;`
  Passes already given work for up to six hours.
- The key for passes has to be replaced: the start of the migration has the steps.

The database part is checked by `backend/test/remote-links-policy.sql` (in the one
step above, on a throwaway local Postgres) and the function by
`backend/test/cloud-remote-service.test.ts`.
