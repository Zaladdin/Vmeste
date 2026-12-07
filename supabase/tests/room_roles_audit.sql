-- LOCAL DISPOSABLE DATABASE ONLY. This file creates auth and storage stubs;
-- never run it in a real Supabase project. Example (existing postgres:16 image):
-- docker run -d --name vmeste-roles-db-test --network none \
--   --tmpfs /var/lib/postgresql/data:rw,size=256m \
--   -e POSTGRES_DB=vmeste_roles_test -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
-- docker cp supabase vmeste-roles-db-test:/tmp/supabase
-- docker exec vmeste-roles-db-test psql -U postgres -d vmeste_roles_test \
--   -v ON_ERROR_STOP=1 -f /tmp/supabase/tests/room_roles_audit.sql
-- docker rm -f vmeste-roles-db-test
\set ON_ERROR_STOP on
do $$ begin
  if current_database()<>'vmeste_roles_test' then
    raise exception 'This fixture requires disposable database vmeste_roles_test';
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
-- Minimal Storage stub: only the columns the policies use.
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text references storage.buckets(id),name text);
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select,insert,delete on storage.objects to authenticated;
\ir ../migrations/202610280003_trip_rooms.sql
\ir ../migrations/202611270001_room_member_names.sql
\ir ../migrations/202612070002_room_claims.sql
\ir ../migrations/202612080001_room_roles_audit.sql
\ir ../migrations/202612080002_room_files_storage.sql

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
  ('33333333-3333-4333-8333-333333333333'),
  ('44444444-4444-4444-8444-444444444444');
select '{"id":"trip-a","title":"Shared test trip","destination":"Baku","startDate":"2027-05-10","endDate":"2027-05-12","timeZone":"Asia/Baku","members":[{"id":"person-a","name":"Alex Example"},{"id":"person-b","name":"Elena Example"},{"id":"person-c","name":"Chris Example"}],"events":[]}' as trip \gset

set local role authenticated;
-- O creates; A, V and W join.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.create_trip_room(:'trip'::jsonb) as created \gset
select (:'created'::jsonb->'room'->>'id') as room_id,(:'created'::jsonb->>'invite_code') as code \gset
select pg_temp.assert(:'created'::jsonb->'room'->'members'->0->>'role'='owner','owner role shown');
select pg_temp.assert(:'created'::jsonb->'room'->'files'='[]'::jsonb,'no files at start');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.join_trip_room(:'code');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.join_trip_room(:'code') as v_view \gset
select pg_temp.assert(:'v_view'::jsonb->'members'->2->>'role'='viewer','new member is a reader');
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
select public.join_trip_room(:'code');

-- Readers manage nothing; only the organizer assigns roles.
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.expect_error(format('select public.link_trip_room_person(%L,''person-a'',''33333333-3333-4333-8333-333333333333'',99)',:'room_id'),'ROOM_FORBIDDEN');
select pg_temp.expect_error(format('select public.rotate_trip_room_invite(%L)',:'room_id'),'ROOM_FORBIDDEN');
select pg_temp.expect_error(format('select public.read_trip_room_log(%L)',:'room_id'),'ROOM_FORBIDDEN');
select pg_temp.expect_error(format('select public.add_trip_room_file(%L,''a.pdf'',10,''application/pdf'')',:'room_id'),'ROOM_FORBIDDEN');
select pg_temp.expect_error(format('select public.set_trip_room_member_role(%L,''33333333-3333-4333-8333-333333333333'',''admin'',1)',:'room_id'),'ROOM_FORBIDDEN');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.read_trip_room(:'room_id') as o_view \gset
select pg_temp.expect_error(format('select public.set_trip_room_member_role(%L,''22222222-2222-4222-8222-222222222222'',''owner'',%s)',:'room_id',:'o_view'::jsonb->>'revision'),'ROOM_INVALID_ROLE');
select pg_temp.expect_error(format('select public.set_trip_room_member_role(%L,''11111111-1111-4111-8111-111111111111'',''viewer'',%s)',:'room_id',:'o_view'::jsonb->>'revision'),'ROOM_INVALID_ROLE');
select pg_temp.expect_error(format('select public.set_trip_room_member_role(%L,''22222222-2222-4222-8222-222222222222'',''admin'',1)',:'room_id'),'ROOM_CONFLICT');
select public.set_trip_room_member_role(:'room_id','22222222-2222-4222-8222-222222222222','admin',(:'o_view'::jsonb->>'revision')::int) as promoted \gset
select pg_temp.assert(:'promoted'::jsonb->'members'->1->>'role'='admin','A is admin');

