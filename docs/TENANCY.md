# Workspace and organisation isolation

Lumen uses one immutable UUID for a team/workspace tenant. An organisation can
have multiple workspaces; a name is a display label, **not** an access boundary.
Do not create another parallel organisation/team hierarchy just to name streams.
For a provisioned station, use the existing Supabase `lumen_teams.id` as its
`LUMEN_WORKSPACE_ID`. A UUID by itself is never a credential.

## What is already tenant-scoped

Cloud team drafts, invitations, memberships and private activity rooms already
use the team UUID. Database RLS and write RPCs check current authenticated
membership; browser account metadata and cursor messages grant no permissions.
Offline SQLite is separated by project/account, with workspace-filtered caches,
outbox and conflicts. Switching accounts invalidates in-flight account work.

The team preferences dialog shows the workspace ID and a copy action. Switching
the team selector changes collaborative preparation only: it does not retarget
Studio, select another Program or change Main audio.

## A local station has one immutable workspace

Each `LUMEN_DATA_DIR` gets a private auxiliary `workspace.json`. Existing scenes,
content, recordings, saved streaming keys and audio settings stay untouched.
An unconfigured station gets a new local UUID and keeps working offline. A new
server-provisioned station gets the UUID supplied in `LUMEN_WORKSPACE_ID`.

```dotenv
LUMEN_DATA_DIR=/srv/lumen/workspaces/<workspace-uuid>/station
LUMEN_WORKSPACE_ID=<the same existing cloud team UUID>
```

Use a **separate directory/process per workspace**, with separate local ports or
containers, credentials, backups and OS access. The backend verifies identity
under its station lease before opening auth/content/production stores. A wrong
ID, unsafe/corrupt identity file or missing configuration for a provisioned
station fails closed rather than borrowing another workspace's files. Never
delete an identity or lock file to force a different workspace to start.

`GET /api/workspace` exposes only non-secret identity/status. It is not an auth
endpoint and accepts no changes. There is deliberately no browser action that
reassigns a running station. Provisioned stations also reject shared-draft
imports and exports involving a different team. Account/team changes while an
import dialog is open cancel the old import; queued transfers recheck their
original account/workspace before mutation. Standalone local stations retain the explicit
"new local copy" workflow; that never binds them to a cloud team.

### Existing station adoption

This change does not choose a cloud organisation for your existing church
station or move its data automatically. Decide which team owns it before its
first provisioned startup. If a local identity already exists, make a verified
backup and use an explicit, reviewed migration to a separate provisioned data
directory. Do not rename a UUID or reuse another team's saved stream keys.
Changing an environment variable is not an ownership transfer. This phase has
no self-service station-claim/migration wizard.

Streaming settings and keys stay station-private and are not uploaded to team
drafts or the sync outbox.

## Scope and release limits

No LAB schema, account, cloud billing or DNS configuration is changed by this
implementation. No paid service is required by the new code.
It does not make the legacy local production backend a public multi-tenant
gateway: keep it private. Public Studio deployment still needs a separately
reviewed authenticated station-authority service, station provisioning and
operational hardening. Team collaboration remains the opt-in rehearsal described
in [local team testing](LOCAL-TEAM-TESTING.md); PowerSync source replication still
needs the previously documented direct database connectivity.

Tests cover safe station startup and stale account/team import guards.
