-- The church's logo, name and place, and each person's own name and photo, so
-- they are there on whichever computer someone signs in on.
--
--  * The newest change to each detail wins, also one that was made without
--    internet and arrives later. A computer says how long ago a change was made,
--    never when, because the clocks of two computers differ.
--  * What a computer had before it knew this service only fills gaps.
--  * Only the picture of today is kept, and it is sent only to a computer that
--    doesn't have it yet.
--
-- The church's name and place stay in lumen_workspaces, where licences, emails
-- and alerts take them from. Projection, notes, scenes and media never come here.
--
-- Adds objects of its own only, so it can be applied while the other functions
-- run, and a second time without harm. It needs nothing from the abuse limits.
-- Apply it before deploying lumen-identity. Until then stations keep everything
-- on the computer, as before, and send it once the service answers.

create table if not exists public.lumen_identity_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  syncs_per_hour integer not null default 120 check (syncs_per_hour between 0 and 10000),
  syncs_per_day integer not null default 600 check (syncs_per_day between 0 and 100000),
  updated_at timestamptz not null default now()
);
comment on table public.lumen_identity_settings is 'One row. enabled=false pauses keeping logos, names and photos online for everyone; computers go on with their own copy and send their changes later. The limits are per account.';
insert into public.lumen_identity_settings default values on conflict do nothing;

create table if not exists public.lumen_workspace_brand (
  workspace_id uuid primary key references public.lumen_workspaces(id) on delete cascade,
  logo bytea check (octet_length(logo) between 1 and 450000),
  -- When each detail was last changed. Null: nobody has, since this table exists.
  name_at timestamptz,
  location_at timestamptz,
  logo_at timestamptz,
  updated_at timestamptz not null default now()
);
comment on table public.lumen_workspace_brand is 'Each church''s logo (PNG), and when its logo, name and place last changed. A removed logo is null with a logo_at.';

create table if not exists public.lumen_people (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) between 1 and 60),
  photo bytea check (octet_length(photo) between 1 and 150000),
  name_at timestamptz,
  photo_at timestamptz,
  updated_at timestamptz not null default now()
);
comment on table public.lumen_people is 'The name and photo (small square WebP) people chose for themselves. Gone with their account.';

create table if not exists public.lumen_identity_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  hour_started_at timestamptz not null default now(),
  hour_syncs integer not null default 0,
  day_started_at timestamptz not null default now(),
  day_syncs integer not null default 0
);
comment on table public.lumen_identity_limits is 'How often each account''s computers asked in the current hour and day.';

alter table public.lumen_identity_settings enable row level security;
alter table public.lumen_workspace_brand enable row level security;
alter table public.lumen_people enable row level security;
alter table public.lumen_identity_limits enable row level security;
revoke all on public.lumen_identity_settings, public.lumen_workspace_brand, public.lumen_people, public.lumen_identity_limits from public, anon, authenticated;
grant select on public.lumen_identity_settings to service_role;
grant all on public.lumen_workspace_brand, public.lumen_people, public.lumen_identity_limits to service_role;

-- When a change was made, or null when something newer is here already. Without an
-- age nobody knows when it was made, so it only fills a gap.
create or replace function public.lumen_identity_made(p_change jsonb, p_latest timestamptz) returns timestamptz
language sql volatile set search_path = '' as $$
  select case when p_change is not null and (p_latest is null or made > p_latest) then made end
  from (select case when p_change->>'age' is null then to_timestamp(0)
    -- Ten years at most, and never in the future.
    else clock_timestamp() - make_interval(secs => least(greatest((p_change->>'age')::double precision, 0), 3.2e11) / 1000) end as made) change
$$;

-- A picture by its fingerprint, and the picture itself for whoever has another one.
create or replace function public.lumen_identity_picture(p_picture bytea, p_have text) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when p_picture is null then 'null'::jsonb
    when encode(sha256(p_picture), 'hex') = p_have then jsonb_build_object('hash', p_have)
    else jsonb_build_object('hash', encode(sha256(p_picture), 'hex'), 'data', translate(encode(p_picture, 'base64'), E'\n', ''))
  end
$$;

-- Whether a computer's activation is good. lumen-identity asks this before it hands on
-- pictures, so a stranger's large requests never get here.
create or replace function public.lumen_identity_installed(p_device uuid, p_hash text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.lumen_installations where id = p_device and secret_hash = p_hash and revoked_at is null)
$$;

