-- LOCAL DISPOSABLE DATABASE ONLY. This file creates auth and storage stubs;
-- never run it in a real Supabase project. Example (existing postgres:16 image):
-- docker run -d --name vmeste-expenses-db-test --network none \
--   --tmpfs /var/lib/postgresql/data:rw,size=256m \
--   -e POSTGRES_DB=vmeste_expenses_test -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
-- docker cp supabase vmeste-expenses-db-test:/tmp/supabase
-- docker exec vmeste-expenses-db-test psql -U postgres -d vmeste_expenses_test \
--   -v ON_ERROR_STOP=1 -f /tmp/supabase/tests/room_expenses.sql
-- docker rm -f vmeste-expenses-db-test
\set ON_ERROR_STOP on
do $$ begin
  if current_database()<>'vmeste_expenses_test' then
    raise exception 'This fixture requires disposable database vmeste_expenses_test';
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
\ir ../migrations/202612220001_room_expenses.sql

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
select '{"id":"e1","title":"Dinner","amount":9000,"currency":"EUR","paidBy":"a","splitAmong":["a","b","c"],"date":"2027-05-10"}' as dinner \gset
select '{"id":"e1","title":"Dinner","amount":9500,"currency":"EUR","paidBy":"a","splitAmong":["a","b","c"],"date":"2027-05-10"}' as dinner2 \gset
select '{"id":"e2","title":"Taxi","amount":2000,"currency":"EUR","paidBy":"b","splitAmong":["a","b"],"date":"2027-05-10"}' as taxi \gset

set local role authenticated;
-- O creates; A and B join. D stays outside.
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.create_trip_room(:'trip'::jsonb) as created \gset
select (:'created'::jsonb->'room'->>'id') as room_id,(:'created'::jsonb->>'invite_code') as code \gset
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select public.join_trip_room(:'code');
select public.set_trip_room_display_name(:'room_id','Elena');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select public.join_trip_room(:'code');

-- No direct access and nothing for outsiders.
select pg_temp.expect_error('select * from public.trip_room_expenses','42501');
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
select pg_temp.expect_error(format('select public.list_trip_room_expenses(%L)',:'room_id'),'ROOM_NOT_FOUND');
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,0)',:'room_id',:'taxi'),'ROOM_NOT_FOUND');
select pg_temp.expect_error(format('select public.delete_trip_room_expense(%L,''e1'',1)',:'room_id'),'ROOM_NOT_FOUND');
select set_config('request.jwt.claim.sub','',true);
select pg_temp.expect_error(format('select public.list_trip_room_expenses(%L)',:'room_id'),'ROOM_FORBIDDEN');

-- A reader adds an expense; everybody sees it with the names and the author.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.assert(public.list_trip_room_expenses(:'room_id')='{"version":0,"manager":false,"members":3,"expenses":[]}'::jsonb,'empty at start');
select public.save_trip_room_expense(:'room_id',:'taxi'::jsonb,0) as saved \gset
select pg_temp.assert(:'saved'::jsonb->>'revision'='1' and :'saved'::jsonb->>'author'='Elena','taxi saved');
select pg_temp.assert(:'saved'::jsonb->'people'='{"a":"Alex","b":"Elena"}'::jsonb,'names kept');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.list_trip_room_expenses(:'room_id') as seen \gset
select pg_temp.assert(jsonb_array_length(:'seen'::jsonb->'expenses')=1 and (:'seen'::jsonb->>'manager')::boolean,'organizer sees it');
select pg_temp.assert(public.list_trip_room_expenses(:'room_id',(:'seen'::jsonb->>'version')::bigint)->'expenses'='null'::jsonb,'unchanged list is not sent');
select public.save_trip_room_expense(:'room_id',:'dinner'::jsonb,0);
select pg_temp.assert(jsonb_array_length(public.list_trip_room_expenses(:'room_id',(:'seen'::jsonb->>'version')::bigint)->'expenses')=2,'changed list is sent');

-- Repeated calls after a lost answer change nothing.
select pg_temp.assert(public.save_trip_room_expense(:'room_id',:'dinner'::jsonb,0)->>'revision'='1','same content again');
select pg_temp.assert(public.save_trip_room_expense(:'room_id',:'dinner2'::jsonb,0)->>'revision'='2','edited before the answer came');
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,0)',:'room_id',:'dinner'),'ROOM_CONFLICT');
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,1)',:'room_id',:'dinner'),'ROOM_CONFLICT');
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,null)',:'room_id',:'dinner'),'ROOM_CONFLICT');

