begin;

-- Shared expenses of a room. Requires 202612080001_room_roles_audit.
--
-- Every member adds expenses and sees all of them. An expense is changed or
-- deleted by the member who added it, the organizer or an admin. Each expense
-- has its own revision, so two people never overwrite each other's entries.
-- Expenses do not touch trip_rooms.revision: plan updates are unaffected.
create table public.trip_room_expenses (
  room_id uuid not null references public.trip_rooms(id) on delete cascade,
  id text not null check (char_length(id) between 1 and 100),
  data jsonb not null,
  -- Names of the people in this expense when it was saved: the organizer may
  -- remove a person from the plan while their debts are still open.
  people jsonb not null,
  created_by uuid not null,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(room_id,id)
);
alter table public.trip_room_expenses enable row level security;
revoke all on public.trip_room_expenses from public,anon,authenticated;

-- Grows with every change, so an unchanged list is not sent again.
create table vmeste_private.trip_room_expense_books (
  room_id uuid primary key references public.trip_rooms(id) on delete cascade,
  version bigint not null default 1
);
alter table vmeste_private.trip_room_expense_books enable row level security;
revoke all on vmeste_private.trip_room_expense_books from public,anon,authenticated;

-- Ids of deleted expenses. A phone that did not get the answer repeats its
-- "add": without this list the deleted expense would come back for everybody.
create table vmeste_private.trip_room_expense_deleted (
  room_id uuid not null references public.trip_rooms(id) on delete cascade,
  id text not null,
  primary key(room_id,id)
);
alter table vmeste_private.trip_room_expense_deleted enable row level security;
revoke all on vmeste_private.trip_room_expense_deleted from public,anon,authenticated;

