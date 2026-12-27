-- One trial per mailbox and computer. Run only on a throwaway local Postgres
-- with the migrations applied (see supabase/README.md). Rolled back at the end.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
create function pg_temp.id(p text, n int) returns uuid language sql as $$ select (p || '0000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
-- A church and its active computer, as the app sets them up.
create function pg_temp.church(n int, email text, computer text) returns uuid language plpgsql as $$ begin
  insert into auth.users values (pg_temp.id('7', n), email, now());
  insert into public.lumen_workspaces(id, owner_id, name) values (pg_temp.id('8', n), pg_temp.id('7', n), 'Trial church ' || n);
  perform public.lumen_activate(pg_temp.id('7', n), pg_temp.id('9', n), repeat('a', 64), 'Computer');
  perform public.lumen_link_computer(pg_temp.id('9', n), repeat('a', 64), computer);
  return pg_temp.id('8', n);
end $$;
create function pg_temp.left_h(n int) returns numeric language sql as $$ select ((s->>'allowanceSeconds')::numeric - (s->>'usedSeconds')::numeric) / 3600 from public.lumen_pro_time_state(pg_temp.id('8', n)) s $$;
create function pg_temp.use(n int, hours numeric) returns void language sql as $$ select public.lumen_charge_pro_time(pg_temp.id('8', n), (hours * 3600)::bigint, now()) $$;
-- The same person moves to another computer.
create function pg_temp.move(n int, device int, computer text) returns void language plpgsql as $$ begin
  update public.lumen_installations set revoked_at = now() where workspace_id = pg_temp.id('8', n) and revoked_at is null;
  perform public.lumen_activate(pg_temp.id('7', n), pg_temp.id('9', device), repeat('a', 64), 'Computer');
  perform public.lumen_link_computer(pg_temp.id('9', device), repeat('a', 64), computer);
end $$;
\set pc '''1111111111111111111111111111111111111111111111111111111111111111'''
\set mac '''2222222222222222222222222222222222222222222222222222222222222222'''
\set fresh '''3333333333333333333333333333333333333333333333333333333333333333'''

select pg_temp.church(1, 'media@church.test', :pc);
select pg_temp.ok(pg_temp.left_h(1) = 24, 'a new church on a new computer has 24 hours');
select pg_temp.use(1, 10);
select pg_temp.ok(pg_temp.left_h(1) = 14, 'ten hours used leave 14');
select pg_temp.church(2, 'second@church.test', :pc);
select pg_temp.ok(pg_temp.left_h(2) = 14, 'a second account on that computer has the 14 that are left');
select pg_temp.use(2, 4);
select pg_temp.ok(pg_temp.left_h(1) = 10 and pg_temp.left_h(2) = 10, 'its four hours count for the computer: both have 10');
select pg_temp.move(2, 12, :fresh);
select pg_temp.ok(pg_temp.left_h(2) = 20, 'on a fresh computer the second account has 20');
select pg_temp.ok(pg_temp.left_h(1) = 10, 'and the first computer keeps its 10');
select pg_temp.ok((lumen_computer_time(:pc)->>'remainingSeconds')::int = 36000, 'the sign-up screen can say 10 hours');
select pg_temp.ok((lumen_computer_time(repeat('f',64))->>'remainingSeconds')::int = 86400, 'and 24 for a computer nobody has used');

-- One mailbox, many spellings.
select pg_temp.ok(lumen_mailbox('Grace.Church+two@GoogleMail.com') = lumen_mailbox('gracechurch@gmail.com'), 'Gmail dots, tags and googlemail are one mailbox');
select pg_temp.ok(lumen_mailbox('a.b+x@church.test') = lumen_mailbox('a.b@church.test') and lumen_mailbox('a.b@church.test') <> lumen_mailbox('ab@church.test'), 'elsewhere only the tag is dropped');
select pg_temp.ok(lumen_mailbox('gracechurch@gmail.com') !~ 'grace' and lumen_mailbox('') is null, 'only a hash is kept');
select pg_temp.church(3, 'farm@gmail.com', repeat('4',64)); select pg_temp.use(3, 24);
select pg_temp.church(4, 'f.arm+2@gmail.com', repeat('5',64));
select pg_temp.ok(pg_temp.left_h(4) = 0, 'another spelling on another computer is not another trial');
select pg_temp.ok(lumen_listening_access(pg_temp.id('9',4), repeat('a',64), true)->>'status' = '402', 'Cloud listening says so');
select pg_temp.ok(lumen_authoring_access(pg_temp.id('9',4), repeat('a',64), 1)->>'status' = '402', 'and so does AI writing');
-- A deleted account does not bring its trial back.
delete from lumen_installations where workspace_id = pg_temp.id('8',3); delete from lumen_workspaces where id = pg_temp.id('8',3); delete from auth.users where id = pg_temp.id('7',3);
select pg_temp.church(5, 'farm@gmail.com', repeat('6',64));
select pg_temp.ok(pg_temp.left_h(5) = 0, 'signing up again after deleting the account is not a new trial');

-- A used-up computer: signing up works, the core works, Pro works.
select pg_temp.church(6, 'six@church.test', :mac); select pg_temp.use(6, 24);
select pg_temp.church(7, 'seven@church.test', :mac);
select pg_temp.ok((select license_status from lumen_workspaces where id = pg_temp.id('8',7)) = 'approved', 'a church can always sign up and activate');
select pg_temp.ok((lumen_pro_time_state(pg_temp.id('8',7))->>'graceUntil') is not null, 'the computer''s grace period is told');
update lumen_workspaces set plan = 'pro' where id = pg_temp.id('8',7);
select pg_temp.ok(lumen_listening_access(pg_temp.id('9',7), repeat('a',64), true)->>'available' = 'true', 'Pro is not affected by the computer');
update lumen_workspaces set plan = 'free' where id = pg_temp.id('8',7);
-- The owner gives time to a real church on a second-hand computer.
select lumen_give_pro_time(pg_temp.id('8',7), 5);
select pg_temp.ok(pg_temp.left_h(7) = 5, 'five hours given are five hours left');
select lumen_give_pro_time(pg_temp.id('8',7), 2);
select pg_temp.ok(pg_temp.left_h(7) = 5, 'giving less than is left takes nothing away');
select pg_temp.use(1, 14); select lumen_give_pro_time(pg_temp.id('8',1), 6);
select pg_temp.ok(pg_temp.left_h(1) = 6, 'giving time works when the church''s own clock is full too');
update lumen_pro_time set used_seconds = used_seconds - 3600 where workspace_id = pg_temp.id('8',1);
select pg_temp.ok(pg_temp.left_h(1) = 7, 'an edit in the Table Editor still gives time back');

-- A failed AI job gives its minute back everywhere.
select pg_temp.church(8, 'eight@church.test', repeat('7',64));
select lumen_authoring_access(pg_temp.id('9',8), repeat('a',64), 1);
select pg_temp.ok(round(pg_temp.left_h(8) * 60, 6) = 1439, 'a quick AI job uses a minute');
select lumen_authoring_refund(p_device:=pg_temp.id('9',8), p_hash:=repeat('a',64), p_cost:=1);
select pg_temp.ok(pg_temp.left_h(8) = 24 and (lumen_computer_time(repeat('7',64))->>'remainingSeconds')::int = 86400, 'a failed one gives it back');

-- Which computer it is cannot be changed later, or named by a stranger.
select lumen_link_computer(pg_temp.id('9',7), repeat('a',64), repeat('8',64));
select pg_temp.ok((select computer from lumen_installations where id = pg_temp.id('9',7)) = :mac, 'the first computer named stays');
-- An activation from before this counts its use so far, but not its Pro use.
insert into auth.users values (pg_temp.id('7',9), 'nine@church.test', now());
insert into lumen_workspaces(id, owner_id, name) values (pg_temp.id('8',9), pg_temp.id('7',9), 'Trial church 9');
select lumen_activate(pg_temp.id('7',9), pg_temp.id('9',9), repeat('a',64), 'Old app');
select pg_temp.use(9, 3);
insert into lumen_usage_reports(installation_id, pro_seconds) values (pg_temp.id('9',9), 90000);
select lumen_link_computer(pg_temp.id('9',9), repeat('b',64), repeat('9',64));
select pg_temp.ok((select computer from lumen_installations where id = pg_temp.id('9',9)) is null, 'a wrong secret names nothing');
select lumen_link_computer(pg_temp.id('9',9), repeat('a',64), 'not a hash');
select lumen_link_computer(pg_temp.id('9',9), repeat('a',64), repeat('9',64));
select pg_temp.ok((lumen_computer_time(repeat('9',64))->>'remainingSeconds')::int = 21 * 3600, 'an updated app brings its free hours to the computer');
select lumen_link_computer(pg_temp.id('9',9), repeat('a',64), repeat('9',64));
select pg_temp.ok((lumen_computer_time(repeat('9',64))->>'remainingSeconds')::int = 21 * 3600, 'once');

-- What the functions run as can do all of it; what the public key runs as, nothing.
set role service_role;
select lumen_charge_pro_time(pg_temp.id('8',8), 60, now());
select pg_temp.ok((lumen_pro_time_state(pg_temp.id('8',8))->>'usedSeconds')::int = 60, 'the service role can count');
select pg_temp.ok(not has_table_privilege('anon','public.lumen_trial_clocks','select') and not has_function_privilege('anon','public.lumen_give_pro_time(uuid,numeric)','execute')
  and not has_function_privilege('authenticated','public.lumen_trial_keys(uuid)','execute') and not has_function_privilege('anon','public.lumen_computer_time(text)','execute'), 'clients cannot read or change clocks');
reset role;
rollback;