-- Others' expenses: a reader cannot touch them, the organizer and admins can.
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,2)',:'room_id',:'dinner'),'ROOM_EXPENSE_FORBIDDEN');
select pg_temp.expect_error(format('select public.delete_trip_room_expense(%L,''e2'',1)',:'room_id'),'ROOM_EXPENSE_FORBIDDEN');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.expect_error(format('select public.delete_trip_room_expense(%L,''e2'',5)',:'room_id'),'ROOM_CONFLICT');
select public.read_trip_room(:'room_id')->>'revision' as before \gset
select public.delete_trip_room_expense(:'room_id','e2',1);
select public.delete_trip_room_expense(:'room_id','e2',1);
select pg_temp.assert(jsonb_array_length(public.list_trip_room_expenses(:'room_id')->'expenses')=1,'deleted once');
select pg_temp.assert(public.read_trip_room(:'room_id')->>'revision'=:'before','the plan revision is untouched');
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,1)',:'room_id',:'taxi'),'ROOM_CONFLICT');

select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,0)',:'room_id',:'taxi'),'ROOM_CONFLICT');

select public.delete_trip_room_expense(:'room_id','late',0);
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,0)',:'room_id',:'taxi'::jsonb||'{"id":"late"}'),'ROOM_CONFLICT');

-- A new name of the author reaches everybody.
select public.list_trip_room_expenses(:'room_id')->>'version' as named \gset
select public.set_trip_room_display_name(:'room_id','Alex');
select pg_temp.assert(public.list_trip_room_expenses(:'room_id',(:'named')::bigint)->'expenses'->0->>'author'='Alex','author renamed');

-- Malformed expenses.
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,0)',:'room_id',:'taxi'::jsonb||jsonb_build_object('id','blank','title',blank)),'ROOM_INVALID_EXPENSE')
  from unnest(array[E'\t',chr(160),E' \n ',chr(8199),chr(65279)]) blank;
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,0)',:'room_id',:'taxi'::jsonb||'{"id":"bad"}'||patch),'ROOM_INVALID_EXPENSE')
  from unnest(array['{"amount":0}','{"amount":1.5}','{"amount":"5"}','{"amount":10000000001}','{"title":" "}',
    '{"currency":"eur"}','{"paidBy":"stranger"}','{"splitAmong":[]}','{"splitAmong":["a","a"]}','{"splitAmong":["stranger"]}',
    '{"date":"2027-02-31"}','{"kind":"gift"}','{"extra":1}']::jsonb[]) patch;
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,''[]'',0)',:'room_id'),'ROOM_INVALID_EXPENSE');
select public.save_trip_room_expense(:'room_id',:'taxi'::jsonb||'{"id":"r1","title":"Repayment","kind":"repayment","splitAmong":["a"]}',0);

-- A person removed from the plan keeps the name, and the expense stays editable.
select public.publish_trip_room(:'room_id',:'trip'::jsonb||'{"members":[{"id":"a","name":"Alexander"},{"id":"b","name":"Elena"}]}',(:'before')::int);
select public.save_trip_room_expense(:'room_id',:'dinner'::jsonb,2) as kept \gset
select pg_temp.assert(:'kept'::jsonb->'people'='{"a":"Alexander","b":"Elena","c":"Chris"}'::jsonb,'removed person keeps the name');
select pg_temp.expect_error(format('select public.save_trip_room_expense(%L,%L,0)',:'room_id',:'dinner'::jsonb||'{"id":"e9"}'),'ROOM_INVALID_EXPENSE');
select public.save_trip_room_expense(:'room_id',:'dinner'::jsonb||'{"id":"r2","title":"Repayment","kind":"repayment","paidBy":"c","splitAmong":["a"]}',0) as repaid \gset
select pg_temp.assert(:'repaid'::jsonb->'people'->>'c'='Chris','a removed person pays back');

-- The room takes its expenses with it.
select public.delete_trip_room(:'room_id');
reset role;
select pg_temp.assert((select count(*)=0 from public.trip_room_expenses),'expenses deleted with the room');
select pg_temp.assert((select count(*)=0 from vmeste_private.trip_room_expense_books),'book deleted with the room');
rollback;
\echo 'room expenses: all assertions passed'
