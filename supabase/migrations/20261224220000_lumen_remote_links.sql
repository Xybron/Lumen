-- Shared remote links: what the lumen-remote function may do for a station.
--
--  * Passes: a signed note for the public relay, "this address belongs to an
--    activated Lumen computer". The plan is not checked here: the station
--    decides what phones may do, so they can hear the real reason.
--  * Emailed join codes. Off until they are turned on below.
--
-- Links, people, phones and codes stay on the church's computer; nothing here
-- knows them. An email address never reaches the database: codes are counted
-- per keyed fingerprint of it, for two days. Alerts name no church or person.
--
-- Adds objects of its own only, so it can be applied while the other functions
-- run, and a second time without harm. Apply it before deploying lumen-remote.
--
-- Setup per project:
--  1. After deploying, open /functions/v1/lumen-remote/key once. It makes the
--     key pair for passes and shows the public half, for the relay's PASS_KEYS.
--  2. To email codes: select vault.create_secret('<Resend key>', 'lumen_remote_email_api_key_v1')
--     with a key that may only send from one domain, check email_from in
--     lumen_remote_settings, then set emails_enabled to true.
-- To replace the pass key: rename its Vault secret, redeploy the function, open
-- the address in step 1 again and give the relay the new public half. Until the
-- relay has it, no computer can connect anew, so never do this near a service.
-- Keep the old one there for 6 hours, unless the old key leaked.

-- Settings and counters ------------------------------------------------------

create table if not exists public.lumen_remote_settings (
  id boolean primary key default true check (id),
  passes_enabled boolean not null default true,
  church_passes_per_hour integer not null default 20 check (church_passes_per_hour between 0 and 10000),
  church_passes_per_day integer not null default 100 check (church_passes_per_day between 0 and 10000),
  route_changes_per_day integer not null default 3 check (route_changes_per_day between 0 and 1000),
  ask_again_before timestamptz check (isfinite(ask_again_before) and ask_again_before <= now()),
  emails_enabled boolean not null default false,
  email_from text not null default 'remote@notify.lumenlive.app' check (email_from ~ '^[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+$'),
  emails_per_day integer not null default 50 check (emails_per_day between 0 and 100000),
  church_emails_per_hour integer not null default 20 check (church_emails_per_hour between 0 and 10000),
  church_emails_per_day integer not null default 40 check (church_emails_per_day between 0 and 10000),
  address_emails_per_hour integer not null default 5 check (address_emails_per_hour between 0 and 1000),
  address_emails_per_day integer not null default 10 check (address_emails_per_day between 0 and 1000),
  address_wait_seconds integer not null default 45 check (address_wait_seconds between 0 and 3600),
  address_key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
    check (address_key ~ '^[a-f0-9]{64}$'),
  updated_at timestamptz not null default now()
);
comment on table public.lumen_remote_settings is 'One row. Switches and limits for shared remote links, for all churches. Stations notice a change to passes, emails_enabled or ask_again_before when they renew their pass, within 2 hours; limits apply at once.';
comment on column public.lumen_remote_settings.passes_enabled is 'false: no computer gets a new pass for the relay. Passes already given work for up to 6 hours.';
comment on column public.lumen_remote_settings.route_changes_per_day is 'How often one computer may move to another address on the relay, which happens when its links are made new.';
comment on column public.lumen_remote_settings.ask_again_before is 'Normally empty. Set it to a time, or to now(), to make every church allow phones again that were let in before it, if the phone page was ever tampered with. A time still to come is refused: no phone could stay in until then.';
comment on column public.lumen_remote_settings.emails_enabled is 'Emailed join codes. They also need the Vault secret lumen_remote_email_api_key_v1. Without them the church lets each phone in at the computer.';
comment on column public.lumen_remote_settings.email_from is 'Must be on a domain that Resend has verified.';
comment on column public.lumen_remote_settings.emails_per_day is 'Codes for all churches together, per UTC day. Account emails use the same Resend plan (100 a day on Free), so leave room for them.';
comment on column public.lumen_remote_settings.address_wait_seconds is 'Between two codes for one mailbox. A station waits a minute before it asks again. Less here, because the first request can start slowly and arrive late, and the second one does not.';
comment on column public.lumen_remote_settings.address_key is 'Random, made here. Hides which addresses the codes were counted for. A new one only restarts those counts.';
insert into public.lumen_remote_settings default values on conflict do nothing;

create table if not exists public.lumen_remote_limits (
  workspace_id uuid primary key references public.lumen_workspaces(id) on delete cascade,
  hour_started_at timestamptz not null default now(),
  hour_passes integer not null default 0,
  hour_emails integer not null default 0,
  day_started_at timestamptz not null default now(),
  day_passes integer not null default 0,
  day_emails integer not null default 0
);
comment on table public.lumen_remote_limits is 'How many passes and emailed codes each church asked for in the current hour and day.';

