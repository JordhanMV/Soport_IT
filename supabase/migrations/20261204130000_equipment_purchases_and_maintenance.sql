begin;

alter table public.equipment
  add column if not exists purchase_date date,
  add column if not exists supplier text not null default '',
  add column if not exists purchase_price numeric(12, 2) check (purchase_price is null or purchase_price >= 0),
  add column if not exists warranty_expiry_date date;

create table if not exists public.maintenance_records (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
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

create index if not exists maintenance_records_workspace_date_idx
  on public.maintenance_records (workspace_id, maintenance_date desc)
  where deleted_at is null;

alter table public.maintenance_records enable row level security;
drop policy if exists maintenance_records_workspace_access on public.maintenance_records;
create policy maintenance_records_workspace_access on public.maintenance_records
  for all to authenticated using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

grant select, insert, update, delete on public.maintenance_records to authenticated, service_role;

commit;
