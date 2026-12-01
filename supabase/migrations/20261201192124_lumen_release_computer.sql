-- Both operations lock the workspace first. Retry cannot revoke a new computer.
create or replace function public.lumen_release(p_device uuid, p_hash text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare workspace uuid;
begin
  select workspace_id into workspace from public.lumen_installations where id = p_device and secret_hash = p_hash;
  if not found then return false; end if;
  perform 1 from public.lumen_workspaces where id = workspace for update;
  update public.lumen_installations set revoked_at = coalesce(revoked_at, now()) where id = p_device and secret_hash = p_hash;
  return found;
end;
$$;
revoke all on function public.lumen_release(uuid,text) from public, anon, authenticated;
grant execute on function public.lumen_release(uuid,text) to service_role;

create or replace function public.lumen_activate(p_owner uuid, p_device uuid, p_hash text, p_label text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare w public.lumen_workspaces; d public.lumen_installations;
begin
  select * into w from public.lumen_workspaces where owner_id = p_owner for update;
  if not found then raise exception 'Create your church workspace first.'; end if;
  if w.license_status <> 'approved' or (w.valid_until is not null and w.valid_until <= now()) then
    raise exception 'Your workspace is waiting for license approval.';
  end if;
  select * into d from public.lumen_installations where workspace_id = w.id and revoked_at is null;
  if found and (d.id <> p_device or d.secret_hash <> p_hash) then
    raise exception 'This workspace is active on another computer. On that computer, open Settings > Workspace license and choose Sign out & release this computer. Then try again here.';
  end if;
  insert into public.lumen_installations(id, workspace_id, secret_hash, label)
    values (p_device, w.id, p_hash, p_label)
    on conflict (id) do update set renewed_at = now()
    where lumen_installations.workspace_id = w.id and lumen_installations.secret_hash = p_hash and lumen_installations.revoked_at is null;
  if not found then raise exception 'This computer activation was revoked. Contact Lumen.'; end if;
  return to_jsonb(w);
end $$;
revoke all on function public.lumen_activate(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.lumen_activate(uuid, uuid, text, text) to service_role;