create table if not exists public.lumen_remote_routes (
  installation_id uuid primary key references public.lumen_installations(id) on delete cascade,
  route text not null,
  day_started_at timestamptz not null default now(),
  day_changes integer not null default 0
);
create index if not exists lumen_remote_routes_route on public.lumen_remote_routes(route);
comment on table public.lumen_remote_routes is 'The one address each computer has on the relay. It says nothing about its links.';

create table if not exists public.lumen_remote_addresses (
  address_hash text primary key check (address_hash ~ '^[a-f0-9]{64}$'),
  last_at timestamptz not null,
  hour_started_at timestamptz not null,
  hour_emails integer not null,
  day_started_at timestamptz not null,
  day_emails integer not null
);
comment on table public.lumen_remote_addresses is 'Codes sent to one mailbox, across all churches. Never the address itself, and deleted within two days.';

create table if not exists public.lumen_remote_email_days (
  day date primary key,
  emails integer not null default 0
);
comment on table public.lumen_remote_email_days is 'Emailed codes per UTC day, all churches together. Attempts, not deliveries.';

alter table public.lumen_remote_settings enable row level security;
alter table public.lumen_remote_limits enable row level security;
alter table public.lumen_remote_routes enable row level security;
alter table public.lumen_remote_addresses enable row level security;
alter table public.lumen_remote_email_days enable row level security;
revoke all on public.lumen_remote_settings, public.lumen_remote_limits, public.lumen_remote_routes,
  public.lumen_remote_addresses, public.lumen_remote_email_days from public, anon, authenticated;
grant select, update on public.lumen_remote_settings to service_role;
grant all on public.lumen_remote_limits, public.lumen_remote_routes, public.lumen_remote_addresses, public.lumen_remote_email_days to service_role;

-- Keys -----------------------------------------------------------------------

create or replace function public.lumen_remote_email_key() returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'lumen_remote_email_api_key_v1' limit 1
$$;

