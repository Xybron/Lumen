-- Hosted integration test. Every fixture and counter change is rolled back.
begin;
do $$
declare
  owner uuid := gen_random_uuid();
  workspace uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  result jsonb;
begin
  if has_function_privilege('anon','public.lumen_authoring_access(uuid,text,integer)','EXECUTE')
     or has_function_privilege('authenticated','public.lumen_authoring_access(uuid,text,integer)','EXECUTE')
     or has_function_privilege('anon','public.lumen_authoring_key()','EXECUTE')
     or has_function_privilege('authenticated','public.lumen_authoring_key()','EXECUTE')
     or has_table_privilege('authenticated','public.lumen_authoring_limits','SELECT')
     then raise exception 'Cloud service is exposed to client roles'; end if;
  insert into auth.users(id) values(owner);
  insert into public.lumen_workspaces(id,owner_id,name,license_status,plan) values(workspace,owner,'Temporary authoring regression','approved','pro');
  insert into public.lumen_installations(id,workspace_id,secret_hash,label) values(device,workspace,repeat('a',64),'Temporary regression');
  result := public.lumen_authoring_access(device,repeat('a',64),0);
  if result->>'available' is distinct from 'true' or exists(select 1 from public.lumen_authoring_limits where workspace_id=workspace) then raise exception 'Readiness incurred a start'; end if;
  if (public.lumen_authoring_access(device,repeat('a',64),-1)->>'status') is distinct from '400' then raise exception 'Negative cost accepted'; end if;
  result := public.lumen_authoring_access(device,repeat('a',64),8);
  if result->>'available' is distinct from 'true' then raise exception 'Activated installation cannot start'; end if;
  if (public.lumen_authoring_access(device,repeat('a',64),1)->>'available') is distinct from 'true' then raise exception 'Consecutive actions blocked'; end if;
  if (select hour_units from public.lumen_authoring_limits where workspace_id=workspace) <> 9 then raise exception 'Weighted usage not counted'; end if;
  if (public.lumen_authoring_access(device,repeat('b',64),1)->>'status') is distinct from '403' then raise exception 'Invalid proof accepted'; end if;
  update public.lumen_authoring_limits set hour_units=60,last_started_at=now()-interval '1 minute' where workspace_id=workspace;
  if (public.lumen_authoring_access(device,repeat('a',64),1)->>'status') is distinct from '429' then raise exception 'Hourly cap failed'; end if;
  update public.lumen_authoring_limits set hour_started_at=now()-interval '2 hours',day_units=240 where workspace_id=workspace;
  if (public.lumen_authoring_access(device,repeat('a',64),1)->>'status') is distinct from '429' then raise exception 'Daily cap failed'; end if;
  update public.lumen_authoring_limits set day_started_at=now()-interval '2 days' where workspace_id=workspace;
  if (public.lumen_authoring_access(device,repeat('a',64),1)->>'available') is distinct from 'true' then raise exception 'Counter reset failed'; end if;
  update public.lumen_workspaces set license_status='suspended' where id=workspace;
  if (public.lumen_authoring_access(device,repeat('a',64),0)->>'status') is distinct from '403' then raise exception 'Suspension ignored'; end if;
  update public.lumen_workspaces set license_status='pending' where id=workspace;
  if (public.lumen_authoring_access(device,repeat('a',64),0)->>'status') is distinct from '403' then raise exception 'Approval bypassed'; end if;
  update public.lumen_workspaces set license_status='approved',valid_until=now()-interval '1 minute' where id=workspace;
  if (public.lumen_authoring_access(device,repeat('a',64),0)->>'status') is distinct from '403' then raise exception 'Expiry ignored'; end if;
  update public.lumen_workspaces set valid_until=null where id=workspace;
  update public.lumen_installations set revoked_at=now() where id=device;
  if (public.lumen_authoring_access(device,repeat('a',64),0)->>'status') is distinct from '403' then raise exception 'Revocation ignored'; end if;
end;
$$;
rollback;
select 'Cloud entitlement, client permissions, consecutive actions, quotas and counter reset passed; fixtures rolled back' as result;
