begin;

-- Roles, an action log and shared files for rooms. Requires
-- 202611270001_room_member_names and 202612070002_room_claims.
--
-- Roles: the organizer (trip_rooms.owner_id) keeps every right. An admin may
-- link people, confirm "this is me" requests, replace the invitation, remove
-- readers and manage shared files. A reader (viewer) only reads. Publishing the
-- plan, changing roles and deleting the room stay with the organizer.
alter table public.trip_room_members
  add column role text not null default 'viewer' check (role in ('admin','viewer'));

create function vmeste_private.room_is_manager(p_room_id uuid,p_user_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.trip_rooms r where r.id=p_room_id and r.owner_id=p_user_id)
    or exists(select 1 from public.trip_room_members m
      where m.room_id=p_room_id and m.user_id=p_user_id and m.role='admin');
$$;
revoke all on function vmeste_private.room_is_manager(uuid,uuid) from public,anon,authenticated;

-- Files shared in a room. The object itself lives in the private Storage
-- bucket `room-files` at `path` (see 202612080002_room_files_storage).
create table public.trip_room_files (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.trip_rooms(id) on delete cascade,
  path text not null unique,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  size bigint not null check (size between 1 and 20971520),
  mime text not null check (mime in ('application/pdf','image/jpeg','image/png','image/webp')),
  uploaded_by uuid not null,
  created_at timestamptz not null default clock_timestamp()
);
create index trip_room_files_room on public.trip_room_files(room_id,created_at);
alter table public.trip_room_files enable row level security;
revoke all on public.trip_room_files from public,anon,authenticated;

-- Who did what in a room. Written only by triggers; read by organizer/admins.
create table public.trip_room_log (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.trip_rooms(id) on delete cascade,
  actor uuid,
  action text not null check (action in ('room_created','member_joined','member_left','member_removed',
    'role_changed','person_linked','person_unlinked','claim_made','claim_closed','plan_published',
    'invite_rotated','file_added','file_removed')),
  subject uuid,
  person_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);
create index trip_room_log_room on public.trip_room_log(room_id,id desc);
alter table public.trip_room_log enable row level security;
revoke all on public.trip_room_log from public,anon,authenticated;

-- Keeps the newest 500 entries per room. Skips rooms being deleted.
create function vmeste_private.room_log(p_room_id uuid,p_action text,p_subject uuid default null,
  p_person_id text default null,p_details jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare oldest bigint;
begin
  if not exists(select 1 from public.trip_rooms where id=p_room_id) then return; end if;
  insert into public.trip_room_log(room_id,actor,action,subject,person_id,details)
    values(p_room_id,auth.uid(),p_action,p_subject,p_person_id,p_details);
  select id into oldest from public.trip_room_log where room_id=p_room_id order by id desc offset 500 limit 1;
  if oldest is not null then delete from public.trip_room_log where room_id=p_room_id and id<=oldest; end if;
end;
$$;
revoke all on function vmeste_private.room_log(uuid,text,uuid,text,jsonb) from public,anon,authenticated;

create function vmeste_private.log_room_members() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    perform vmeste_private.room_log(new.room_id,
      case when exists(select 1 from public.trip_rooms where id=new.room_id and owner_id=new.user_id)
        then 'room_created' else 'member_joined' end, new.user_id);
  elsif tg_op='DELETE' then
    perform vmeste_private.room_log(old.room_id,
      case when auth.uid()=old.user_id then 'member_left' else 'member_removed' end, old.user_id);
  elsif new.role is distinct from old.role then
    perform vmeste_private.room_log(new.room_id,'role_changed',new.user_id,null,jsonb_build_object('role',new.role));
  end if;
  return null;
end;
$$;
create function vmeste_private.log_room_people() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op in ('UPDATE','DELETE') and (tg_op='DELETE' or old.user_id is distinct from new.user_id) then
    perform vmeste_private.room_log(old.room_id,'person_unlinked',old.user_id,old.person_id);
  end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and old.user_id is distinct from new.user_id) then
    perform vmeste_private.room_log(new.room_id,'person_linked',new.user_id,new.person_id);
  end if;
  return null;
end;
$$;
create function vmeste_private.log_room_claims() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    perform vmeste_private.room_log(old.room_id,'claim_closed',old.user_id,old.person_id);
  else
    perform vmeste_private.room_log(new.room_id,'claim_made',new.user_id,new.person_id);
  end if;
  return null;
