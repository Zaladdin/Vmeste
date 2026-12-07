-- LOCAL DISPOSABLE DATABASE ONLY. This file creates an auth stub; never run it
-- in a real Supabase project. Example (existing postgres:16 image):
-- docker run -d --name vmeste-people-db-test --network none \
--   --tmpfs /var/lib/postgresql/data:rw,size=256m \
--   -e POSTGRES_DB=vmeste_people_test -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
-- docker cp supabase vmeste-people-db-test:/tmp/supabase
-- docker exec vmeste-people-db-test psql -U postgres -d vmeste_people_test \
--   -v ON_ERROR_STOP=1 -f /tmp/supabase/tests/people_sync.sql
-- docker rm -f vmeste-people-db-test
\set ON_ERROR_STOP on
do $$ begin
  if current_database()<>'vmeste_people_test' then
    raise exception 'This fixture requires disposable database vmeste_people_test';
  end if;
end $$;
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
$$;
grant usage on schema auth to anon,authenticated;
grant execute on function auth.uid() to anon,authenticated;
\ir ../migrations/202612070001_people_sync.sql

begin;
create function pg_temp.assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Assertion failed: %',label; end if; end;
$$;
create function pg_temp.expect_error(command text,expected text) returns void language plpgsql as $$
begin
  execute command;
  raise exception 'Expected error % but statement succeeded',expected;
exception when others then
  if sqlerrm<>expected and sqlstate<>expected then raise; end if;
end;
$$;
grant execute on function pg_temp.assert(boolean,text), pg_temp.expect_error(text,text) to authenticated, anon;

insert into auth.users(id) values
  ('11111111-1111-1111-1111-111111111111'),
  ('22222222-2222-2222-2222-222222222222');

set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',true);
select pg_temp.assert(public.get_synced_people() is null, 'empty before first push');
select pg_temp.expect_error($$select public.push_synced_people('{"version":1,"people":[]}',1)$$,'SYNC_CONFLICT');
select pg_temp.expect_error($$select public.push_synced_people('{"version":2,"people":[]}',0)$$,'SYNC_INVALID_PEOPLE');
select pg_temp.expect_error($$select public.push_synced_people('{"version":1}',0)$$,'SYNC_INVALID_PEOPLE');
select pg_temp.assert((public.push_synced_people('{"version":1,"people":[{"id":"a"}]}',0)->>'revision')::int = 1, 'first push');
select pg_temp.assert((public.push_synced_people('{"version":1,"people":[{"id":"b"}]}',1)->>'revision')::int = 2, 'second push');
select pg_temp.expect_error($$select public.push_synced_people('{"version":1,"people":[]}',1)$$,'SYNC_CONFLICT');
select pg_temp.assert(public.get_synced_people()->'data'->'people'->0->>'id' = 'b', 'reads own latest');
select pg_temp.expect_error($$insert into public.synced_people(user_id,data,revision) values ('11111111-1111-1111-1111-111111111111','{"version":1,"people":[]}',9)$$,'42501');

-- Another account sees nothing of the first one.
select set_config('request.jwt.claim.sub','22222222-2222-2222-2222-222222222222',true);
select pg_temp.assert(public.get_synced_people() is null, 'other account isolated');
select pg_temp.assert((select count(*) from public.synced_people) = 0, 'RLS hides other rows');

-- Anonymous callers cannot call the functions at all.
reset role;
set local role anon;
select pg_temp.expect_error($$select public.get_synced_people()$$,'42501');
reset role;
rollback;
\echo 'people_sync.sql: all assertions passed'
