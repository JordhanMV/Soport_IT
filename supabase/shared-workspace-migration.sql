begin;

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('admin', 'editor')),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

insert into public.workspaces (owner_user_id, name, created_by)
select users.id, coalesce(nullif(users.email, ''), 'Inventario compartido'), users.id
from auth.users users
where exists (
  select 1 from public.areas where owner_id = users.id
  union all select 1 from public.people where owner_id = users.id
  union all select 1 from public.equipment where owner_id = users.id
  union all select 1 from public.components where owner_id = users.id
  union all select 1 from public.pending_notes where owner_id = users.id
  union all select 1 from public.maintenance_records where owner_id = users.id
)
on conflict (owner_user_id) do nothing;

insert into public.workspace_members (workspace_id, user_id, role)
select id, owner_user_id, 'admin' from public.workspaces
on conflict (workspace_id, user_id) do nothing;

alter table public.areas add column if not exists workspace_id uuid references public.workspaces(id);
alter table public.people add column if not exists workspace_id uuid references public.workspaces(id);
alter table public.equipment add column if not exists workspace_id uuid references public.workspaces(id);
alter table public.components add column if not exists workspace_id uuid references public.workspaces(id);
alter table public.pending_notes add column if not exists workspace_id uuid references public.workspaces(id);
alter table public.maintenance_records add column if not exists workspace_id uuid references public.workspaces(id);

update public.areas item set workspace_id = workspace.id
from public.workspaces workspace where workspace.owner_user_id = item.owner_id and item.workspace_id is null;
update public.people item set workspace_id = workspace.id
from public.workspaces workspace where workspace.owner_user_id = item.owner_id and item.workspace_id is null;
update public.equipment item set workspace_id = workspace.id
from public.workspaces workspace where workspace.owner_user_id = item.owner_id and item.workspace_id is null;
update public.components item set workspace_id = workspace.id
from public.workspaces workspace where workspace.owner_user_id = item.owner_id and item.workspace_id is null;
update public.pending_notes item set workspace_id = workspace.id
from public.workspaces workspace where workspace.owner_user_id = item.owner_id and item.workspace_id is null;
update public.maintenance_records item set workspace_id = workspace.id
from public.workspaces workspace where workspace.owner_user_id = item.owner_id and item.workspace_id is null;

do $$
begin
  if exists (select 1 from public.areas where workspace_id is null)
    or exists (select 1 from public.people where workspace_id is null)
    or exists (select 1 from public.equipment where workspace_id is null)
    or exists (select 1 from public.components where workspace_id is null)
    or exists (select 1 from public.pending_notes where workspace_id is null)
    or exists (select 1 from public.maintenance_records where workspace_id is null) then
    raise exception 'Could not assign every existing record to a workspace.';
  end if;
end $$;

alter table public.areas alter column workspace_id set not null;
alter table public.people alter column workspace_id set not null;
alter table public.equipment alter column workspace_id set not null;
alter table public.components alter column workspace_id set not null;
alter table public.pending_notes alter column workspace_id set not null;
alter table public.maintenance_records alter column workspace_id set not null;

do $$
declare
  conflict_name text;
begin
  select lower(name) into conflict_name
  from public.areas
  where deleted_at is null
  group by workspace_id, lower(name)
  having count(*) > 1
  limit 1;
  if conflict_name is not null then
    raise exception 'Duplicate area name must be resolved before workspace migration: %', conflict_name;
  end if;

  select lower(asset_tag) into conflict_name
  from public.equipment
  where deleted_at is null
  group by workspace_id, lower(asset_tag)
  having count(*) > 1
  limit 1;
  if conflict_name is not null then
    raise exception 'Duplicate equipment identifier must be resolved before workspace migration: %', conflict_name;
  end if;
end $$;

alter table public.areas drop constraint if exists areas_owner_id_name_key;
alter table public.equipment drop constraint if exists equipment_owner_id_asset_tag_key;
create unique index if not exists areas_workspace_name_unique
  on public.areas (workspace_id, lower(name)) where deleted_at is null;
create unique index if not exists equipment_workspace_asset_tag_unique
  on public.equipment (workspace_id, lower(asset_tag)) where deleted_at is null;

