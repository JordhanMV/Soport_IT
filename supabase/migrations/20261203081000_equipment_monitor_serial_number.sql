alter table public.equipment
  add column if not exists serial_number text not null default '';
