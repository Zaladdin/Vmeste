begin;

-- "Is this you?": a room member may claim one person of the shared plan as
-- themselves. A claim links nothing by itself; only the organizer confirms it,
-- which is the identity check. Members see only their own claim; the
-- organizer sees all open claims. Requires 202611270001_room_member_names.
create table public.trip_room_claims (
  room_id uuid not null,
  user_id uuid not null,
  person_id text not null check (char_length(person_id) between 1 and 100),
  created_at timestamptz not null default clock_timestamp(),
  primary key(room_id,user_id),
  foreign key(room_id,user_id) references public.trip_room_members(room_id,user_id) on delete cascade
);
alter table public.trip_room_claims enable row level security;
revoke all on public.trip_room_claims from public,anon,authenticated;

-- Same detail as before plus open claims. A claim stays hidden once its person
-- or its account is linked, or once the person left the published plan.
create or replace function vmeste_private.room_detail(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); result jsonb;
begin
  if not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  select jsonb_build_object('id',r.id,'owner_id',r.owner_id,'trip',r.trip,'revision',r.revision,'updated_at',r.updated_at,
    'members',coalesce((select jsonb_agg(jsonb_build_object('user_id',m.user_id,'joined_at',m.joined_at,
        'display_name',m.display_name) order by m.joined_at,m.user_id)
      from public.trip_room_members m where m.room_id=r.id),'[]'::jsonb),
    'links',coalesce((select jsonb_agg(jsonb_build_object('person_id',p.person_id,'user_id',p.user_id) order by p.person_id)
      from public.trip_room_people p where p.room_id=r.id),'[]'::jsonb),
    'claims',coalesce((select jsonb_agg(jsonb_build_object('person_id',c.person_id,'user_id',c.user_id,'created_at',c.created_at)
        order by c.created_at,c.user_id)
      from public.trip_room_claims c
      where c.room_id=r.id
        and (r.owner_id=actor or c.user_id=actor)
        and exists(select 1 from jsonb_array_elements(r.trip->'members') person where person->>'id'=c.person_id)
        and not exists(select 1 from public.trip_room_people p where p.room_id=r.id
          and (p.person_id=c.person_id or p.user_id=c.user_id))),'[]'::jsonb)) into result
    from public.trip_rooms r where r.id=p_room_id;
  if result is null then raise exception 'ROOM_NOT_FOUND'; end if;
  return result;
end;
$$;
revoke all on function vmeste_private.room_detail(uuid) from public,anon,authenticated;

-- A member claims a person (or withdraws with null). The organizer links
-- their own account directly and cannot claim.
create function public.claim_trip_room_person(p_room_id uuid,p_person_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); current public.trip_rooms%rowtype;
begin
  select * into current from public.trip_rooms where id=p_room_id for update;
  if not found or not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  if current.owner_id=actor then raise exception 'ROOM_FORBIDDEN'; end if;
  if p_person_id is null then
    delete from public.trip_room_claims where room_id=p_room_id and user_id=actor;
  else
    if char_length(p_person_id) not between 1 and 100
      or not exists(select 1 from jsonb_array_elements(current.trip->'members') p where p->>'id'=p_person_id)
      or exists(select 1 from public.trip_room_people where room_id=p_room_id
        and (person_id=p_person_id or user_id=actor))
    then raise exception 'ROOM_LINK_CONFLICT'; end if;
    insert into public.trip_room_claims(room_id,user_id,person_id) values(p_room_id,actor,p_person_id)
      on conflict(room_id,user_id) do update set person_id=excluded.person_id,created_at=clock_timestamp();
  end if;
  update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  return vmeste_private.room_detail(p_room_id);
end;
$$;

-- The organizer confirms (links the account to the claimed person) or declines.
create function public.resolve_trip_room_claim(p_room_id uuid,p_user_id uuid,p_accept boolean,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); current public.trip_rooms%rowtype; claimed text;
begin
  select * into current from public.trip_rooms where id=p_room_id and owner_id=actor for update;
  if not found then raise exception 'ROOM_FORBIDDEN'; end if;
  if p_expected_revision is null or current.revision<>p_expected_revision then raise exception 'ROOM_CONFLICT'; end if;
  select person_id into claimed from public.trip_room_claims where room_id=p_room_id and user_id=p_user_id;
  if claimed is null or p_accept is null then raise exception 'ROOM_CONFLICT'; end if;
  if p_accept then
    if not exists(select 1 from jsonb_array_elements(current.trip->'members') p where p->>'id'=claimed)
      or exists(select 1 from public.trip_room_people where room_id=p_room_id
        and (person_id=claimed or user_id=p_user_id))
    then raise exception 'ROOM_LINK_CONFLICT'; end if;
    insert into public.trip_room_people(room_id,person_id,user_id) values(p_room_id,claimed,p_user_id);
  end if;
  delete from public.trip_room_claims where room_id=p_room_id and user_id=p_user_id;
  update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  return vmeste_private.room_detail(p_room_id);
end;
$$;

revoke all on function public.claim_trip_room_person(uuid,text),
  public.resolve_trip_room_claim(uuid,uuid,boolean,integer) from public,anon;
grant execute on function public.claim_trip_room_person(uuid,text),
  public.resolve_trip_room_claim(uuid,uuid,boolean,integer) to authenticated;

comment on table public.trip_room_claims is 'Open "this is me" requests; only the room organizer turns one into a link.';
notify pgrst, 'reload schema';
commit;
