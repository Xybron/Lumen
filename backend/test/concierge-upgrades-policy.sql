begin;
do $$
declare owner uuid:=gen_random_uuid(); workspace uuid:=gen_random_uuid(); device uuid:=gen_random_uuid(); first_id text; result jsonb;
begin
  if has_table_privilege('authenticated','public.lumen_upgrade_requests','INSERT')
    or has_table_privilege('anon','public.lumen_upgrade_requests','SELECT')
    or has_function_privilege('authenticated','public.lumen_upgrade_request(uuid,text,boolean)','EXECUTE')
    then raise exception 'Clients can access concierge administration'; end if;
  insert into auth.users(id,email,email_confirmed_at) values(owner,'concierge-fixture@example.invalid',now());
  insert into public.lumen_workspaces(id,owner_id,name) values(workspace,owner,'Temporary concierge check');
  perform public.lumen_activate(owner,device,repeat('a',64),'Temporary concierge check');
  if (public.lumen_upgrade_request(device,repeat('b',64),true)->>'status') is distinct from '403' then raise exception 'Bad proof accepted'; end if;
  if public.lumen_upgrade_request(device,repeat('a',64),false)->'request' <> 'null'::jsonb then raise exception 'Status check created a request'; end if;
  result:=public.lumen_upgrade_request(device,repeat('a',64),true);first_id:=result->'request'->>'id';
  if first_id is null or result->'request'->>'status'<>'pending' then raise exception 'Request not pending'; end if;
  if public.lumen_upgrade_request(device,repeat('a',64),true)->'request'->>'id' is distinct from first_id then raise exception 'Retry duplicated request'; end if;
  if (select plan from public.lumen_workspaces where id=workspace)<>'free' then raise exception 'Request granted Pro'; end if;
  if not exists(select 1 from public.lumen_upgrade_requests where id=first_id::uuid and owner_id=owner and account_email='concierge-fixture@example.invalid' and workspace_name='Temporary concierge check') then raise exception 'Account provenance missing'; end if;
  update public.lumen_workspaces set plan='pro' where id=workspace;
  if (select status from public.lumen_upgrade_requests where id=first_id::uuid)<>'fulfilled' then raise exception 'Manual upgrade did not close request'; end if;
  if public.lumen_upgrade_request(device,repeat('a',64),true)->>'alreadyPro'<>'true' then raise exception 'Pro workspace can request again'; end if;
  if (select count(*) from public.lumen_upgrade_requests where workspace_id=workspace)<>1 then raise exception 'Unexpected extra requests'; end if;
  update public.lumen_workspaces set plan='free' where id=workspace;
  update public.lumen_upgrade_requests set requested_at=now()-interval '2 minutes' where id=first_id::uuid;
  result:=public.lumen_upgrade_request(device,repeat('a',64),true);
  if result->'request'->>'id'=first_id then raise exception 'Later upgrade did not get its own request'; end if;
  update public.lumen_upgrade_requests set status='declined',reviewed_at=now() where workspace_id=workspace and status='pending';
  if public.lumen_upgrade_request(device,repeat('a',64),true)->>'status'<>'429' then raise exception 'Request throttling failed'; end if;
  update public.lumen_installations set revoked_at=now() where id=device;
  if public.lumen_upgrade_request(device,repeat('a',64),false)->>'status'<>'403' then raise exception 'Revoked station can read requests'; end if;
end $$;
rollback;
select 'Concierge authorization, explicit requests, idempotency, history, manual fulfillment and revocation passed; test data rolled back' as result;