end;
$$;
create function vmeste_private.log_room_plan() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.trip is distinct from old.trip then
    perform vmeste_private.room_log(new.id,'plan_published',null,null,jsonb_build_object(
      'events',jsonb_array_length(new.trip->'events'),'people',jsonb_array_length(new.trip->'members')));
  end if;
  return null;
end;
$$;
create function vmeste_private.log_room_invite() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.code_hash is distinct from old.code_hash then
    perform vmeste_private.room_log(new.room_id,'invite_rotated');
  end if;
  return null;
end;
$$;
create function vmeste_private.log_room_files() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then
    perform vmeste_private.room_log(old.room_id,'file_removed',null,null,jsonb_build_object('name',old.name));
  else
    perform vmeste_private.room_log(new.room_id,'file_added',null,null,jsonb_build_object('name',new.name,'size',new.size));
  end if;
  return null;
end;
$$;
revoke all on function vmeste_private.log_room_members(),vmeste_private.log_room_people(),
  vmeste_private.log_room_claims(),vmeste_private.log_room_plan(),vmeste_private.log_room_invite(),
  vmeste_private.log_room_files() from public,anon,authenticated;

create trigger trip_room_members_log after insert or delete or update of role on public.trip_room_members
  for each row execute function vmeste_private.log_room_members();
create trigger trip_room_people_log after insert or update or delete on public.trip_room_people
  for each row execute function vmeste_private.log_room_people();
create trigger trip_room_claims_log after insert or update or delete on public.trip_room_claims
  for each row execute function vmeste_private.log_room_claims();
create trigger trip_rooms_log after update of trip on public.trip_rooms
  for each row execute function vmeste_private.log_room_plan();
create trigger trip_room_invites_log after update of code_hash on vmeste_private.trip_room_invites
  for each row execute function vmeste_private.log_room_invite();
create trigger trip_room_files_log after insert or delete on public.trip_room_files
  for each row execute function vmeste_private.log_room_files();

-- Room detail with roles and files; organizer and admins see all open claims.
create or replace function vmeste_private.room_detail(p_room_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); manager boolean; result jsonb;
begin
  if not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  manager := vmeste_private.room_is_manager(p_room_id,actor);
  select jsonb_build_object('id',r.id,'owner_id',r.owner_id,'trip',r.trip,'revision',r.revision,'updated_at',r.updated_at,
    'members',coalesce((select jsonb_agg(jsonb_build_object('user_id',m.user_id,'joined_at',m.joined_at,
        'display_name',m.display_name,'role',case when m.user_id=r.owner_id then 'owner' else m.role end)
        order by m.joined_at,m.user_id)
      from public.trip_room_members m where m.room_id=r.id),'[]'::jsonb),
    'links',coalesce((select jsonb_agg(jsonb_build_object('person_id',p.person_id,'user_id',p.user_id) order by p.person_id)
      from public.trip_room_people p where p.room_id=r.id),'[]'::jsonb),
    'claims',coalesce((select jsonb_agg(jsonb_build_object('person_id',c.person_id,'user_id',c.user_id,'created_at',c.created_at)
        order by c.created_at,c.user_id)
      from public.trip_room_claims c
      where c.room_id=r.id
        and (manager or c.user_id=actor)
        and exists(select 1 from jsonb_array_elements(r.trip->'members') person where person->>'id'=c.person_id)
        and not exists(select 1 from public.trip_room_people p where p.room_id=r.id
          and (p.person_id=c.person_id or p.user_id=c.user_id))),'[]'::jsonb),
    'files',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'path',f.path,'name',f.name,'size',f.size,
        'mime',f.mime,'uploaded_by',f.uploaded_by,'created_at',f.created_at) order by f.created_at,f.id)
      from public.trip_room_files f where f.room_id=r.id),'[]'::jsonb)) into result
    from public.trip_rooms r where r.id=p_room_id;
  if result is null then raise exception 'ROOM_NOT_FOUND'; end if;
  return result;
end;
$$;
revoke all on function vmeste_private.room_detail(uuid) from public,anon,authenticated;