-- The key pair that signs passes. The function makes one when there is none and
-- offers it here. What is saved always wins and comes back, so two first
-- requests at once end up with the same key, and nothing can replace it.
create or replace function public.lumen_remote_pass_key(p_new text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare saved text;
begin
  select decrypted_secret into saved from vault.decrypted_secrets where name = 'lumen_remote_pass_ed25519_v1' limit 1;
  if saved is not null or p_new is null then return saved; end if;
  if p_new !~ '^\{"kty":"OKP","crv":"Ed25519","x":"[A-Za-z0-9_-]{43}","d":"[A-Za-z0-9_-]{43}"\}$' then raise exception 'Not a pass key.'; end if;
  -- Whoever waited here sees the key the other one saved.
  perform pg_advisory_xact_lock(hashtextextended('lumen_remote_pass_ed25519_v1', 0));
  select decrypted_secret into saved from vault.decrypted_secrets where name = 'lumen_remote_pass_ed25519_v1' limit 1;
  if saved is null then
    perform vault.create_secret(p_new, 'lumen_remote_pass_ed25519_v1', 'Signs passes for the remote link relay. Made by lumen-remote.');
    saved := p_new;
  end if;
  return saved;
end $$;

-- Passes ---------------------------------------------------------------------

-- Checks the computer's proof and counts the attempt.
create or replace function public.lumen_remote_pass_access(p_device uuid, p_hash text, p_route text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  s public.lumen_remote_settings%rowtype;
  limits public.lumen_remote_limits%rowtype;
  own public.lumen_remote_routes%rowtype;
  stamp timestamptz := clock_timestamp();
begin
  select workspace_id into workspace from public.lumen_installations
    where id = p_device and secret_hash = p_hash and revoked_at is null;
  if workspace is null then return jsonb_build_object('status',403,'error','This computer activation is no longer valid. Sign in to continue.'); end if;
  -- Use the activation/release lock order; recheck proof after acquiring it.
  select * into w from public.lumen_workspaces where id = workspace for update;
  if not exists(select 1 from public.lumen_installations where id = p_device and secret_hash = p_hash and revoked_at is null)
    or w.license_status <> 'approved' or (w.valid_until is not null and w.valid_until <= stamp)
    then return jsonb_build_object('status',403,'error','Remote links require an active workspace. Contact Lumen.'); end if;
  select * into s from public.lumen_remote_settings;
  -- Also when the settings row is gone, or there would be no limits at all.
  if s.passes_enabled is not true then return jsonb_build_object('status',503,'error','Remote links are paused for now. Please try again later.'); end if;

  insert into public.lumen_remote_limits(workspace_id) values (workspace) on conflict do nothing;
  select * into limits from public.lumen_remote_limits where workspace_id = workspace for update;
  if limits.hour_started_at <= stamp - interval '1 hour' then limits.hour_started_at := stamp; limits.hour_passes := 0; limits.hour_emails := 0; end if;
  if limits.day_started_at <= stamp - interval '1 day' then limits.day_started_at := stamp; limits.day_passes := 0; limits.day_emails := 0; end if;
  if limits.hour_passes >= s.church_passes_per_hour or limits.day_passes >= s.church_passes_per_day
    then return jsonb_build_object('status',429,'error','Remote links have been started many times. Please wait before trying again.'); end if;

  -- One address per computer, or a single activation could open rooms on the
  -- relay without end. And one computer per address: it is written in every
  -- link, and whoever has a pass for it can use up the connections the relay
  -- allows it each minute, so that the church itself can't get back in.
  select * into own from public.lumen_remote_routes where installation_id = p_device for update;
  if own.route is distinct from p_route then
    if exists(select 1 from public.lumen_remote_routes r join public.lumen_installations i on i.id = r.installation_id
      where r.route = p_route and i.revoked_at is null)
      then return jsonb_build_object('status',409,'error','Another computer uses these links. Make new ones on this computer.'); end if;
    if own.day_started_at is null or own.day_started_at <= stamp - interval '1 day' then own.day_started_at := stamp; own.day_changes := 0; end if;
    -- The first one is no change.
    if own.route is not null then
      if own.day_changes >= s.route_changes_per_day
        then return jsonb_build_object('status',429,'error','The links on this computer were made new several times today. Please try again tomorrow.'); end if;
      own.day_changes := own.day_changes + 1;
    end if;
    insert into public.lumen_remote_routes(installation_id, route, day_started_at, day_changes) values (p_device, p_route, own.day_started_at, own.day_changes)
    on conflict (installation_id) do update set route = excluded.route, day_started_at = excluded.day_started_at, day_changes = excluded.day_changes;
  end if;

  update public.lumen_remote_limits set hour_started_at = limits.hour_started_at, hour_passes = limits.hour_passes + 1, hour_emails = limits.hour_emails,
    day_started_at = limits.day_started_at, day_passes = limits.day_passes + 1, day_emails = limits.day_emails where workspace_id = workspace;
  return jsonb_build_object('available', true,
    'email', s.emails_enabled and coalesce(trim(public.lumen_remote_email_key()), '') <> '',
    'askAgainBefore', floor(extract(epoch from s.ask_again_before) * 1000)::bigint);
end $$;

-- Emailed codes --------------------------------------------------------------

-- Checks the proof and counts the attempt, whether or not the email arrives, so
-- retries can't get around a limit. p_address is a fingerprint made by the
-- function; this never sees an address or a code.
create or replace function public.lumen_remote_email_access(p_device uuid, p_hash text, p_address text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  s public.lumen_remote_settings%rowtype;
  limits public.lumen_remote_limits%rowtype;
  mailbox public.lumen_remote_addresses%rowtype;
  hashed text;
  sent integer;
  stamp timestamptz := clock_timestamp();
  today date := (stamp at time zone 'utc')::date;
begin
  select workspace_id into workspace from public.lumen_installations
    where id = p_device and secret_hash = p_hash and revoked_at is null;
  if workspace is null then return jsonb_build_object('status',403,'error','This computer activation is no longer valid. Sign in to continue.'); end if;
  -- Use the activation/release lock order; recheck proof after acquiring it.
  select * into w from public.lumen_workspaces where id = workspace for update;
  if not exists(select 1 from public.lumen_installations where id = p_device and secret_hash = p_hash and revoked_at is null)
    or w.license_status <> 'approved' or (w.valid_until is not null and w.valid_until <= stamp)
    then return jsonb_build_object('status',403,'error','Remote links require an active workspace. Contact Lumen.'); end if;
  select * into s from public.lumen_remote_settings;
  if s.emails_enabled is not true or coalesce(trim(public.lumen_remote_email_key()), '') = ''
    then return jsonb_build_object('status',503,'error','Codes can’t be emailed right now. Let the phone in at the computer instead.'); end if;

  insert into public.lumen_remote_limits(workspace_id) values (workspace) on conflict do nothing;
  select * into limits from public.lumen_remote_limits where workspace_id = workspace for update;
  if limits.hour_started_at <= stamp - interval '1 hour' then limits.hour_started_at := stamp; limits.hour_passes := 0; limits.hour_emails := 0; end if;
  if limits.day_started_at <= stamp - interval '1 day' then limits.day_started_at := stamp; limits.day_passes := 0; limits.day_emails := 0; end if;

  -- Every church's codes wait for each other here, a moment at a time, so the
  -- total holds and the mailbox below needs no lock of its own.
  insert into public.lumen_remote_email_days(day) values (today) on conflict do nothing;
  select emails into sent from public.lumen_remote_email_days where day = today for update;
  if sent >= s.emails_per_day
    then return jsonb_build_object('status',429,'error','Lumen can’t email more codes today. Let the phone in at the computer instead.'); end if;

  hashed := encode(sha256(convert_to(s.address_key || p_address, 'UTF8')), 'hex');
  select * into mailbox from public.lumen_remote_addresses where address_hash = hashed;
  if mailbox.hour_started_at is null or mailbox.hour_started_at <= stamp - interval '1 hour' then mailbox.hour_started_at := stamp; mailbox.hour_emails := 0; end if;
  if mailbox.day_started_at is null or mailbox.day_started_at <= stamp - interval '1 day' then mailbox.day_started_at := stamp; mailbox.day_emails := 0; end if;
  -- One sentence for both, so nobody learns that another church emailed this person.
  if limits.hour_emails >= s.church_emails_per_hour or limits.day_emails >= s.church_emails_per_day
    or mailbox.hour_emails >= s.address_emails_per_hour or mailbox.day_emails >= s.address_emails_per_day
    or mailbox.last_at > stamp - make_interval(secs => s.address_wait_seconds)
    then return jsonb_build_object('status',429,'error','Too many codes were emailed. Please wait, or let the phone in at the computer.'); end if;

  update public.lumen_remote_limits set hour_started_at = limits.hour_started_at, hour_passes = limits.hour_passes, hour_emails = limits.hour_emails + 1,
    day_started_at = limits.day_started_at, day_passes = limits.day_passes, day_emails = limits.day_emails + 1 where workspace_id = workspace;
  update public.lumen_remote_email_days set emails = sent + 1 where day = today;
  insert into public.lumen_remote_addresses(address_hash, last_at, hour_started_at, hour_emails, day_started_at, day_emails)
    values (hashed, stamp, mailbox.hour_started_at, mailbox.hour_emails + 1, mailbox.day_started_at, mailbox.day_emails + 1)
  on conflict (address_hash) do update set last_at = excluded.last_at, hour_started_at = excluded.hour_started_at, hour_emails = excluded.hour_emails,
    day_started_at = excluded.day_started_at, day_emails = excluded.day_emails;
  return jsonb_build_object('available', true, 'church', w.name, 'from', s.email_from);
end $$;

-- Operator alert and cleaning up -----------------------------------------------

-- Like the other alerts: queued with the change, and never in its way.
create or replace function lumen_ops.on_remote_emails() returns trigger
language plpgsql security definer set search_path = '' as $$
declare most integer;
begin
  begin
    select emails_per_day into most from public.lumen_remote_settings;
    -- A limit of 0 means nobody wants codes, so reaching it is no news.
    if most > 0 and new.emails >= most then
      perform lumen_ops.queue('remote-email', 'remote-email:' || new.day || ':' || most,
        '📮 Today’s limit for emailed remote codes is reached: ' || new.emails || E'.\n'
        || E'Until 00:00 UTC churches let new phones in at the computer.\n'
        || 'To send more, raise emails_per_day in lumen_remote_settings. Account emails share the Resend plan.');
    end if;
  exception when others then raise warning 'lumen alerts: % failed (%)', tg_name, sqlstate;
  end;
  return null;
end $$;

create or replace trigger lumen_alert_remote_emails after update of emails on public.lumen_remote_email_days
  for each row execute function lumen_ops.on_remote_emails();

-- A mailbox counts for a day after its last code. Run daily, so nothing about
-- it is left after two.
create or replace function lumen_ops.clean_remote() returns void
language sql security definer set search_path = '' as $$
  delete from public.lumen_remote_addresses where last_at < now() - interval '1 day';
  delete from public.lumen_remote_email_days where day < (now() at time zone 'utc')::date - 90;
  delete from public.lumen_remote_routes r using public.lumen_installations i where i.id = r.installation_id and i.revoked_at is not null;
$$;

do $$ declare f text; begin
  foreach f in array array[
    'public.lumen_remote_email_key()', 'public.lumen_remote_pass_key(text)',
    'public.lumen_remote_pass_access(uuid,text,text)', 'public.lumen_remote_email_access(uuid,text,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  revoke all on function lumen_ops.on_remote_emails(), lumen_ops.clean_remote() from public, anon, authenticated;
end $$;

-- pg_cron runs it as the migration owner.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('lumen-remote-clean', '40 3 * * *', 'select lumen_ops.clean_remote()');
  else
    raise notice 'pg_cron is not available: old remote email counters are not removed';
  end if;
end $$;
