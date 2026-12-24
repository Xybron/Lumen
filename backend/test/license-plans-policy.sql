-- Real database authorization checks, with every test row rolled back.
begin;
do $$
declare owner uuid := gen_random_uuid(); workspace uuid := gen_random_uuid(); device uuid := gen_random_uuid(); w public.lumen_workspaces;
begin
  if has_table_privilege('authenticated','public.lumen_workspaces','UPDATE')
    or has_table_privilege('anon','public.lumen_workspaces','INSERT')
    or has_table_privilege('authenticated','public.lumen_plan_events','SELECT')
    or has_function_privilege('authenticated','public.lumen_record_plan_change()','EXECUTE')
    or has_function_privilege('anon','public.lumen_listening_access(uuid,text,boolean,boolean)','EXECUTE')
    or has_function_privilege('authenticated','public.lumen_authoring_access(uuid,text,integer)','EXECUTE')
    then raise exception 'Plan authority is exposed to clients'; end if;
  insert into auth.users(id) values(owner);
  insert into public.lumen_workspaces(id,owner_id,name) values(workspace,owner,'Temporary plan regression') returning * into w;
  if w.plan <> 'free' or w.license_status <> 'approved' then raise exception 'New workspace is not active Free'; end if;
  perform public.lumen_activate(owner,device,repeat('a',64),'Temporary plan regression');
  -- Free pays with Pro time; with none left, paid services are locked.
  perform public.lumen_charge_pro_time(workspace, 40000000, now() - interval '1 day');
  if (public.lumen_listening_access(device,repeat('a',64),false)->>'status') is distinct from '402'
    or (public.lumen_listening_access(device,repeat('a',64),true)->>'status') is distinct from '402'
    or (public.lumen_authoring_access(device,repeat('a',64),8)->>'status') is distinct from '402'
    then raise exception 'Free can reach paid services'; end if;
  if exists(select 1 from public.lumen_authoring_limits where workspace_id=workspace)
    or exists(select 1 from public.lumen_listening_limits where workspace_id=workspace)
    then raise exception 'Free denial consumed a quota'; end if;
  update public.lumen_workspaces set plan='pro',pro_expires_at=now()+interval '1 day' where id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),false)->>'available') is distinct from 'true'
    or (public.lumen_authoring_access(device,repeat('a',64),0)->>'available') is distinct from 'true'
    then raise exception 'Pro upgrade did not unlock services'; end if;
  update public.lumen_workspaces set pro_expires_at=now()-interval '1 second' where id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),true)->>'status') is distinct from '402'
    or (public.lumen_authoring_access(device,repeat('a',64),1)->>'status') is distinct from '402'
    then raise exception 'Expired Pro reached paid services'; end if;
  perform public.lumen_activate(owner,device,repeat('a',64),'Temporary plan regression');
  update public.lumen_workspaces set pro_expires_at=null where id=workspace;
  if (public.lumen_authoring_access(device,repeat('a',64),0)->>'available') is distinct from 'true' then raise exception 'Open-ended Pro rejected'; end if;
  update public.lumen_workspaces set plan='free' where id=workspace;
  if (public.lumen_listening_access(device,repeat('a',64),false)->>'status') is distinct from '402' then raise exception 'Downgrade ignored'; end if;
  if (select count(*) from public.lumen_plan_events where workspace_id=workspace) <> 5 then raise exception 'Plan audit is incomplete'; end if;
end $$;
rollback;
select 'Free defaults, Pro grants, expiry, downgrade, audit history and client permissions passed; test data rolled back' as result;
