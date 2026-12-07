create table if not exists public.pubgm_order_controls (
  service text primary key check (service in ('rank', 'peak')),
  accepting boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.pubgm_order_controls (service, accepting)
values ('rank', true), ('peak', true)
on conflict (service) do nothing;

alter table public.pubgm_order_controls enable row level security;

revoke all on table public.pubgm_order_controls from anon, authenticated;
grant all on table public.pubgm_order_controls to service_role;
