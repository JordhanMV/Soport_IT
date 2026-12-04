create table if not exists public.areas (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(owner_id, name)
);

create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  email text not null default '',
  phone text not null default '',
  area_id uuid references public.areas(id) on delete set null,
  status text not null default 'Activo' check (status in ('Activo', 'Inactivo')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.equipment (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_tag text not null,
  person_id uuid references public.people(id) on delete set null,
  device_type text not null default 'Escritorio'
    check (device_type in ('Laptop', 'Escritorio', 'Impresora', 'Monitor')),
  laptop_brand text not null default '',
  serial_number text not null default '',
  purchase_date date,
  supplier text not null default '',
  purchase_price numeric(12, 2) check (purchase_price is null or purchase_price >= 0),
  warranty_expiry_date date,
  ip_address text not null default '',
  processor text not null default '',
  memory_gb integer check (memory_gb is null or memory_gb >= 0),
  graphics_card text not null default '',
  disk_capacity_gb integer check (disk_capacity_gb is null or disk_capacity_gb >= 0),
  disk_type text check (disk_type is null or disk_type in ('SSD', 'HDD')),
  operating_system text check (operating_system is null or operating_system in ('Windows 10', 'Windows 11')),
  maintenance_done boolean not null default false,
  last_maintenance_date date,
  status text not null default 'Operativo'
    check (status in ('Operativo', 'Mantenimiento', 'Baja')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique(owner_id, asset_tag)
);

create table if not exists public.components (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  category text not null,
  brand text not null default '',
  model text not null default '',
  serial_number text not null default '',
  equipment_id uuid references public.equipment(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.pending_notes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  content text not null default '',
  completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  equipment_id uuid references public.equipment(id) on delete set null,
  maintenance_date date not null,
  maintenance_type text not null check (maintenance_type in ('Preventivo', 'Correctivo')),
  technician text not null default '',
  description text not null,
  cost numeric(12, 2) check (cost is null or cost >= 0),
  next_maintenance_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

alter table public.areas enable row level security;
alter table public.people enable row level security;
alter table public.equipment enable row level security;
alter table public.components enable row level security;
alter table public.pending_notes enable row level security;
alter table public.maintenance_records enable row level security;

create policy "areas_owner" on public.areas
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "people_owner" on public.people
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "equipment_owner" on public.equipment
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "components_owner" on public.components
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "pending_notes_owner" on public.pending_notes
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "maintenance_records_owner" on public.maintenance_records
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

grant usage on schema public to authenticated;
grant select, insert, update, delete on table
  public.areas,
  public.people,
  public.equipment,
  public.components,
  public.pending_notes,
  public.maintenance_records
to authenticated;

create table if not exists public.support_reports (
  id uuid primary key default gen_random_uuid(),
  folio text not null unique,
  area text not null,
  requester_name text not null,
  equipment_asset text not null,
  urgency text not null check (urgency in ('Alta', 'Media', 'Baja')),
  description text not null,
  status text not null default 'Pendiente'
    check (status in ('Pendiente', 'En revision', 'Resuelto')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.support_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'support' check (role in ('support', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.support_reports enable row level security;
alter table public.support_staff enable row level security;
revoke all on table public.support_reports from anon, authenticated;
revoke all on table public.support_staff from anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update on table public.support_reports to service_role;
grant select on table public.support_staff to service_role;

create or replace function public.set_support_report_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists support_reports_set_updated_at on public.support_reports;
create trigger support_reports_set_updated_at
before update on public.support_reports
for each row execute function public.set_support_report_updated_at();

create index if not exists support_reports_created_at_idx
  on public.support_reports (created_at desc);
create index if not exists support_reports_status_idx
  on public.support_reports (status);
