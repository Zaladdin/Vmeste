begin;

-- "Who is where": the last place of a member, shown to the other members of
-- one room. Requires 202611270001_room_member_names.
--
-- Nobody is shown until they turn it on themselves, for a day at most. Only
-- the latest place is kept, there is no history, and an ended one is never
-- returned. A person is shown in one room at a time.
create table public.trip_room_locations (
  user_id uuid primary key,
  room_id uuid not null,
  -- The device's sharing. Its later updates count only while this one is on:
  -- a phone that missed "stop" must not bring the person back.
  session uuid not null,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  accuracy integer not null check (accuracy >= 0),
  measured_at timestamptz not null,
  expires_at timestamptz not null,
  -- Leaving the room, being removed from it or deleting it removes the place.
  foreign key(room_id,user_id) references public.trip_room_members(room_id,user_id) on delete cascade
);
create index trip_room_locations_room on public.trip_room_locations(room_id,user_id);
create index trip_room_locations_expiry on public.trip_room_locations(expires_at);
alter table public.trip_room_locations enable row level security;
revoke all on public.trip_room_locations from public,anon,authenticated;

-- Sharings that were switched off. A slow "start" may arrive after its "stop":
-- without this list it would show the person again.
create table vmeste_private.trip_room_location_stops (
  user_id uuid not null references auth.users(id) on delete cascade,
  session uuid not null,
  stopped_at timestamptz not null default clock_timestamp(),
  primary key(user_id,session)
);
alter table vmeste_private.trip_room_location_stops enable row level security;
revoke all on vmeste_private.trip_room_location_stops from public,anon,authenticated;

-- Starts and stops of one person go one after another.
create function vmeste_private.room_location_turn(p_user_id uuid) returns void
language sql volatile set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended('vmeste-location:'||p_user_id::text,0));
$$;
revoke all on function vmeste_private.room_location_turn(uuid) from public,anon,authenticated;

create function vmeste_private.room_locations_clean() returns void
language sql security definer set search_path='' as $$
  delete from public.trip_room_locations where user_id in (
    select user_id from public.trip_room_locations
      where expires_at<=clock_timestamp() for update skip locked);
$$;
create function vmeste_private.room_locations(p_room_id uuid) returns jsonb
language sql volatile security definer set search_path='' as $$
  -- "now" lets a device with a wrong clock count the age of a place.
  select jsonb_build_object('now',clock_timestamp(),'members',
    coalesce(jsonb_agg(jsonb_build_object('user_id',m.user_id,'owner',m.user_id=r.owner_id,
      'name',coalesce(m.display_name,(select person->>'name'
        from public.trip_room_people p cross join lateral jsonb_array_elements(r.trip->'members') person
        where p.room_id=r.id and p.user_id=m.user_id and person->>'id'=p.person_id limit 1)),
      'location',case when l.user_id is null then null else jsonb_build_object('lat',l.lat,'lon',l.lon,
        'accuracy',l.accuracy,'measured_at',l.measured_at,'expires_at',l.expires_at) end)
      order by m.joined_at,m.user_id),'[]'::jsonb))
    from public.trip_rooms r join public.trip_room_members m on m.room_id=r.id
    left join public.trip_room_locations l
      on l.room_id=m.room_id and l.user_id=m.user_id and l.expires_at>clock_timestamp()
    where r.id=p_room_id;
$$;
revoke all on function vmeste_private.room_locations_clean(),
  vmeste_private.room_locations(uuid) from public,anon,authenticated;