create function vmeste_private.room_expense_valid(value jsonb,person_ids text[]) returns boolean
language plpgsql stable set search_path='' as $$
begin
  if jsonb_typeof(value) is distinct from 'object'
    or not(value ?& array['id','title','amount','currency','paidBy','splitAmong','date'])
    or exists(select 1 from jsonb_object_keys(value) k
      where k not in ('id','title','amount','currency','paidBy','splitAmong','date','kind'))
    or not vmeste_private.room_string(value->'id',1,100)
    or not vmeste_private.room_string(value->'title',1,160)
    -- btrim knows only the ordinary space; an app that sees an empty title
    -- would refuse the expense.
    or regexp_replace(value->>'title',
      '[\s\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]','','g')=''
    or jsonb_typeof(value->'amount') is distinct from 'number'
    or coalesce(value->>'currency','') !~ '^[A-Z]{3}$'
    or not vmeste_private.room_string(value->'paidBy',1,100)
    or jsonb_typeof(value->'splitAmong') is distinct from 'array'
    or coalesce(value->>'date','') !~ '^\d{4}-\d{2}-\d{2}$'
    or (value ? 'kind' and value->'kind'<>'"repayment"'::jsonb)
  then return false; end if;
  if (value->>'amount')::numeric<>trunc((value->>'amount')::numeric)
    or (value->>'amount')::numeric not between 1 and 10000000000
    or (value->>'date')::date is null
    or jsonb_array_length(value->'splitAmong') not between 1 and 50
    or exists(select 1 from jsonb_array_elements(value->'splitAmong') p
      where not vmeste_private.room_string(p,1,100) or not(p #>> '{}'=any(person_ids)))
    or (select count(*)<>count(distinct p) from jsonb_array_elements(value->'splitAmong') p)
    or not(value->>'paidBy'=any(person_ids))
  then return false; end if;
  return true;
exception when others then return false;
end;
$$;
revoke all on function vmeste_private.room_expense_valid(jsonb,text[]) from public,anon,authenticated;

create function vmeste_private.room_expense_row(p_room_id uuid,p_id text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('expense',e.data,'people',e.people,'created_by',e.created_by,
      'author',m.display_name,'revision',e.revision)
    from public.trip_room_expenses e
    left join public.trip_room_members m on m.room_id=e.room_id and m.user_id=e.created_by
    where e.room_id=p_room_id and e.id=p_id;
$$;
create function vmeste_private.room_expenses_changed(p_room_id uuid) returns void
language sql security definer set search_path='' as $$
  insert into vmeste_private.trip_room_expense_books(room_id) values(p_room_id)
    on conflict(room_id) do update set version=vmeste_private.trip_room_expense_books.version+1;
$$;
revoke all on function vmeste_private.room_expense_row(uuid,text),
  vmeste_private.room_expenses_changed(uuid) from public,anon,authenticated;

-- The list shows who added an expense: a new name has to reach the others.
create function vmeste_private.room_expense_authors_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' or new.display_name is distinct from old.display_name then
    update vmeste_private.trip_room_expense_books set version=version+1 where room_id=old.room_id;
  end if;
  return null;
end;
$$;
revoke all on function vmeste_private.room_expense_authors_changed() from public,anon,authenticated;
create trigger trip_room_expense_authors after delete or update of display_name on public.trip_room_members
  for each row execute function vmeste_private.room_expense_authors_changed();

-- "expenses" is null when nothing changed since p_version.
create function public.list_trip_room_expenses(p_room_id uuid,p_version bigint default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); v_version bigint; result jsonb;
begin
  if not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  select coalesce((select version from vmeste_private.trip_room_expense_books where room_id=p_room_id),0) into v_version;
  if v_version=0 or v_version is distinct from p_version then
    select coalesce(jsonb_agg(vmeste_private.room_expense_row(e.room_id,e.id) order by e.created_at,e.id),'[]'::jsonb)
      into result from public.trip_room_expenses e where e.room_id=p_room_id;
  end if;
  return jsonb_build_object('version',v_version,'manager',vmeste_private.room_is_manager(p_room_id,actor),
    -- A trip may have two rooms: every device then picks the one with more people.
    'members',(select count(*) from public.trip_room_members where room_id=p_room_id),
    'expenses',result);
end;
$$;

-- p_expected_revision: 0 for a new expense, otherwise the revision being
-- replaced. Sending the same content again changes nothing: a phone that lost
-- the answer may safely repeat the call. For the same reason 0 also means "the
-- one I have just added and nobody has changed since".
create function public.save_trip_room_expense(p_room_id uuid,p_expense jsonb,p_expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); v_trip jsonb; existing public.trip_room_expenses%rowtype;
  known jsonb; v_people jsonb;
begin
  select trip into v_trip from public.trip_rooms where id=p_room_id for update;
  if not found or not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  select * into existing from public.trip_room_expenses where room_id=p_room_id and id=p_expense->>'id';
  if existing.id is not null then
    if existing.data=p_expense then return vmeste_private.room_expense_row(p_room_id,existing.id); end if;
    if existing.created_by<>actor and not vmeste_private.room_is_manager(p_room_id,actor)
    then raise exception 'ROOM_EXPENSE_FORBIDDEN'; end if;
    if existing.revision is distinct from p_expected_revision
      and not(coalesce(p_expected_revision=0,false) and existing.created_by=actor and existing.revision=1)
    then raise exception 'ROOM_CONFLICT'; end if;
  elsif p_expected_revision is distinct from 0
    or exists(select 1 from vmeste_private.trip_room_expense_deleted where room_id=p_room_id and id=p_expense->>'id')
  then raise exception 'ROOM_CONFLICT';
  end if;
  -- Current names win; people already in this expense stay allowed.
  select coalesce(existing.people,'{}'::jsonb)||coalesce(jsonb_object_agg(p->>'id',p->>'name'),'{}'::jsonb)
    into known from jsonb_array_elements(v_trip->'members') p;
  -- The debt of a person removed from the plan can still be paid back.
  if p_expense->>'kind'='repayment' then
    select coalesce(jsonb_object_agg(k,v),'{}'::jsonb)||known into known from (
      select distinct on (person.key) person.key as k,person.value as v
        from public.trip_room_expenses e cross join lateral jsonb_each(e.people) person
        where e.room_id=p_room_id order by person.key,e.updated_at desc) earlier;
  end if;
  if not vmeste_private.room_expense_valid(p_expense,array(select jsonb_object_keys(known)))
  then raise exception 'ROOM_INVALID_EXPENSE'; end if;
  select jsonb_object_agg(k,known->k) into v_people from (
    select p_expense->>'paidBy' as k union select jsonb_array_elements_text(p_expense->'splitAmong')) used;
  if existing.id is not null then
    update public.trip_room_expenses set data=p_expense,people=v_people,revision=revision+1,updated_at=clock_timestamp()
      where room_id=p_room_id and id=existing.id;
  else
    if (select count(*) from public.trip_room_expenses where room_id=p_room_id)>=1000 then raise exception 'ROOM_LIMIT'; end if;
    insert into public.trip_room_expenses(room_id,id,data,people,created_by)
      values(p_room_id,p_expense->>'id',p_expense,v_people,actor);
  end if;
  perform vmeste_private.room_expenses_changed(p_room_id);
  return vmeste_private.room_expense_row(p_room_id,p_expense->>'id');
end;
$$;

-- Deleting what is already gone succeeds, so the call may be repeated.
create function public.delete_trip_room_expense(p_room_id uuid,p_id text,p_expected_revision integer) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid := vmeste_private.room_actor(); existing public.trip_room_expenses%rowtype;
begin
  perform 1 from public.trip_rooms where id=p_room_id for update;
  if not found or not exists(select 1 from public.trip_room_members where room_id=p_room_id and user_id=actor)
  then raise exception 'ROOM_NOT_FOUND'; end if;
  select * into existing from public.trip_room_expenses where room_id=p_room_id and id=p_id;
  if existing.id is null then
    -- A slow "add" of the same phone may still be on its way.
    if p_expected_revision=0 and char_length(p_id) between 1 and 100 then
      insert into vmeste_private.trip_room_expense_deleted(room_id,id) values(p_room_id,p_id) on conflict do nothing;
    end if;
    return;
  end if;
  if existing.created_by<>actor and not vmeste_private.room_is_manager(p_room_id,actor)
  then raise exception 'ROOM_EXPENSE_FORBIDDEN'; end if;
  if existing.revision is distinct from p_expected_revision
    and not(coalesce(p_expected_revision=0,false) and existing.created_by=actor and existing.revision=1)
  then raise exception 'ROOM_CONFLICT'; end if;
  delete from public.trip_room_expenses where room_id=p_room_id and id=p_id;
  insert into vmeste_private.trip_room_expense_deleted(room_id,id) values(p_room_id,p_id) on conflict do nothing;
  perform vmeste_private.room_expenses_changed(p_room_id);
end;
$$;

revoke all on function public.list_trip_room_expenses(uuid,bigint),
  public.save_trip_room_expense(uuid,jsonb,integer),
  public.delete_trip_room_expense(uuid,text,integer) from public,anon;
grant execute on function public.list_trip_room_expenses(uuid,bigint),
  public.save_trip_room_expense(uuid,jsonb,integer),
  public.delete_trip_room_expense(uuid,text,integer) to authenticated;

comment on table public.trip_room_expenses is 'Shared expenses of a room; read and written only through the *_trip_room_expense(s) functions.';
notify pgrst, 'reload schema';
commit;
