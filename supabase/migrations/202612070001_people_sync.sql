begin;

-- The account's people directory (one profile per real person across trips),
-- synced between the owner's own devices. One row per account; writes go only
-- through push_synced_people, which enforces optimistic concurrency by
-- revision. Contacts and notes stay private to the owner: rooms never read it.
create table public.synced_people (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  revision integer not null check (revision > 0),
  updated_at timestamptz not null default clock_timestamp(),
  constraint synced_people_payload check (
    jsonb_typeof(data) = 'object'
    and data->>'version' = '1'
    and jsonb_typeof(data->'people') = 'array'
    and octet_length(data::text) <= 2097152
  )
);

alter table public.synced_people enable row level security;
revoke all on public.synced_people from public, anon, authenticated;
grant select on public.synced_people to authenticated;
create policy synced_people_read_own on public.synced_people for select to authenticated
  using (user_id = (select auth.uid()));

-- The caller's directory, or null if none was uploaded yet.
create function public.get_synced_people()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := auth.uid(); result jsonb;
begin
  if actor is null then raise exception 'SYNC_AUTH_REQUIRED'; end if;
  select jsonb_build_object('data', p.data, 'revision', p.revision, 'updated_at', p.updated_at)
    into result from public.synced_people p where p.user_id = actor;
  return result;
end;
$$;

create function public.push_synced_people(p_data jsonb, p_base_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  current public.synced_people%rowtype;
  next_revision integer;
  stamp timestamptz := clock_timestamp();
begin
  if actor is null then raise exception 'SYNC_AUTH_REQUIRED'; end if;
  if jsonb_typeof(p_data) is distinct from 'object'
    or p_data->>'version' is distinct from '1'
    or jsonb_typeof(p_data->'people') is distinct from 'array'
    or octet_length(p_data::text) > 2097152
    or p_base_revision is null or p_base_revision < 0
  then raise exception 'SYNC_INVALID_PEOPLE'; end if;

  select * into current from public.synced_people where user_id = actor for update;
  if not found then
    if p_base_revision <> 0 then raise exception 'SYNC_CONFLICT'; end if;
    next_revision := 1;
    insert into public.synced_people(user_id, data, revision, updated_at)
      values (actor, p_data, next_revision, stamp);
  else
    if current.revision <> p_base_revision then raise exception 'SYNC_CONFLICT'; end if;
    next_revision := current.revision + 1;
    update public.synced_people
      set data = p_data, revision = next_revision, updated_at = stamp
      where user_id = actor;
  end if;
  return jsonb_build_object('revision', next_revision, 'updated_at', stamp);
end;
$$;

revoke all on function public.get_synced_people(), public.push_synced_people(jsonb, integer)
  from public, anon;
grant execute on function public.get_synced_people(), public.push_synced_people(jsonb, integer)
  to authenticated;

comment on table public.synced_people is 'Owner-only people directory (profiles, aliases, contacts, merge history) for multi-device sync.';
notify pgrst, 'reload schema';
commit;