-- Organizer only: make a member an admin or a reader.
create function public.set_trip_room_member_role(p_room_id uuid,p_user_id uuid,p_role text,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); current public.trip_rooms%rowtype;
begin
  select * into current from public.trip_rooms where id=p_room_id and owner_id=actor for update;
  if not found then raise exception 'ROOM_FORBIDDEN'; end if;
  if p_expected_revision is null or current.revision<>p_expected_revision then raise exception 'ROOM_CONFLICT'; end if;
  if p_role is null or p_role not in ('admin','viewer') or p_user_id is null or p_user_id=actor
  then raise exception 'ROOM_INVALID_ROLE'; end if;
  update public.trip_room_members set role=p_role where room_id=p_room_id and user_id=p_user_id;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  return vmeste_private.room_detail(p_room_id);
end;
$$;

-- Same rules as before, now for the organizer and admins.
create or replace function public.link_trip_room_person(p_room_id uuid,p_person_id text,p_user_id uuid default null,p_expected_revision integer default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); current public.trip_rooms%rowtype;
begin
  select * into current from public.trip_rooms where id=p_room_id for update;
  if not found or not vmeste_private.room_is_manager(p_room_id,actor) then raise exception 'ROOM_FORBIDDEN'; end if;
  if p_expected_revision is null or current.revision<>p_expected_revision then raise exception 'ROOM_CONFLICT'; end if;
  if p_person_id is null or not exists(select 1 from jsonb_array_elements(current.trip->'members') p where p->>'id'=p_person_id)
  then raise exception 'ROOM_LINK_CONFLICT'; end if;
  if p_user_id is null then
    delete from public.trip_room_people where room_id=p_room_id and person_id=p_person_id;
  else
    if not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=p_user_id)
      or exists(select 1 from public.trip_room_people where room_id=p_room_id and user_id=p_user_id and person_id<>p_person_id)
    then raise exception 'ROOM_LINK_CONFLICT'; end if;
    insert into public.trip_room_people(room_id,person_id,user_id) values(p_room_id,p_person_id,p_user_id)
      on conflict(room_id,person_id) do update set user_id=excluded.user_id;
  end if;
  update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  return vmeste_private.room_detail(p_room_id);
end;
$$;

create or replace function public.rotate_trip_room_invite(p_room_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); code text := replace(gen_random_uuid()::text,'-','');
begin
  perform 1 from public.trip_rooms where id=p_room_id for update;
  if not found or not vmeste_private.room_is_manager(p_room_id,actor) then raise exception 'ROOM_FORBIDDEN'; end if;
  update vmeste_private.trip_room_invites set code_hash=sha256(convert_to(code,'UTF8')) where room_id=p_room_id;
  update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  return jsonb_build_object('invite_code',code);
end;
$$;

-- The organizer removes anyone; an admin removes readers only.
create or replace function public.remove_trip_room_member(p_room_id uuid,p_user_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); code text := replace(gen_random_uuid()::text,'-',''); current public.trip_rooms%rowtype;
begin
  select * into current from public.trip_rooms where id=p_room_id for update;
  if not found or not vmeste_private.room_is_manager(p_room_id,actor) then raise exception 'ROOM_FORBIDDEN'; end if;
  if p_user_id=current.owner_id or p_user_id=actor then raise exception 'ROOM_OWNER_CANNOT_LEAVE'; end if;
  if current.owner_id<>actor and exists(select 1 from public.trip_room_members
    where room_id=p_room_id and user_id=p_user_id and role='admin')
  then raise exception 'ROOM_FORBIDDEN'; end if;
  delete from public.trip_room_members where room_id=p_room_id and user_id=p_user_id;
  if found then
    update vmeste_private.trip_room_invites set code_hash=sha256(convert_to(code,'UTF8')) where room_id=p_room_id;
    update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  end if;
  return vmeste_private.room_detail(p_room_id);
end;
$$;

-- Organizer or admin confirms a claim; nobody confirms their own.
create or replace function public.resolve_trip_room_claim(p_room_id uuid,p_user_id uuid,p_accept boolean,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); current public.trip_rooms%rowtype; claimed text;
begin
  select * into current from public.trip_rooms where id=p_room_id for update;
  if not found or not vmeste_private.room_is_manager(p_room_id,actor) or p_user_id=actor
  then raise exception 'ROOM_FORBIDDEN'; end if;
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

