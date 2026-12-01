alter table public.equipment
  add column if not exists ip_address text not null default '';
