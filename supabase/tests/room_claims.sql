-- LOCAL DISPOSABLE DATABASE ONLY. This file creates an auth stub; never run it
-- in a real Supabase project. Example (existing postgres:16 image):
-- docker run -d --name vmeste-claims-db-test --network none \
--   --tmpfs /var/lib/postgresql/data:rw,size=256m \
--   -e POSTGRES_DB=vmeste_claims_test -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
-- docker cp supabase vmeste-claims-db-test:/tmp/supabase
-- docker exec vmeste-claims-db-test psql -U postgres -d vmeste_claims_test \
--   -v ON_ERROR_STOP=1 -f /tmp/supabase/tests/room_claims.sql
-- docker rm -f vmeste-claims-db-test
\set ON_ERROR_STOP on
do $$ begin
  if current_database()<>'vmeste_claims_test' then
    raise exception 'This fixture requires disposable database vmeste_claims_test';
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
\ir ../migrations/202610280003_trip_rooms.sql
\ir ../migrations/202611270001_room_member_names.sql
\ir ../migrations/202612070002_room_claims.sql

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

insert into auth.users(id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333');
select '{"id":"trip-a","title":"Shared test trip","destination":"Baku","startDate":"2027-05-10","endDate":"2027-05-12","timeZone":"Asia/Baku","members":[{"id":"person-a","name":"Alex Example"},{"id":"person-b","name":"Elena Example"}],"events":[]}' as trip \gset

set local role authenticated;
-- Owner creates the room; B and C join with the code.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.create_trip_room(:'trip'::jsonb) as created \gset
select (:'created'::jsonb->'room'->>'id') as room_id,(:'created'::jsonb->>'invite_code') as code \gset
select pg_temp.assert(public.read_trip_room(:'room_id')->'claims'='[]'::jsonb,'no claims at start');
select pg_temp.expect_error(format('select public.claim_trip_room_person(%L,''person-a'')',:'room_id'),'ROOM_FORBIDDEN');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.join_trip_room(:'code');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.join_trip_room(:'code');

-- Claims: only plan people; a member sees only their own claim.
select pg_temp.expect_error(format('select public.claim_trip_room_person(%L,''nobody'')',:'room_id'),'ROOM_LINK_CONFLICT');
select pg_temp.assert(jsonb_array_length(public.claim_trip_room_person(:'room_id','person-b')->'claims')=1,'C claims person-b');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.claim_trip_room_person(:'room_id','person-b') as b_claim \gset
select pg_temp.assert(jsonb_array_length(:'b_claim'::jsonb->'claims')=1,'B sees only own claim');
select pg_temp.assert(:'b_claim'::jsonb->'claims'->0->>'user_id'='22222222-2222-4222-8222-222222222222','own claim is B');
select pg_temp.assert((select count(*)=0 from public.trip_room_claims),'RLS hides claims table');
select pg_temp.expect_error(format('select public.resolve_trip_room_claim(%L,''22222222-2222-4222-8222-222222222222'',true,%s)',:'room_id',(:'b_claim'::jsonb->>'revision')),'ROOM_FORBIDDEN');
select pg_temp.expect_error(format('insert into public.trip_room_claims(room_id,user_id,person_id) values(%L,''22222222-2222-4222-8222-222222222222'',''person-a'')',:'room_id'),'42501');

-- Owner sees both, confirms B; C's claim to the same person disappears.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.read_trip_room(:'room_id') as owner_view \gset
select pg_temp.assert(jsonb_array_length(:'owner_view'::jsonb->'claims')=2,'owner sees all claims');
select pg_temp.expect_error(format('select public.resolve_trip_room_claim(%L,''22222222-2222-4222-8222-222222222222'',true,1)',:'room_id'),'ROOM_CONFLICT');
select public.resolve_trip_room_claim(:'room_id','22222222-2222-4222-8222-222222222222',true,(:'owner_view'::jsonb->>'revision')::int) as resolved \gset
select pg_temp.assert(:'resolved'::jsonb->'links'='[{"person_id":"person-b","user_id":"22222222-2222-4222-8222-222222222222"}]'::jsonb,'claim became a link');
select pg_temp.assert(:'resolved'::jsonb->'claims'='[]'::jsonb,'claims for a linked person are hidden');

-- C can no longer claim the linked person; claims person-a, owner declines.
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.expect_error(format('select public.claim_trip_room_person(%L,''person-b'')',:'room_id'),'ROOM_LINK_CONFLICT');
select public.claim_trip_room_person(:'room_id','person-a');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.read_trip_room(:'room_id') as owner_view2 \gset
select public.resolve_trip_room_claim(:'room_id','33333333-3333-4333-8333-333333333333',false,(:'owner_view2'::jsonb->>'revision')::int) as declined \gset
select pg_temp.assert(jsonb_array_length(:'declined'::jsonb->'links')=1,'decline links nothing');
select pg_temp.assert(:'declined'::jsonb->'claims'='[]'::jsonb,'declined claim removed');

-- A linked member cannot claim again; withdrawing works; removal clears claims.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.expect_error(format('select public.claim_trip_room_person(%L,''person-a'')',:'room_id'),'ROOM_LINK_CONFLICT');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.claim_trip_room_person(:'room_id','person-a');
select pg_temp.assert(public.claim_trip_room_person(:'room_id',null)->'claims'='[]'::jsonb,'withdraw');
select public.claim_trip_room_person(:'room_id','person-a');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.remove_trip_room_member(:'room_id','33333333-3333-4333-8333-333333333333') as removed \gset
select pg_temp.assert(:'removed'::jsonb->'claims'='[]'::jsonb,'removed member claim is gone');
reset role;
select pg_temp.assert((select count(*)=0 from public.trip_room_claims),'claim row deleted with membership');
rollback;
\echo 'room_claims.sql: all assertions passed'