create or replace function public.is_workspace_member(target_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = target_workspace and user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_workspace_member(uuid) from public, anon;
grant execute on function public.is_workspace_member(uuid) to authenticated;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.areas enable row level security;
alter table public.people enable row level security;
alter table public.equipment enable row level security;
alter table public.components enable row level security;
alter table public.pending_notes enable row level security;
alter table public.maintenance_records enable row level security;

drop policy if exists areas_owner on public.areas;
drop policy if exists people_owner on public.people;
drop policy if exists equipment_owner on public.equipment;
drop policy if exists components_owner on public.components;
drop policy if exists pending_notes_owner on public.pending_notes;
drop policy if exists maintenance_records_owner on public.maintenance_records;
drop policy if exists workspaces_member_select on public.workspaces;
drop policy if exists workspace_members_member_select on public.workspace_members;
drop policy if exists areas_workspace_access on public.areas;
drop policy if exists people_workspace_access on public.people;
drop policy if exists equipment_workspace_access on public.equipment;
drop policy if exists components_workspace_access on public.components;
drop policy if exists pending_notes_workspace_access on public.pending_notes;
drop policy if exists maintenance_records_workspace_access on public.maintenance_records;

create policy workspaces_member_select on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));
create policy workspace_members_member_select on public.workspace_members
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy areas_workspace_access on public.areas
  for all to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy people_workspace_access on public.people
  for all to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy equipment_workspace_access on public.equipment
  for all to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy components_workspace_access on public.components
  for all to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy pending_notes_workspace_access on public.pending_notes
  for all to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
create policy maintenance_records_workspace_access on public.maintenance_records
  for all to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.workspaces, public.workspace_members,
  public.areas, public.people, public.equipment, public.components, public.pending_notes, public.maintenance_records to authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on public.workspaces, public.workspace_members,
  public.areas, public.people, public.equipment, public.components, public.pending_notes, public.maintenance_records to service_role;
grant execute on function public.is_workspace_member(uuid) to authenticated;

create or replace function public.ensure_user_workspace()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_workspace_id uuid;
begin
  if current_user_id is null then
    raise exception 'Authentication is required.';
  end if;

  select workspace_id into current_workspace_id
  from public.workspace_members
  where user_id = current_user_id
  order by case role when 'admin' then 0 else 1 end
  limit 1;

  if current_workspace_id is not null then
    return current_workspace_id;
  end if;

  insert into public.workspaces (owner_user_id, name, created_by)
  select current_user_id, coalesce(nullif(email, ''), 'Inventario compartido'), current_user_id
  from auth.users where id = current_user_id
  on conflict (owner_user_id) do update set owner_user_id = excluded.owner_user_id
  returning id into current_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (current_workspace_id, current_user_id, 'admin')
  on conflict (workspace_id, user_id) do nothing;

  return current_workspace_id;
end;
$$;

revoke all on function public.ensure_user_workspace() from public, anon;
grant execute on function public.ensure_user_workspace() to authenticated;

create or replace function public.merge_invited_member_workspace(source_workspace uuid, target_workspace uuid, member_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  conflicting_value text;
  source_member_count integer;
begin
  if source_workspace = target_workspace then
    return;
  end if;

  if not exists (
    select 1 from public.workspace_members
    where workspace_id = source_workspace and user_id = member_user
  ) then
    raise exception 'The invited account has no existing workspace membership.';
  end if;

  select count(*) into source_member_count from public.workspace_members where workspace_id = source_workspace;
  if source_member_count > 1 then
    raise exception 'The invited account belongs to a workspace with other members; merge it manually first.';
  end if;

  select source.name into conflicting_value
  from public.areas source
  join public.areas target on target.workspace_id = target_workspace and lower(target.name) = lower(source.name)
  where source.workspace_id = source_workspace and source.deleted_at is null and target.deleted_at is null
  limit 1;
  if conflicting_value is not null then
    raise exception 'Area name conflict: %', conflicting_value using errcode = '23505';
  end if;

  select source.asset_tag into conflicting_value
  from public.equipment source
  join public.equipment target on target.workspace_id = target_workspace and lower(target.asset_tag) = lower(source.asset_tag)
  where source.workspace_id = source_workspace and source.deleted_at is null and target.deleted_at is null
  limit 1;
  if conflicting_value is not null then
    raise exception 'Equipment identifier conflict: %', conflicting_value using errcode = '23505';
  end if;

  update public.areas set workspace_id = target_workspace where workspace_id = source_workspace;
  update public.people set workspace_id = target_workspace where workspace_id = source_workspace;
  update public.equipment set workspace_id = target_workspace where workspace_id = source_workspace;
  update public.components set workspace_id = target_workspace where workspace_id = source_workspace;
  update public.pending_notes set workspace_id = target_workspace where workspace_id = source_workspace;
  update public.maintenance_records set workspace_id = target_workspace where workspace_id = source_workspace;
  update public.workspace_members set workspace_id = target_workspace where workspace_id = source_workspace;
  delete from public.workspaces where id = source_workspace;
end;
$$;

revoke all on function public.merge_invited_member_workspace(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.merge_invited_member_workspace(uuid, uuid, uuid) to service_role;

commit;
