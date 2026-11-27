begin;

-- A name each account chooses for itself inside a room, so the organizer can
-- link people without exchanging account IDs. Visible only to room members.
alter table public.trip_room_members
  add column display_name text
  check (display_name is null or char_length(btrim(display_name)) between 1 and 60);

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
      from public.trip_room_people p where p.room_id=r.id),'[]'::jsonb)) into result
    from public.trip_rooms r where r.id=p_room_id;
  if result is null then raise exception 'ROOM_NOT_FOUND'; end if;
  return result;
end;
$$;
revoke all on function vmeste_private.room_detail(uuid) from public,anon,authenticated;

create function public.set_trip_room_display_name(p_room_id uuid,p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); v_name text := nullif(btrim(coalesce(p_name,'')),'');
begin
  if v_name is not null and (char_length(v_name)>60 or v_name ~ '[[:cntrl:]]')
  then raise exception 'ROOM_INVALID_NAME'; end if;
  update public.trip_room_members set display_name=v_name where room_id=p_room_id and user_id=actor;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  return vmeste_private.room_detail(p_room_id);
end;
$$;
revoke all on function public.set_trip_room_display_name(uuid,text) from public,anon;
grant execute on function public.set_trip_room_display_name(uuid,text) to authenticated;

notify pgrst, 'reload schema';
commit;
