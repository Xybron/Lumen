-- Pro time, free budget and Pro fair use. Run only on a throwaway local
-- Postgres with the migrations applied (see supabase/README.md): it changes the
-- shared settings row and monthly totals. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
-- Two free churches and their computers. Secret hash = sha256 of a test secret.
insert into auth.users values ('00000000-0000-4000-8000-0000000000a1','a@example.test',now()),('00000000-0000-4000-8000-0000000000b1','b@example.test',now());
insert into public.lumen_workspaces(id,owner_id,name) values ('10000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-0000000000a1','Church A'),('10000000-0000-4000-8000-00000000000b','00000000-0000-4000-8000-0000000000b1','Church B');
insert into public.lumen_installations(id,workspace_id,secret_hash,label,created_at) values
 ('20000000-0000-4000-8000-00000000000a','10000000-0000-4000-8000-00000000000a',repeat('a',64),'Mac A',now()-interval '30 days'),
 ('20000000-0000-4000-8000-00000000000b','10000000-0000-4000-8000-00000000000b',repeat('b',64),'Mac B',now()-interval '30 days');
set role service_role;
\set A '''20000000-0000-4000-8000-00000000000a'''
\set WA '''10000000-0000-4000-8000-00000000000a'''
select pg_temp.ok((lumen_pro_time_state(:WA)->>'allowanceSeconds')::int=86400 and (lumen_pro_time_state(:WA)->>'usedSeconds')::int=0, 'new free church has 24 h');
select pg_temp.ok((lumen_listening_access(:A,repeat('a',64),true))->>'available'='true', 'free church with time can start Cloud listening');
select pg_temp.ok(lumen_listening_access(:A,repeat('x',64),false)->>'status'='403', 'wrong secret refused');
select pg_temp.ok(lumen_report_usage(:A,repeat('a',64),600,600), 'report accepted');
select pg_temp.ok((lumen_pro_time_state(:WA)->>'usedSeconds')::int=600, '10 minutes counted');
select lumen_report_usage(:A,repeat('a',64),600,600);
select pg_temp.ok((lumen_pro_time_state(:WA)->>'usedSeconds')::int=600, 'repeated report adds nothing');
select lumen_report_usage(:A,repeat('a',64),500,500);
select pg_temp.ok((lumen_pro_time_state(:WA)->>'usedSeconds')::int=600, 'lower counter adds nothing');
-- Only time that has passed can count: last report was just now.
select lumen_report_usage(:A,repeat('a',64),600+86400,600);
select pg_temp.ok((lumen_pro_time_state(:WA)->>'usedSeconds')::int between 600 and 600+310, 'jump larger than elapsed time is clamped');
select pg_temp.ok(not lumen_report_usage(:A,repeat('a',64),-1,0), 'negative counter rejected');
-- AI: a recap costs 5 minutes, a quick tidy 1, a failed job is refunded.
reset role; update public.lumen_pro_time set used_seconds=600 where workspace_id=:WA; set role service_role;
select pg_temp.ok(lumen_authoring_access(:A,repeat('a',64),8)->>'available'='true', 'recap allowed');
select pg_temp.ok((lumen_pro_time_state(:WA)->>'usedSeconds')::int=900, 'recap used 5 minutes');
select lumen_authoring_access(:A,repeat('a',64),1);
select pg_temp.ok((lumen_pro_time_state(:WA)->>'usedSeconds')::int=960, 'tidy used 1 minute');
select lumen_authoring_refund(:A,repeat('a',64),8);
select pg_temp.ok((lumen_pro_time_state(:WA)->>'usedSeconds')::int=660, 'failed recap refunded');
select pg_temp.ok((select ai_jobs from lumen_usage_months where workspace_id=:WA and plan='free')=1, 'refund also removes the job from the budget');
-- Running out: new starts lock, a running session may reconnect during grace.
reset role; update public.lumen_pro_time set used_seconds=86400-60 where workspace_id=:WA; update public.lumen_usage_reports set reported_at=now()-interval '1 hour'; set role service_role;
select lumen_report_usage(:A,repeat('a',64),(select pro_seconds from lumen_usage_reports where installation_id=:A)+120,600);
select pg_temp.ok((select exhausted_at is not null from lumen_pro_time where workspace_id=:WA), 'exhaustion time recorded');
select pg_temp.ok((lumen_pro_time_state(:WA)->>'graceUntil') is not null, 'licence carries the grace end');
-- The server decides from recent tokens, not from the app's flag.
reset role; update public.lumen_listening_grants set granted_at=granted_at-interval '4 hours'; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),true,true)->>'status'='402', 'no new Cloud listening at zero');
reset role; update public.lumen_listening_grants set granted_at=granted_at+interval '4 hours'; set role service_role;
reset role; update public.lumen_listening_limits set last_started_at=now()-interval '1 minute'; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),true)->>'available'='true', 'running session may reconnect in grace');
select pg_temp.ok(lumen_authoring_access(:A,repeat('a',64),1)->>'status'='402', 'no AI at zero');
reset role; update public.lumen_pro_time set exhausted_at=now()-interval '4 hours' where workspace_id=:WA; update public.lumen_listening_limits set last_started_at=now()-interval '1 minute'; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),true,true)->>'status'='402', 'grace ends after 3 hours');
-- Giving time back (admin) unlocks again.
reset role; update public.lumen_pro_time set used_seconds=0 where workspace_id=:WA; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),false)->>'available'='true', 'time given back unlocks');
-- Budget: Church B has used $50.40 of Cloud listening this month. (Each
-- church's own part is tested in supabase/tests/abuse-limits.sql.)
reset role; update lumen_pro_time_settings set free_workspace_monthly_usd=1000; insert into lumen_usage_months(workspace_id,month,plan,cloud_listen_seconds) values('10000000-0000-4000-8000-00000000000b',lumen_usage_month(now()),'free',112*3600); set role service_role;
select pg_temp.ok((lumen_pro_time_state(:WA)->>'cloudPaused')::boolean, 'licence says cloud paused');
reset role; update public.lumen_listening_grants set granted_at=granted_at-interval '4 hours'; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),false,true)->>'status'='429', 'budget pauses new Cloud listening');
select lumen_listening_access(:A,repeat('a',64),false)->>'error' as paused_message \gset
\echo :paused_message
reset role; update public.lumen_listening_grants set granted_at=granted_at+interval '4 hours'; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),false)->>'available'='true', 'budget never cuts a running session');
select pg_temp.ok(lumen_authoring_access(:A,repeat('a',64),1)->>'status'='429', 'budget pauses AI on Free');
-- Pro: no meter, a monthly Cloud listening fair-use limit.
reset role; update lumen_workspaces set plan='pro' where id=:WA; set role service_role;
select pg_temp.ok(lumen_authoring_access(:A,repeat('a',64),1)->>'available'='true', 'Pro ignores the free budget');
select pg_temp.ok(lumen_pro_time_state(:WA) ? 'cloudListenLimitSeconds', 'Pro licence carries fair use');
-- Use counts only as far as issued tokens allow, so give it 14 starts.
reset role; update public.lumen_usage_reports set reported_at=now()-interval '5 days';
insert into public.lumen_listening_grants(workspace_id,installation_id,plan,granted_at) select :WA,:A,'pro',now()-n*interval '8 hours' from generate_series(1,14) n; set role service_role;
select lumen_report_usage(:A,repeat('a',64),pro_seconds+40*3600,cloud_listen_seconds+40*3600) from lumen_usage_reports where installation_id=:A;
select pg_temp.ok((lumen_pro_time_state(:WA)->>'cloudListenSeconds')::int=40*3600, 'Pro Cloud listening counted');
reset role; update public.lumen_listening_limits set last_started_at=now()-interval '1 minute'; set role service_role;
reset role; update public.lumen_listening_grants set granted_at=granted_at-interval '4 hours'; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),true,true)->>'status'='429', 'Pro fair-use limit stops new starts');
select lumen_listening_access(:A,repeat('a',64),true)->>'error' as fair_message \gset
\echo :fair_message
reset role; update public.lumen_listening_grants set granted_at=granted_at+interval '4 hours'; set role service_role;
select pg_temp.ok(lumen_listening_access(:A,repeat('a',64),false)->>'available'='true', 'fair use never cuts a running session');
select pg_temp.ok((select pro_seconds from lumen_usage_months where workspace_id=:WA and plan='pro')=40*3600, 'Pro usage kept apart from free usage');
reset role;
select pg_temp.ok((select count(*) from lumen_usage_this_month)=3, 'owner overview lists usage');
set role anon;
do $$ begin perform public.lumen_pro_time_state('10000000-0000-4000-8000-00000000000a'); raise exception 'FAIL: anon could call'; exception when insufficient_privilege then raise notice 'ok  anon cannot read Pro time'; end $$;
reset role;
select workspace, usage_plan, pro_hours, cloud_listen_hours, ai_jobs, estimated_usd from lumen_usage_this_month order by 1,2;
rollback;