-- Organizer/admin: register a file before uploading it to Storage at the
-- returned path. At most 100 files per room.
create function public.add_trip_room_file(p_room_id uuid,p_name text,p_size bigint,p_mime text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); v_id uuid := gen_random_uuid(); v_name text := btrim(coalesce(p_name,''));
begin
  perform 1 from public.trip_rooms where id=p_room_id for update;
  if not found or not vmeste_private.room_is_manager(p_room_id,actor) then raise exception 'ROOM_FORBIDDEN'; end if;
  if char_length(v_name) not between 1 and 200 or v_name ~ '[[:cntrl:]/\\]'
    or p_size is null or p_size not between 1 and 20971520
    or p_mime is null or p_mime not in ('application/pdf','image/jpeg','image/png','image/webp')
  then raise exception 'ROOM_INVALID_FILE'; end if;
  if (select count(*) from public.trip_room_files where room_id=p_room_id)>=100 then raise exception 'ROOM_LIMIT'; end if;
  insert into public.trip_room_files(id,room_id,path,name,size,mime,uploaded_by)
    values(v_id,p_room_id,p_room_id::text||'/'||v_id::text,v_name,p_size,p_mime,actor);
  update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  return vmeste_private.room_detail(p_room_id);
end;
$$;

-- Organizer/admin: forget a file (remove the Storage object first).
create function public.remove_trip_room_file(p_room_id uuid,p_file_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor();
begin
  perform 1 from public.trip_rooms where id=p_room_id for update;
  if not found or not vmeste_private.room_is_manager(p_room_id,actor) then raise exception 'ROOM_FORBIDDEN'; end if;
  delete from public.trip_room_files where room_id=p_room_id and id=p_file_id;
  if found then
    update public.trip_rooms set revision=revision+1,updated_at=clock_timestamp() where id=p_room_id;
  end if;
  return vmeste_private.room_detail(p_room_id);
end;
$$;

-- Organizer/admin: newest log entries first.
create function public.read_trip_room_log(p_room_id uuid,p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); result jsonb;
begin
  if not vmeste_private.room_is_manager(p_room_id,actor)
    or not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_FORBIDDEN'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'actor',l.actor,'action',l.action,'subject',l.subject,
      'person_id',l.person_id,'details',l.details,'created_at',l.created_at) order by l.id desc),'[]'::jsonb) into result
    from (select * from public.trip_room_log where room_id=p_room_id order by id desc
      limit least(greatest(coalesce(p_limit,100),1),200)) l;
  return result;
end;
$$;

-- Storage policy helpers: they reveal only whether the caller may act on a
-- path, never which rooms or files exist.
create function public.can_read_trip_room_file(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(
    select 1 from public.trip_room_files f join public.trip_room_members m on m.room_id=f.room_id
    where f.path=p_path and m.user_id=(select auth.uid()));
$$;
create function public.can_upload_trip_room_file(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(
    select 1 from public.trip_room_files f
    where f.path=p_path and f.uploaded_by=(select auth.uid())
      and vmeste_private.room_is_manager(f.room_id,(select auth.uid())));
$$;
create function public.can_manage_trip_room_file(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and exists(
    select 1 from public.trip_room_files f
    where f.path=p_path and vmeste_private.room_is_manager(f.room_id,(select auth.uid())));
$$;

revoke all on function public.set_trip_room_member_role(uuid,uuid,text,integer),
  public.add_trip_room_file(uuid,text,bigint,text),public.remove_trip_room_file(uuid,uuid),
  public.read_trip_room_log(uuid,integer),public.can_read_trip_room_file(text),
  public.can_upload_trip_room_file(text),public.can_manage_trip_room_file(text) from public,anon;
grant execute on function public.set_trip_room_member_role(uuid,uuid,text,integer),
  public.add_trip_room_file(uuid,text,bigint,text),public.remove_trip_room_file(uuid,uuid),
  public.read_trip_room_log(uuid,integer),public.can_read_trip_room_file(text),
  public.can_upload_trip_room_file(text),public.can_manage_trip_room_file(text) to authenticated;

comment on table public.trip_room_log is 'Room action log written by triggers; read by the organizer and admins.';
comment on table public.trip_room_files is 'Files shared in a room; objects live in the private room-files bucket.';
notify pgrst, 'reload schema';
commit;
