-- One free trial per mailbox and per computer. Pro time used to be counted per
-- workspace only, so a new email address brought another 24 hours. It now also
-- counts on the computer it was used on and on the owner's mailbox. A church
-- has the time left on whichever has the least, and an hour used counts on all
-- of them:
--   * a second account on the same computer goes on with that computer's time;
--   * an account that moves to a fresh computer keeps what it has left;
--   * name+1@gmail.com and n.ame@gmail.com are one mailbox.
-- Signing up and the core of Lumen are never limited, and Pro is unaffected.
--
-- Computers are known only by a hash the app makes of a hardware ID. Older apps
-- send none, and are counted per mailbox and workspace.
--
-- To give a church time back, lower used_seconds in lumen_pro_time as before,
-- or run: select lumen_give_pro_time('<workspace id>', 5);  -- at least 5 hours

create table public.lumen_trial_clocks (
  key text primary key check (key ~ '^(computer|mailbox):[0-9a-f]{64}$'),
  used_seconds bigint not null default 0 check (used_seconds >= 0),
  exhausted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.lumen_trial_clocks is 'Free Pro time used on each computer and by each mailbox, under one-way hashes. Kept when an account is deleted, so that a new account is not a new trial. Give time back with lumen_give_pro_time.';
alter table public.lumen_trial_clocks enable row level security;
revoke all on public.lumen_trial_clocks from public, anon, authenticated;
grant all on public.lumen_trial_clocks to service_role;

alter table public.lumen_installations add column computer text check (computer ~ '^[0-9a-f]{64}$');
comment on column public.lumen_installations.computer is 'One-way hash of a hardware ID, for the trial clock of this computer. Null: an older app, or the ID could not be read.';

create function public.lumen_mailbox(p_email text) returns text
language sql immutable set search_path = '' as $$
  with parts as (
    select split_part(regexp_replace(lower(trim(p_email)), '@[^@]*$', ''), '+', 1) as name,
      replace(regexp_replace(lower(trim(p_email)), '^.*@', ''), 'googlemail.com', 'gmail.com') as host
  )
  select 'mailbox:' || encode(sha256(convert_to(case when host = 'gmail.com' then replace(name, '.', '') else name end || '@' || host, 'UTF8')), 'hex')
  from parts where p_email like '%_@_%'
$$;

-- The clocks a workspace uses besides its own. Definer is needed only to read
-- the owner's address from auth.users; nothing but hashes leaves it.
create function public.lumen_trial_keys(p_workspace uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select k from (
    select public.lumen_mailbox(u.email) as k from public.lumen_workspaces w join auth.users u on u.id = w.owner_id where w.id = p_workspace
    union
    select 'computer:' || i.computer from public.lumen_installations i where i.workspace_id = p_workspace and i.revoked_at is null
  ) keys where k is not null order by k
$$;

-- What a workspace has used as far as its trial goes: the fullest clock.
create function public.lumen_pro_time_now(p_workspace uuid) returns public.lumen_pro_time
language sql stable security invoker set search_path = '' as $$
  select p_workspace, coalesce(max(c.used_seconds), 0)::bigint,
    min(c.exhausted_at) filter (where c.used_seconds >= s.free_allowance_minutes * 60), max(c.updated_at)
  from (
    select used_seconds, exhausted_at, updated_at from public.lumen_pro_time where workspace_id = p_workspace
    union all
    select used_seconds, exhausted_at, updated_at from public.lumen_trial_clocks where key in (select public.lumen_trial_keys(p_workspace))
  ) c cross join (select free_allowance_minutes from public.lumen_pro_time_settings) s
$$;

create function public.lumen_wind_clock(p_key text, p_seconds bigint, p_at timestamptz) returns void
language sql security invoker set search_path = '' as $$
  insert into public.lumen_trial_clocks as c (key, used_seconds, exhausted_at, updated_at)
    select p_key, greatest(p_seconds, 0), case when p_seconds >= s.free_allowance_minutes * 60 then p_at end, p_at from public.lumen_pro_time_settings s
  on conflict (key) do update set
    used_seconds = greatest(c.used_seconds + p_seconds, 0),
    exhausted_at = case when greatest(c.used_seconds + p_seconds, 0) >= (select free_allowance_minutes * 60 from public.lumen_pro_time_settings) then coalesce(c.exhausted_at, p_at) end,
    updated_at = p_at
$$;

-- Everything that charges, refunds or gives back Pro time changes
-- lumen_pro_time, including an edit in the Table Editor. The clocks follow.
create function public.lumen_follow_pro_time() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  changed bigint := new.used_seconds - case when tg_op = 'UPDATE' then old.used_seconds else 0 end;
  k text;
begin
  if changed <> 0 then
    for k in select public.lumen_trial_keys(new.workspace_id) loop perform public.lumen_wind_clock(k, changed, new.updated_at); end loop;
  end if;
  return null;
end $$;

-- Which computer an activation runs on. The first answer stays: an app cannot
-- move on to a fresh clock later. An activation from before this has its use
-- so far counted on the computer.
create function public.lumen_link_computer(p_device uuid, p_hash text, p_computer text) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  inst public.lumen_installations%rowtype;
  used bigint;
begin
  if p_computer is null or p_computer !~ '^[0-9a-f]{64}$' then return; end if;
  select * into inst from public.lumen_installations where id = p_device and secret_hash = p_hash and revoked_at is null and computer is null;
  if not found then return; end if;
  perform 1 from public.lumen_workspaces where id = inst.workspace_id for update;
  update public.lumen_installations set computer = p_computer where id = p_device and computer is null;
  if not found then return; end if;
  -- Reports also hold time used on Pro, so never more than the free time used.
  select least(r.pro_seconds, t.used_seconds) into used from public.lumen_usage_reports r join public.lumen_pro_time t on t.workspace_id = inst.workspace_id where r.installation_id = p_device;
  perform public.lumen_wind_clock('computer:' || p_computer, coalesce(used, 0), clock_timestamp());
end $$;

-- For the sign-up screen: what a new account would find on this computer.
create function public.lumen_computer_time(p_computer text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('allowanceSeconds', s.free_allowance_minutes * 60,
    'remainingSeconds', greatest(s.free_allowance_minutes * 60 - coalesce((select used_seconds from public.lumen_trial_clocks where key = 'computer:' || p_computer), 0), 0))
  from public.lumen_pro_time_settings s
$$;

create function public.lumen_give_pro_time(p_workspace uuid, p_hours numeric) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  target bigint;
  clocks jsonb;
begin
  select greatest(free_allowance_minutes * 60 - round(p_hours * 3600), 0) into target from public.lumen_pro_time_settings;
  select coalesce(jsonb_object_agg(key, least(used_seconds, target)), '{}') into clocks from public.lumen_trial_clocks where key in (select public.lumen_trial_keys(p_workspace));
  -- This also turns the clocks back, by as much as the church's own changes.
  update public.lumen_pro_time set used_seconds = target, exhausted_at = null, updated_at = now() where workspace_id = p_workspace and used_seconds > target;
  update public.lumen_trial_clocks set used_seconds = (clocks->>key)::bigint, exhausted_at = case when p_hours > 0 then null else exhausted_at end, updated_at = now() where clocks ? key;
  return public.lumen_pro_time_state(p_workspace);
end $$;

-- The checks read one line of lumen_pro_time. Point that line at the fullest
-- clock and leave the rest of each function as it is, whichever version of the
-- limits this project has.
do $$
declare f text; before text; after text;
begin
  foreach f in array array['lumen_pro_time_state(uuid)', 'lumen_pro_time_refusal(uuid,text,boolean,timestamptz)', 'lumen_listening_access(uuid,text,boolean,boolean)'] loop
    before := pg_get_functiondef(('public.' || f)::regprocedure);
    after := regexp_replace(before, 'from public\.lumen_pro_time where workspace_id = (p_workspace|workspace);', 'from public.lumen_pro_time_now(\1);');
    if after = before then
      if f like 'lumen_listening_access%' and before !~ 'public\.lumen_pro_time\M' then continue; end if;
      raise exception '% does not read lumen_pro_time as expected', f;
    end if;
    if after ~ 'from public\.lumen_pro_time where' then raise exception '% reads lumen_pro_time more than once', f; end if;
    execute after;
  end loop;
end $$;

-- What churches have used so far counts for their mailbox too. Their computers
-- follow at the next license check of an app that names them.
insert into public.lumen_trial_clocks(key, used_seconds, exhausted_at)
  select public.lumen_mailbox(u.email), max(t.used_seconds), min(t.exhausted_at)
  from public.lumen_pro_time t join public.lumen_workspaces w on w.id = t.workspace_id join auth.users u on u.id = w.owner_id
  where public.lumen_mailbox(u.email) is not null group by 1;
create trigger lumen_follow_pro_time after insert or update of used_seconds on public.lumen_pro_time
  for each row execute function public.lumen_follow_pro_time();

do $$ declare f text; begin
  foreach f in array array['lumen_mailbox(text)', 'lumen_trial_keys(uuid)', 'lumen_pro_time_now(uuid)', 'lumen_wind_clock(text,bigint,timestamptz)', 'lumen_follow_pro_time()',
    'lumen_link_computer(uuid,text,text)', 'lumen_computer_time(text)', 'lumen_give_pro_time(uuid,numeric)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
