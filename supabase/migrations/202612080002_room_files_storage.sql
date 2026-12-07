begin;

-- Private Storage bucket for room files. Requires 202612080001_room_roles_audit.
-- Nothing is public: members read through short-lived signed links, and only
-- the organizer or an admin uploads (to a path registered first with
-- add_trip_room_file) or deletes.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('room-files','room-files',false,20971520,
  array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "room files: members read" on storage.objects;
drop policy if exists "room files: managers upload" on storage.objects;
drop policy if exists "room files: managers delete" on storage.objects;

create policy "room files: members read" on storage.objects for select to authenticated
  using (bucket_id='room-files' and public.can_read_trip_room_file(name));
create policy "room files: managers upload" on storage.objects for insert to authenticated
  with check (bucket_id='room-files' and public.can_upload_trip_room_file(name));
create policy "room files: managers delete" on storage.objects for delete to authenticated
  using (bucket_id='room-files' and public.can_manage_trip_room_file(name));

commit;