create function public.list_trip_room_locations(p_room_id uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor();
begin
  if not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  perform vmeste_private.room_locations_clean();
  return vmeste_private.room_locations(p_room_id);
end;
$$;

-- p_minutes starts a new sharing for that long and replaces an earlier one, also in
-- another room or from another device. Without it only the place of a sharing
-- that is still on changes. p_age_seconds: how long ago it was measured.
create function public.share_trip_room_location(p_room_id uuid,p_session uuid,p_lat double precision,
  p_lon double precision,p_accuracy double precision,p_age_seconds integer default 0,p_minutes integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); v_now timestamptz;
  v_measured timestamptz; v_accuracy integer;
begin
  if not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  if p_session is null or p_lat is null or p_lat not between -90 and 90 or p_lon is null or p_lon not between -180 and 180
    or p_accuracy is null or not(p_accuracy>=0 and p_accuracy<'Infinity'::double precision)
    or p_age_seconds is null or p_age_seconds not between 0 and 3600
    or (p_minutes is not null and p_minutes not between 5 and 1440)
  then raise exception 'ROOM_INVALID_LOCATION'; end if;
  perform vmeste_private.room_location_turn(actor);
  v_now := clock_timestamp();
  v_measured := v_now-make_interval(secs=>p_age_seconds);
  v_accuracy := least(ceil(p_accuracy),1000000)::integer;
  if p_minutes is null then
    update public.trip_room_locations set lat=p_lat,lon=p_lon,accuracy=v_accuracy,measured_at=v_measured
      where user_id=actor and room_id=p_room_id and session=p_session and expires_at>v_now;
    if not found then raise exception 'ROOM_LOCATION_ENDED'; end if;
  else
    if exists(select 1 from vmeste_private.trip_room_location_stops where user_id=actor and session=p_session)
    then raise exception 'ROOM_LOCATION_ENDED'; end if;
    begin
      insert into public.trip_room_locations(user_id,room_id,session,lat,lon,accuracy,measured_at,expires_at)
        values(actor,p_room_id,p_session,p_lat,p_lon,v_accuracy,v_measured,v_now+make_interval(mins=>p_minutes))
        on conflict(user_id) do update set room_id=excluded.room_id,session=excluded.session,lat=excluded.lat,
          lon=excluded.lon,accuracy=excluded.accuracy,measured_at=excluded.measured_at,expires_at=excluded.expires_at;
    -- Removed from the room at this very moment.
    exception when foreign_key_violation then raise exception 'ROOM_NOT_FOUND';
    end;
  end if;
  perform vmeste_private.room_locations_clean();
  return vmeste_private.room_locations(p_room_id);
end;
$$;

-- Ends these sharings, also ones whose start is still on its way. p_all: and
-- whichever other device shows the person. Repeating it is safe.
create function public.stop_trip_room_location(p_sessions uuid[] default '{}',p_all boolean default false) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); v_ended uuid[] := coalesce(p_sessions,'{}');
begin
  if cardinality(v_ended)>10 then raise exception 'ROOM_INVALID_LOCATION'; end if;
  perform vmeste_private.room_location_turn(actor);
  if coalesce(p_all,false) then
    v_ended := v_ended||array(select session from public.trip_room_locations where user_id=actor);
  end if;
  delete from public.trip_room_locations where user_id=actor and session=any(v_ended);
  insert into vmeste_private.trip_room_location_stops(user_id,session)
    select distinct actor,ended from unnest(v_ended) ended where ended is not null on conflict do nothing;
  -- A request does not travel for a day.
  delete from vmeste_private.trip_room_location_stops where user_id=actor
    and (stopped_at<clock_timestamp()-interval '1 day' or session in (
      select session from vmeste_private.trip_room_location_stops where user_id=actor
        order by stopped_at desc,session offset 100));
end;
$$;

revoke all on function public.list_trip_room_locations(uuid),
  public.share_trip_room_location(uuid,uuid,double precision,double precision,double precision,integer,integer),
  public.stop_trip_room_location(uuid[],boolean) from public,anon;
grant execute on function public.list_trip_room_locations(uuid),
  public.share_trip_room_location(uuid,uuid,double precision,double precision,double precision,integer,integer),
  public.stop_trip_room_location(uuid[],boolean) to authenticated;

comment on table public.trip_room_locations is 'Last place of a member who chose to share it; read and written only through the *_trip_room_location(s) functions.';
notify pgrst, 'reload schema';
commit;
