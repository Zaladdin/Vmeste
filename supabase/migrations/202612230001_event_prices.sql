-- Prices of tickets, stays and places in the shared plan. Replaces the plan check
-- of 202610280003_trip_rooms.sql: events may now have an optional price. Tables and
-- rooms do not change, and running this file again is safe.
create or replace function vmeste_private.room_trip_valid(value jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare person jsonb; event jsonb; member jsonb; start_day date; end_day date; event_day date;
  zones text[]; person_ids text[];
begin
  -- Materialize once: pg_timezone_names computes offsets and is expensive when
  -- scanned inside a 1,000-event loop.
  select array_agg(name) into zones from pg_catalog.pg_timezone_names;
  if jsonb_typeof(value) is distinct from 'object'
    or octet_length(value::text)>1048576
    or not(value ?& array['id','title','destination','startDate','endDate','timeZone','members','events'])
    or exists(select 1 from jsonb_object_keys(value) k where k not in ('id','title','destination','startDate','endDate','timeZone','members','events'))
    or not vmeste_private.room_string(value->'id',1,100)
    or not vmeste_private.room_string(value->'title',1,160)
    or not vmeste_private.room_string(value->'destination',1,160)
    or not vmeste_private.room_string(value->'timeZone',1,80)
    or not(value->>'timeZone'=any(zones))
    or coalesce(value->>'startDate','') !~ '^\d{4}-\d{2}-\d{2}$'
    or coalesce(value->>'endDate','') !~ '^\d{4}-\d{2}-\d{2}$'
    or jsonb_typeof(value->'members') is distinct from 'array'
    or jsonb_typeof(value->'events') is distinct from 'array'
  then return false; end if;
  start_day := (value->>'startDate')::date; end_day := (value->>'endDate')::date;
  if end_day<start_day or end_day-start_day>365
    or jsonb_array_length(value->'members')>50 or jsonb_array_length(value->'events')>1000
  then return false; end if;
  for person in select * from jsonb_array_elements(value->'members') loop
    if jsonb_typeof(person) is distinct from 'object'
      or not(person ?& array['id','name'])
      or exists(select 1 from jsonb_object_keys(person) k where k not in ('id','name'))
      or not vmeste_private.room_string(person->'id',1,100)
      or not vmeste_private.room_string(person->'name',1,60)
    then return false; end if;
  end loop;
  select coalesce(array_agg(p->>'id'),array[]::text[]) into person_ids from jsonb_array_elements(value->'members') p;
  if (select count(*)<>count(distinct p->>'id') from jsonb_array_elements(value->'members') p)
    or (select count(*)<>count(distinct e->>'id') from jsonb_array_elements(value->'events') e)
  then return false; end if;
  for event in select * from jsonb_array_elements(value->'events') loop
    if jsonb_typeof(event) is distinct from 'object'
      or not(event ?& array['id','kind','title','date','time','timeZone','location','details','memberIds'])
      or exists(select 1 from jsonb_object_keys(event) k where k not in ('id','kind','title','date','time','timeZone','endLocal','endTimeZone','location','details','memberIds','price'))
      or not vmeste_private.room_string(event->'id',1,100)
      or not vmeste_private.room_string(event->'kind',1,20)
      or event->>'kind' not in ('flight','stay','transport','activity')
      or not vmeste_private.room_string(event->'title',1,160)
      or not vmeste_private.room_string(event->'timeZone',1,80)
      or not(event->>'timeZone'=any(zones))
      or coalesce(event->>'date','') !~ '^\d{4}-\d{2}-\d{2}$'
      or coalesce(event->>'time','') !~ '^([01]\d|2[0-3]):[0-5]\d$'
      or not vmeste_private.room_string(event->'location',0,300)
      or not vmeste_private.room_string(event->'details',0,2000)
      or jsonb_typeof(event->'memberIds') is distinct from 'array'
    then return false; end if;
    event_day := (event->>'date')::date;
    if event_day<start_day or event_day>end_day or jsonb_array_length(event->'memberIds')>50
    then return false; end if;
    for member in select * from jsonb_array_elements(event->'memberIds') loop
      if not vmeste_private.room_string(member,1,100)
        or not(member #>> '{}'=any(person_ids))
      then return false; end if;
    end loop;
    if event ? 'price' then
      -- Minor units (cents); the same limits as in the app.
      if jsonb_typeof(event->'price') is distinct from 'object'
        or not(event->'price' ?& array['amount','currency'])
        or exists(select 1 from jsonb_object_keys(event->'price') k where k not in ('amount','currency'))
        or jsonb_typeof(event->'price'->'amount') is distinct from 'number'
        or event->'price'->>'amount' !~ '^[1-9][0-9]{0,10}$'
        or (event->'price'->>'amount')::bigint>10000000000
        or jsonb_typeof(event->'price'->'currency') is distinct from 'string'
        or event->'price'->>'currency' !~ '^[A-Z]{3}$'
      then return false; end if;
    end if;
    if event ? 'endTimeZone' then
      if not vmeste_private.room_string(event->'endTimeZone',1,80)
        or not(event->>'endTimeZone'=any(zones))
      then return false; end if;
    end if;
    if event ? 'endLocal' then
      if coalesce(event->>'endLocal','') !~ '^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$'
        or not(event ? 'endTimeZone') then return false; end if;
      if ((event->>'endLocal')::timestamp at time zone (event->>'endTimeZone')) <
        (((event->>'date')||'T'||(event->>'time'))::timestamp at time zone (event->>'timeZone'))
      then return false; end if;
    end if;
  end loop;
  return true;
exception when others then return false;
end;
$$;
revoke all on function vmeste_private.room_trip_valid(jsonb) from public,anon,authenticated;