-- The admin links people, rotates the code, sees claims, removes readers only.
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.claim_trip_room_person(:'room_id','person-c');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.read_trip_room(:'room_id') as a_view \gset
select pg_temp.assert(jsonb_array_length(:'a_view'::jsonb->'claims')=1,'admin sees others claims');
select public.link_trip_room_person(:'room_id','person-a','44444444-4444-4444-8444-444444444444',(:'a_view'::jsonb->>'revision')::int) as linked \gset
select pg_temp.assert(:'linked'::jsonb->'links'->0->>'person_id'='person-a','admin linked');
select public.resolve_trip_room_claim(:'room_id','33333333-3333-4333-8333-333333333333',true,(:'linked'::jsonb->>'revision')::int) as resolved \gset
select pg_temp.assert(jsonb_array_length(:'resolved'::jsonb->'links')=2,'admin confirmed a claim');
-- An admin cannot confirm their own claim.
select public.claim_trip_room_person(:'room_id','person-b') as own_claim \gset
select pg_temp.expect_error(format('select public.resolve_trip_room_claim(%L,''22222222-2222-4222-8222-222222222222'',true,%s)',:'room_id',:'own_claim'::jsonb->>'revision'),'ROOM_FORBIDDEN');
select public.rotate_trip_room_invite(:'room_id');
select pg_temp.expect_error(format('select public.publish_trip_room(%L,%L::jsonb,%s)',:'room_id',:'trip',:'own_claim'::jsonb->>'revision'),'ROOM_FORBIDDEN');
select pg_temp.expect_error(format('select public.remove_trip_room_member(%L,''11111111-1111-4111-8111-111111111111'')',:'room_id'),'ROOM_OWNER_CANNOT_LEAVE');
select pg_temp.expect_error(format('select public.delete_trip_room(%L)',:'room_id'),'ROOM_FORBIDDEN');

-- Files: registered by a manager, uploaded only to the registered path,
-- readable by members, never by outsiders or other paths.
select public.add_trip_room_file(:'room_id','Booking.pdf',2048,'application/pdf') as with_file \gset
select (:'with_file'::jsonb->'files'->0->>'path') as file_path,(:'with_file'::jsonb->'files'->0->>'id') as file_id \gset
select pg_temp.assert(:'file_path' like :'room_id'||'/%','file path is inside the room');
select pg_temp.expect_error(format('select public.add_trip_room_file(%L,''x.exe'',10,''application/x-msdownload'')',:'room_id'),'ROOM_INVALID_FILE');
select pg_temp.expect_error(format('select public.add_trip_room_file(%L,''../x.pdf'',10,''application/pdf'')',:'room_id'),'ROOM_INVALID_FILE');
insert into storage.objects(bucket_id,name) values('room-files',:'file_path');
select pg_temp.expect_error(format('insert into storage.objects(bucket_id,name) values(''room-files'',%L)',:'room_id'||'/other'),'42501');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.assert((select count(*)=1 from storage.objects where name=:'file_path'),'reader can read the file');
select pg_temp.expect_error(format('insert into storage.objects(bucket_id,name) values(''room-files'',%L)',:'file_path'),'42501');
delete from storage.objects where name=:'file_path';
select pg_temp.assert((select count(*)=1 from storage.objects where name=:'file_path'),'reader cannot delete');
select pg_temp.expect_error(format('select public.remove_trip_room_file(%L,%L)',:'room_id',:'file_id'),'ROOM_FORBIDDEN');

-- Admin removes a reader but not another admin; the organizer can.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.remove_trip_room_member(:'room_id','33333333-3333-4333-8333-333333333333');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.assert((select count(*)=0 from storage.objects where name=:'file_path'),'removed member loses the file');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.read_trip_room(:'room_id') as o_view2 \gset
select public.set_trip_room_member_role(:'room_id','44444444-4444-4444-8444-444444444444','admin',(:'o_view2'::jsonb->>'revision')::int);
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.expect_error(format('select public.remove_trip_room_member(%L,''44444444-4444-4444-8444-444444444444'')',:'room_id'),'ROOM_FORBIDDEN');
delete from storage.objects where name=:'file_path';
select public.remove_trip_room_file(:'room_id',:'file_id') as no_file \gset
select pg_temp.assert(:'no_file'::jsonb->'files'='[]'::jsonb,'file removed');

-- The log records every step, newest first, and is closed to direct access.
select public.read_trip_room_log(:'room_id',200) as log \gset
select pg_temp.assert((select array_agg(e->>'action' order by (e->>'id')::bigint)
  from jsonb_array_elements(:'log'::jsonb) e)=array['room_created','member_joined','member_joined','member_joined',
  'role_changed','claim_made','person_linked','person_linked','claim_closed','claim_made','invite_rotated',
  'file_added','member_removed','person_unlinked','invite_rotated','role_changed','file_removed'],
  'log actions in order: '||(select string_agg(e->>'action',',' order by (e->>'id')::bigint) from jsonb_array_elements(:'log'::jsonb) e));
select pg_temp.assert((:'log'::jsonb->0->>'actor')='22222222-2222-4222-8222-222222222222','actor recorded');
select pg_temp.assert((select e->'details'->>'role' from jsonb_array_elements(:'log'::jsonb) e where e->>'action'='role_changed' limit 1)='admin','role in details');
select pg_temp.expect_error('select count(*) from public.trip_room_log','42501');
select pg_temp.expect_error('insert into public.trip_room_log(room_id,action) values(gen_random_uuid(),''file_added'')','42501');
select pg_temp.expect_error('select count(*) from public.trip_room_files','42501');

-- Deleting the room drops its log and files without errors.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.delete_trip_room(:'room_id');
reset role;
select pg_temp.assert((select count(*)=0 from public.trip_room_log),'log deleted with room');
rollback;
\echo 'room_roles_audit.sql: all assertions passed'
