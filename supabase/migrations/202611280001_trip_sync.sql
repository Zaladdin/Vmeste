begin;

-- Personal trips synced between the owner's own devices. Each row belongs to
-- exactly one account; writes go only through the functions below, which
-- enforce optimistic concurrency by revision. Documents are not stored here.
create table public.synced_trips (
  user_id uuid not null references auth.users(id) on delete cascade,
  trip_id text not null check (char_length(trip_id) between 1 and 100),
  data jsonb,
  revision integer not null check (revision > 0),
  deleted boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, trip_id),
  constraint synced_trip_payload check (
    (deleted and data is null)
    or (
      not deleted
      and jsonb_typeof(data) = 'object'
      and data->>'id' = trip_id
      and octet_length(data::text) <= 262144
    )
  )
);
create index synced_trips_changes on public.synced_trips(user_id, updated_at);

alter table public.synced_trips enable row level security;
revoke all on public.synced_trips from public, anon, authenticated;
grant select on public.synced_trips to authenticated;
create policy synced_trips_read_own on public.synced_trips for select to authenticated
  using (user_id = (select auth.uid()));

create function public.push_synced_trip(p_trip_id text, p_data jsonb, p_base_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  current public.synced_trips%rowtype;
  next_revision integer;
  stamp timestamptz := clock_timestamp();
begin
  if actor is null then raise exception 'SYNC_AUTH_REQUIRED'; end if;
  if p_trip_id is null or char_length(p_trip_id) not between 1 and 100
    or jsonb_typeof(p_data) is distinct from 'object'
    or p_data->>'id' is distinct from p_trip_id
    or octet_length(p_data::text) > 262144
    or p_base_revision is null or p_base_revision < 0
  then raise exception 'SYNC_INVALID_TRIP'; end if;

  -- Deletion markers are needed only until other devices have pulled them.
  delete from public.synced_trips
    where user_id = actor and deleted and updated_at < stamp - interval '90 days';

  select * into current from public.synced_trips
    where user_id = actor and trip_id = p_trip_id for update;
  if not found then
    if p_base_revision <> 0 then raise exception 'SYNC_CONFLICT'; end if;
    if (select count(*) from public.synced_trips where user_id = actor and not deleted) >= 200
    then raise exception 'SYNC_LIMIT'; end if;
    next_revision := 1;
    insert into public.synced_trips(user_id, trip_id, data, revision, deleted, updated_at)
      values (actor, p_trip_id, p_data, next_revision, false, stamp);
  else
    if current.revision <> p_base_revision then raise exception 'SYNC_CONFLICT'; end if;
    if current.deleted and (select count(*) from public.synced_trips where user_id = actor and not deleted) >= 200
    then raise exception 'SYNC_LIMIT'; end if;
    next_revision := current.revision + 1;
    update public.synced_trips
      set data = p_data, revision = next_revision, deleted = false, updated_at = stamp
      where user_id = actor and trip_id = p_trip_id;
  end if;
  return jsonb_build_object('revision', next_revision, 'updated_at', stamp);
end;
$$;

create function public.delete_synced_trip(p_trip_id text, p_base_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  current public.synced_trips%rowtype;
  stamp timestamptz := clock_timestamp();
begin
  if actor is null then raise exception 'SYNC_AUTH_REQUIRED'; end if;
  if p_base_revision is null then raise exception 'SYNC_CONFLICT'; end if;
  select * into current from public.synced_trips
    where user_id = actor and trip_id = p_trip_id for update;
  if not found then
    return jsonb_build_object('revision', 0, 'updated_at', stamp);
  end if;
  if current.revision <> p_base_revision then raise exception 'SYNC_CONFLICT'; end if;
  update public.synced_trips
    set data = null, deleted = true, revision = current.revision + 1, updated_at = stamp
    where user_id = actor and trip_id = p_trip_id;
  return jsonb_build_object('revision', current.revision + 1, 'updated_at', stamp);
end;
$$;

-- Changes since the given moment (null = everything), oldest first.
create function public.list_synced_trips(p_since timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
  if actor is null then raise exception 'SYNC_AUTH_REQUIRED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'trip_id', t.trip_id, 'data', t.data, 'revision', t.revision,
      'deleted', t.deleted, 'updated_at', t.updated_at
    ) order by t.updated_at, t.trip_id), '[]'::jsonb) into result
  from (
    select * from public.synced_trips
    where user_id = actor and (p_since is null or updated_at > p_since)
    order by updated_at, trip_id
    limit 100
  ) t;
  return result;
end;
$$;

revoke all on function public.push_synced_trip(text, jsonb, integer),
  public.delete_synced_trip(text, integer),
  public.list_synced_trips(timestamptz) from public, anon;
grant execute on function public.push_synced_trip(text, jsonb, integer),
  public.delete_synced_trip(text, integer),
  public.list_synced_trips(timestamptz) to authenticated;

comment on table public.synced_trips is 'Owner-only copies of personal trips for multi-device sync; documents stay on devices.';
notify pgrst, 'reload schema';
commit;
