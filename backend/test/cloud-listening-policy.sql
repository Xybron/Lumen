-- Hosted integration test. Every fixture and counter change is rolled back.
begin;
do $$
declare
  owner uuid := gen_random_uuid();
  workspace uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  result jsonb;
begin
  if has_function_privilege('anon','public.lumen_listening_access(uuid,text,boolean,boolean)','EXECUTE')
     or has_function_privilege('authenticated','public.lumen_listening_access(uuid,text,boolean,boolean)','EXECUTE')
     or has_function_privilege('anon','public.lumen_listening_key()','EXECUTE')
     or has_function_privilege('authenticated','public.lumen_listening_key()','EXECUTE')
     or has_table_privilege('authenticated','public.lumen_listening_limits','SELECT')
     then raise exception 'Cloud service is exposed to client roles'; end if;
  insert into auth.users(id) values(owner);
  insert into public.lumen_workspaces(id,owner_id,name,license_status,plan) values(workspace,owner,'Temporary listening regression','approved','pro');
  insert into public.lumen_installations(id,workspace_id,secret_hash,label) values(device,workspace,repeat('a',64),'Temporary regression');
  result := public.lumen_listening_access(device,repeat('a',64),false);
  if result->>'available' <> 'true' or exists(select 1 from public.lumen_listening_limits where workspace_id=workspace) then raise exception 'Readiness incurred a start'; end if;
  result := public.lumen_listening_access(device,repeat('a',64),true);
  if result->>'available' <> 'true' then raise exception 'Activated installation cannot start'; end if;
  if (public.lumen_listening_access(device,repeat('a',64),true)->>'status') <> '429' then raise exception 'Cooldown failed'; end if;
  if (public.lumen_listening_access(device,repeat('b',64),true)->>'status') <> '403' then raise exception 'Invalid proof accepted'; end if;
  update public.lumen_listening_limits set hour_starts=30,last_started_at=now()-interval '1 minute' where workspace_id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),true)->>'status') <> '429' then raise exception 'Hourly cap failed'; end if;
  update public.lumen_listening_limits set hour_started_at=now()-interval '2 hours',day_starts=120 where workspace_id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),true)->>'status') <> '429' then raise exception 'Daily cap failed'; end if;
  update public.lumen_listening_limits set day_started_at=now()-interval '2 days' where workspace_id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),true)->>'available') <> 'true' then raise exception 'Counter reset failed'; end if;
  update public.lumen_workspaces set license_status='suspended' where id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),false)->>'status') <> '403' then raise exception 'Suspension ignored'; end if;
  update public.lumen_workspaces set license_status='pending' where id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),false)->>'status') <> '403' then raise exception 'Approval bypassed'; end if;
  update public.lumen_workspaces set license_status='approved',valid_until=now()-interval '1 minute' where id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),false)->>'status') <> '403' then raise exception 'Expiry ignored'; end if;
  update public.lumen_workspaces set valid_until=null where id=workspace;
  update public.lumen_installations set revoked_at=now() where id=device;
  if (public.lumen_listening_access(device,repeat('a',64),false)->>'status') <> '403' then raise exception 'Revocation ignored'; end if;
end;
$$;
rollback;
select 'Cloud entitlement, client permissions, cooldown, quotas and counter reset passed; fixtures rolled back' as result;
