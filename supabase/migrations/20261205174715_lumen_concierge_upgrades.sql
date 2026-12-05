-- A request is a concierge review item, never a paid entitlement.
create table public.lumen_upgrade_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.lumen_workspaces(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  workspace_name text not null,
  account_email text not null,
  status text not null default 'pending' check (status in ('pending','fulfilled','declined')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create unique index lumen_upgrade_one_pending on public.lumen_upgrade_requests(workspace_id) where status='pending';
create index lumen_upgrade_workspace_history on public.lumen_upgrade_requests(workspace_id,requested_at desc);
create index lumen_upgrade_owner on public.lumen_upgrade_requests(owner_id);
alter table public.lumen_upgrade_requests enable row level security;
revoke all on public.lumen_upgrade_requests from public,anon,authenticated;
grant all on public.lumen_upgrade_requests to service_role;
comment on table public.lumen_upgrade_requests is 'Concierge Pro requests. Review pending rows, then change lumen_workspaces.plan to pro. Requests alone never enable Pro.';

-- Definer is needed only to snapshot the verified account email from auth.users.
-- The function is service-only and checks installation proof before reading it.
create function public.lumen_upgrade_request(p_device uuid,p_hash text,p_submit boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare workspace uuid; w public.lumen_workspaces; r public.lumen_upgrade_requests;
  email text; paid boolean; stamp timestamptz:=clock_timestamp();
begin
  select workspace_id into workspace from public.lumen_installations
    where id=p_device and secret_hash=p_hash and revoked_at is null;
  if workspace is null then return jsonb_build_object('status',403,'error','This computer activation is no longer valid. Sign in to continue.'); end if;
  select * into w from public.lumen_workspaces where id=workspace for update;
  if not exists(select 1 from public.lumen_installations where id=p_device and secret_hash=p_hash and revoked_at is null)
    or w.license_status<>'approved' or (w.valid_until is not null and w.valid_until<=stamp)
    then return jsonb_build_object('status',403,'error','Upgrade requests require an active workspace.'); end if;
  paid:=w.plan='pro' and (w.pro_expires_at is null or w.pro_expires_at>stamp);
  select * into r from public.lumen_upgrade_requests where workspace_id=workspace order by requested_at desc,id desc limit 1;
  if p_submit and not paid and (r.id is null or r.status<>'pending') then
    if r.requested_at>stamp-interval '1 minute' then return jsonb_build_object('status',429,'error','Please wait a minute before sending another request.'); end if;
    select u.email into email from auth.users u where u.id=w.owner_id and u.email_confirmed_at is not null;
    if email is null then return jsonb_build_object('status',403,'error','Confirm your account email before requesting an upgrade.'); end if;
    insert into public.lumen_upgrade_requests(workspace_id,owner_id,workspace_name,account_email)
      values(w.id,w.owner_id,w.name,email) returning * into r;
  end if;
  return jsonb_build_object('alreadyPro',paid,'request',case when r.id is null then null else
    jsonb_build_object('id',r.id,'status',r.status,'requestedAt',r.requested_at,'reviewedAt',r.reviewed_at) end);
end $$;
revoke all on function public.lumen_upgrade_request(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.lumen_upgrade_request(uuid,text,boolean) to service_role;

create function public.lumen_fulfil_upgrade_requests() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.plan='pro' and (new.pro_expires_at is null or new.pro_expires_at>now()) then
    update public.lumen_upgrade_requests set status='fulfilled',reviewed_at=now()
      where workspace_id=new.id and status='pending';
  end if;
  return new;
end $$;
revoke all on function public.lumen_fulfil_upgrade_requests() from public,anon,authenticated;
grant execute on function public.lumen_fulfil_upgrade_requests() to service_role;
create trigger lumen_fulfil_upgrade after update of plan,pro_expires_at on public.lumen_workspaces
  for each row execute function public.lumen_fulfil_upgrade_requests();
