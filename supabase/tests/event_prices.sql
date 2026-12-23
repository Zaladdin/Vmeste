-- LOCAL DISPOSABLE DATABASE ONLY; run as described in trip_rooms.sql, with the
-- database name vmeste_prices_test.
\set ON_ERROR_STOP on
do $$ begin
  if current_database()<>'vmeste_prices_test' then
    raise exception 'This fixture requires disposable database vmeste_prices_test';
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
create function pg_temp.assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'Assertion failed: %',label; end if; end;
$$;
create function pg_temp.plan(price jsonb) returns jsonb language sql as $$
  select jsonb_build_object('id','trip','title','Trip','destination','Baku','startDate','2027-05-10','endDate','2027-05-12',
    'timeZone','Asia/Baku','members','[]'::jsonb,'events',jsonb_build_array(
      '{"id":"e","kind":"flight","title":"Flight","date":"2027-05-10","time":"10:00","timeZone":"Asia/Baku","location":"","details":"","memberIds":[]}'::jsonb
      || case when price is null then '{}'::jsonb else jsonb_build_object('price',price) end));
$$;
select pg_temp.assert(not vmeste_private.room_trip_valid(pg_temp.plan('{"amount":1,"currency":"EUR"}')),'refused before the migration');
\ir ../migrations/202612230001_event_prices.sql
\ir ../migrations/202612230001_event_prices.sql
select pg_temp.assert(vmeste_private.room_trip_valid(pg_temp.plan(null)),'a plan without prices');
select pg_temp.assert(vmeste_private.room_trip_valid(pg_temp.plan('{"amount":12050,"currency":"EUR"}')),'a price');
select pg_temp.assert(vmeste_private.room_trip_valid(pg_temp.plan('{"amount":10000000000,"currency":"AZN"}')),'the largest price');
select pg_temp.assert(not vmeste_private.room_trip_valid(pg_temp.plan(bad)),'refused: '||bad::text)
  from unnest(array['null','5','{}','{"amount":1}','{"currency":"EUR"}','{"amount":0,"currency":"EUR"}','{"amount":-1,"currency":"EUR"}',
    '{"amount":1.5,"currency":"EUR"}','{"amount":"5","currency":"EUR"}','{"amount":10000000001,"currency":"EUR"}',
    '{"amount":1,"currency":"eur"}','{"amount":1,"currency":null}','{"amount":1,"currency":"EUR","note":"x"}']::jsonb[]) bad;
select pg_temp.assert(not vmeste_private.room_trip_valid(jsonb_set(pg_temp.plan(null),'{events,0,secret}','1')),'other keys stay refused');
select pg_temp.assert(not has_function_privilege('authenticated','vmeste_private.room_trip_valid(jsonb)','EXECUTE'),'the check stays private');
insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
set role authenticated;
select pg_temp.assert(public.create_trip_room(pg_temp.plan('{"amount":12050,"currency":"EUR"}'))->'room'->'trip'->'events'->0->'price'->>'amount'='12050','a room keeps the price');
reset role;
\echo 'PASS event prices'
