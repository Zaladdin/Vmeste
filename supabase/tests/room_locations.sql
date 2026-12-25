-- LOCAL DISPOSABLE DATABASE ONLY. This file creates auth and storage stubs;
-- never run it in a real Supabase project. Example (existing postgres:16 image):
-- docker run -d --name vmeste-locations-db-test --network none \
--   --tmpfs /var/lib/postgresql/data:rw,size=256m \
--   -e POSTGRES_DB=vmeste_locations_test -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
-- docker cp supabase vmeste-locations-db-test:/tmp/supabase
-- docker exec vmeste-locations-db-test psql -U postgres -d vmeste_locations_test \
--   -v ON_ERROR_STOP=1 -f /tmp/supabase/tests/room_locations.sql
-- docker rm -f vmeste-locations-db-test
\set ON_ERROR_STOP on
do $$ begin
  if current_database()<>'vmeste_locations_test' then
    raise exception 'This fixture requires disposable database vmeste_locations_test';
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
\ir ../migrations/202612250001_room_locations.sql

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
select '{"id":"trip-a","title":"Shared test trip","destination":"Baku","startDate":"2027-05-10","endDate":"2027-05-12","timeZone":"Asia/Baku","members":[{"id":"a","name":"Alex"},{"id":"b","name":"Elena"},{"id":"c","name":"Chris"}],"events":[]}' as trip \gset

set local role authenticated;
-- O creates two rooms; A joins both, B joins the first. D stays outside.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.create_trip_room(:'trip'::jsonb) as created \gset
select (:'created'::jsonb->'room'->>'id') as room_id,(:'created'::jsonb->>'invite_code') as code \gset
select public.create_trip_room((:'trip'::jsonb)||'{"id":"trip-b"}') as created2 \gset
select (:'created2'::jsonb->'room'->>'id') as room2_id,(:'created2'::jsonb->>'invite_code') as code2 \gset
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.join_trip_room(:'code');
select public.join_trip_room(:'code2');
select public.set_trip_room_display_name(:'room_id','Elena');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.join_trip_room(:'code');
select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' as s1,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' as s2 \gset

-- No direct access and nothing for outsiders.
select pg_temp.expect_error('select * from public.trip_room_locations','42501');
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
select pg_temp.expect_error(format('select public.list_trip_room_locations(%L)',:'room_id'),'ROOM_NOT_FOUND');
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,41.9,12.5,10,0,60)',:'room_id',:'s1'),'ROOM_NOT_FOUND');
select set_config('request.jwt.claim.sub','',true);
select pg_temp.expect_error(format('select public.list_trip_room_locations(%L)',:'room_id'),'ROOM_FORBIDDEN');
select pg_temp.expect_error('select public.stop_trip_room_location()','ROOM_FORBIDDEN');

-- Nobody is shown at first; every account of the room is listed.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.list_trip_room_locations(:'room_id') as seen \gset
select pg_temp.assert(jsonb_array_length(:'seen'::jsonb->'members')=3,'all members listed');
select pg_temp.assert(not exists(select 1 from jsonb_array_elements(:'seen'::jsonb->'members') m where m->'location'<>'null'::jsonb),'nobody shown at first');

