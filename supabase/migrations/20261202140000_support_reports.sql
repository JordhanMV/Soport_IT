begin;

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

-- Public visitors and ordinary authenticated users receive no table access.
-- The support Edge Function authenticates staff and uses the server-only role.
revoke all on table public.support_reports from anon, authenticated;
revoke all on table public.support_staff from anon, authenticated;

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

grant usage on schema public to service_role;
grant select, insert, update on table public.support_reports to service_role;
grant select on table public.support_staff to service_role;

commit;