-- Takes a computer's changes and answers with what counts now. The proof is the
-- computer's activation, or p_owner: the account that lumen-identity has just
-- checked, for a computer that isn't activated yet.
create or replace function public.lumen_identity_sync(p_device uuid, p_hash text, p_owner uuid, p_sent jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  stamp timestamptz := now();
  workspace uuid;
  who uuid := p_owner;
  church jsonb := p_sent->'church';
  person jsonb := p_sent->'person';
  made timestamptz;
  w public.lumen_workspaces%rowtype;
  s public.lumen_identity_settings%rowtype;
  l public.lumen_identity_limits%rowtype;
  b public.lumen_workspace_brand%rowtype;
  p public.lumen_people%rowtype;
begin
  if p_owner is null then
    select workspace_id into workspace from public.lumen_installations where id = p_device and secret_hash = p_hash and revoked_at is null;
    if found then
      select * into w from public.lumen_workspaces where id = workspace for update;
      -- Releasing a computer takes the same lock. Whoever was faster is right.
      perform 1 from public.lumen_installations where id = p_device and secret_hash = p_hash and revoked_at is null;
    end if;
    if not found then return jsonb_build_object('status', 403, 'error', 'This computer activation is no longer valid. Sign in to continue.'); end if;
    who := w.owner_id;
  else
    select * into w from public.lumen_workspaces where owner_id = p_owner for update;
  end if;
  if w.license_status = 'suspended' then return jsonb_build_object('status', 403, 'error', 'This workspace is not active. Contact Lumen.'); end if;

  select * into s from public.lumen_identity_settings;
  if s.enabled is not true then return jsonb_build_object('status', 503, 'error', 'Details are not kept online at the moment. They are safe on this computer.'); end if;
  insert into public.lumen_identity_limits(user_id) values (who) on conflict do nothing;
  select * into l from public.lumen_identity_limits where user_id = who for update;
  if l.hour_started_at <= stamp - interval '1 hour' then l.hour_started_at := stamp; l.hour_syncs := 0; end if;
  if l.day_started_at <= stamp - interval '1 day' then l.day_started_at := stamp; l.day_syncs := 0; end if;
  if l.hour_syncs >= s.syncs_per_hour or l.day_syncs >= s.syncs_per_day then
    return jsonb_build_object('status', 429, 'error', 'Too many changes in a short time. They are safe on this computer, and Lumen tries again later.');
  end if;
  update public.lumen_identity_limits set hour_started_at = l.hour_started_at, hour_syncs = l.hour_syncs + 1,
    day_started_at = l.day_started_at, day_syncs = l.day_syncs + 1 where user_id = who;

  if w.id is not null then
    insert into public.lumen_workspace_brand(workspace_id) values (w.id) on conflict do nothing;
    select * into b from public.lumen_workspace_brand where workspace_id = w.id for update;
    -- What was changed for another church has no place here.
    if (p_sent->>'workspaceId')::uuid <> w.id then church := null; end if;
    made := public.lumen_identity_made(church->'name', b.name_at);
    if made is not null then b.name_at := made; w.name := church->'name'->>'value'; end if;
    made := public.lumen_identity_made(church->'location', b.location_at);
    if made is not null then b.location_at := made; w.location := church->'location'->>'value'; end if;
    made := public.lumen_identity_made(church->'logo', b.logo_at);
    if made is not null then b.logo_at := made; b.logo := decode(church->'logo'->>'value', 'base64'); end if;
    update public.lumen_workspaces set name = w.name, location = w.location where id = w.id and (name, location) is distinct from (w.name, w.location);
    update public.lumen_workspace_brand set logo = b.logo, name_at = b.name_at, location_at = b.location_at, logo_at = b.logo_at, updated_at = stamp
      where workspace_id = w.id and (name_at, location_at, logo_at) is distinct from (b.name_at, b.location_at, b.logo_at);
  end if;

  insert into public.lumen_people(user_id) values (who) on conflict do nothing;
  select * into p from public.lumen_people where user_id = who for update;
  made := public.lumen_identity_made(person->'name', p.name_at);
  if made is not null then p.name_at := made; p.display_name := person->'name'->>'value'; end if;
  made := public.lumen_identity_made(person->'photo', p.photo_at);
  if made is not null then p.photo_at := made; p.photo := decode(person->'photo'->>'value', 'base64'); end if;
  update public.lumen_people set display_name = p.display_name, photo = p.photo, name_at = p.name_at, photo_at = p.photo_at, updated_at = stamp
    where user_id = who and (name_at, photo_at) is distinct from (p.name_at, p.photo_at);

  -- What nobody has ever chosen is left out, so a computer keeps what it has.
  return jsonb_build_object('available', true, 'workspaceId', w.id,
    'church', case when w.id is not null then jsonb_build_object('name', w.name, 'location', w.location)
      || case when b.logo_at is null then '{}'::jsonb else jsonb_build_object('logo', public.lumen_identity_picture(b.logo, p_sent->'have'->>'logo')) end end,
    'person', case when p.name_at is null then '{}'::jsonb else jsonb_build_object('name', p.display_name) end
      || case when p.photo_at is null then '{}'::jsonb else jsonb_build_object('photo', public.lumen_identity_picture(p.photo, p_sent->'have'->>'photo')) end);
end $$;

do $$ declare f text; begin
  foreach f in array array['public.lumen_identity_made(jsonb,timestamptz)', 'public.lumen_identity_picture(bytea,text)', 'public.lumen_identity_installed(uuid,text)', 'public.lumen_identity_sync(uuid,text,uuid,jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