-- An update without a start never shows anybody.
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,41.9,12.5,10)',:'room_id',:'s1'),'ROOM_LOCATION_ENDED');
-- Invalid places and durations.
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,%s)',:'room_id',:'s1',bad),'ROOM_INVALID_LOCATION')
  from unnest(array['91,0,1,0,60','0,181,1,0,60','''NaN'',0,1,0,60','0,''Infinity'',1,0,60','0,0,-1,0,60',
    '0,0,''NaN'',0,60','0,0,''Infinity'',0,60','null,0,1,0,60','0,0,null,0,60','0,0,1,-1,60','0,0,1,3601,60',
    '0,0,1,null,60','0,0,1,0,4','0,0,1,0,1441']) bad;

-- A starts: the others see the place with the name, not the session.
select public.share_trip_room_location(:'room_id',:'s1',41.9,12.5,10.2,30,60);
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.list_trip_room_locations(:'room_id') as seen \gset
select m as elena from jsonb_array_elements(:'seen'::jsonb->'members') m where m->>'user_id'='22222222-2222-4222-8222-222222222222' \gset
select pg_temp.assert(:'elena'::jsonb->>'name'='Elena' and (:'elena'::jsonb->'location'->>'lat')::numeric=41.9
  and (:'elena'::jsonb->'location'->>'accuracy')::int=11,'place shown');
select pg_temp.assert((:'seen'::jsonb->>'now')::timestamptz-(:'elena'::jsonb->'location'->>'measured_at')::timestamptz
  between interval '30 seconds' and interval '40 seconds','age kept');
select pg_temp.assert((:'elena'::jsonb->'location'->>'expires_at')::timestamptz-(:'seen'::jsonb->>'now')::timestamptz
  between interval '59 minutes' and interval '60 minutes','ends in an hour');
select pg_temp.assert(not(:'elena'::jsonb->'location' ? 'session'),'session stays private');
-- Somebody else's session is of no use.
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,1,1,1)',:'room_id',:'s1'),'ROOM_LOCATION_ENDED');
select public.stop_trip_room_location(array[:'s1']::uuid[]);
select pg_temp.assert(jsonb_path_exists(public.list_trip_room_locations(:'room_id'),'$.members[*].location.lat ? (@ == 41.9)'),'others cannot stop it');

-- An update moves the place but not the end.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.share_trip_room_location(:'room_id',:'s1',42,13,5) as moved \gset
select m as elena2 from jsonb_array_elements(:'moved'::jsonb->'members') m where m->>'user_id'='22222222-2222-4222-8222-222222222222' \gset
select pg_temp.assert(:'elena2'::jsonb->'location'->>'lat'='42' and :'elena2'::jsonb->'location'->>'expires_at'=:'elena'::jsonb->'location'->>'expires_at','moved, same end');
-- Another device takes over; the first one cannot update or stop it.
select public.share_trip_room_location(:'room_id',:'s2',43,13,5,0,60);
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,1,1,1)',:'room_id',:'s1'),'ROOM_LOCATION_ENDED');
select public.stop_trip_room_location(array[:'s1']::uuid[]);
select pg_temp.assert(jsonb_path_exists(public.list_trip_room_locations(:'room_id'),'$.members[*].location.lat ? (@ == 43)'),'still on');
-- Stopping: a late update does not bring the person back.
select public.stop_trip_room_location(array[:'s2']::uuid[]);
select public.stop_trip_room_location(array[:'s2']::uuid[]);
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,1,1,1)',:'room_id',:'s2'),'ROOM_LOCATION_ENDED');
select pg_temp.assert(not jsonb_path_exists(public.list_trip_room_locations(:'room_id'),'$.members[*].location.lat'),'stopped');
-- One room at a time.
select public.share_trip_room_location(:'room_id','00000001-aaaa-4aaa-8aaa-aaaaaaaaaaaa',41,12,5,0,60);
select public.share_trip_room_location(:'room2_id','00000002-aaaa-4aaa-8aaa-aaaaaaaaaaaa',41,12,5,0,60);
select pg_temp.assert(not jsonb_path_exists(public.list_trip_room_locations(:'room_id'),'$.members[*].location.lat'),'left the first room');
select pg_temp.assert(jsonb_path_exists(public.list_trip_room_locations(:'room2_id'),'$.members[*].location.lat'),'shown in the second');
select public.stop_trip_room_location('{}',true);
select pg_temp.assert(not jsonb_path_exists(public.list_trip_room_locations(:'room2_id'),'$.members[*].location.lat'),'stop everywhere');

-- "Off" wins over a start that arrives later, whoever sent it.
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,1,1,1,0,60)',:'room_id',:'s2'),'ROOM_LOCATION_ENDED');
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,''00000002-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',1,1,1,0,60)',:'room_id'),'ROOM_LOCATION_ENDED');
select public.stop_trip_room_location(array['99999999-aaaa-4aaa-8aaa-aaaaaaaaaaaa']::uuid[]);
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,''99999999-aaaa-4aaa-8aaa-aaaaaaaaaaaa'',1,1,1,0,60)',:'room_id'),'ROOM_LOCATION_ENDED');
select pg_temp.expect_error('select public.stop_trip_room_location(array_fill(gen_random_uuid(),array[11]))','ROOM_INVALID_LOCATION');
select pg_temp.expect_error('select * from vmeste_private.trip_room_location_stops','42501');

-- An ended sharing is neither shown nor kept, and cannot be continued.
select public.share_trip_room_location(:'room_id','00000003-aaaa-4aaa-8aaa-aaaaaaaaaaaa',41,12,5,0,60);
reset role;
update public.trip_room_locations set expires_at=clock_timestamp()-interval '1 second';
set local role authenticated;
select pg_temp.expect_error(format('select public.share_trip_room_location(%L,%L,1,1,1)',:'room_id',:'s1'),'ROOM_LOCATION_ENDED');
select pg_temp.assert(not jsonb_path_exists(public.list_trip_room_locations(:'room_id'),'$.members[*].location.lat'),'ended');
reset role;
select pg_temp.assert((select count(*)=0 from public.trip_room_locations),'ended row deleted');
set local role authenticated;

-- Leaving, being removed and deleting the room take the place away.
select public.share_trip_room_location(:'room_id','00000004-aaaa-4aaa-8aaa-aaaaaaaaaaaa',41,12,5,0,60);
select public.leave_trip_room(:'room_id');
reset role;
select pg_temp.assert((select count(*)=0 from public.trip_room_locations),'gone after leaving');
set local role authenticated;
select pg_temp.expect_error(format('select public.list_trip_room_locations(%L)',:'room_id'),'ROOM_NOT_FOUND');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.share_trip_room_location(:'room_id','00000005-aaaa-4aaa-8aaa-aaaaaaaaaaaa',41,12,5,0,60);
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.remove_trip_room_member(:'room_id','33333333-3333-4333-8333-333333333333');
reset role;
select pg_temp.assert((select count(*)=0 from public.trip_room_locations),'gone after removal');
set local role authenticated;
select public.share_trip_room_location(:'room_id','00000006-aaaa-4aaa-8aaa-aaaaaaaaaaaa',41,12,5,0,60);
select public.delete_trip_room(:'room_id');
reset role;
select pg_temp.assert((select count(*)=0 from public.trip_room_locations),'gone with the room');
rollback;
\echo 'room locations: all assertions passed'
