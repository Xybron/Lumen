-- Stand-ins for a throwaway local Postgres only: Supabase roles, a minimal
-- auth.users and Vault, and recording stubs for pg_net and pg_cron. Apply this
-- before the migrations, then run operator-alerts.sql. Never run on a real project.
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
-- Supabase grants new public objects to every API role; migrations must revoke.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema vault;
create table vault.decrypted_secrets (name text primary key, decrypted_secret text);
grant usage on schema auth, vault to service_role;

create schema net;
create table net.calls (id bigint generated always as identity, url text, headers jsonb, body jsonb, timeout_milliseconds integer, at timestamptz default clock_timestamp());
-- Set net.fail to make the stub raise, as an unreachable pg_net would.
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds integer default 5000)
returns bigint language plpgsql as $$
declare id bigint;
begin
  if current_setting('net.fail', true) = 'yes' then raise exception 'pg_net unavailable'; end if;
  insert into net.calls(url, headers, body, timeout_milliseconds) values (url, headers, body, timeout_milliseconds) returning calls.id into id;
  return id;
end $$;

create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
  insert into cron.job values (job_name, schedule, command) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command;
  select 1::bigint;
$$;
