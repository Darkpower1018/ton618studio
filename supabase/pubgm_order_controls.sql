-- TON618 Studio: independent PUBGM boost order controls.
-- Run this migration in the Supabase SQL Editor before enabling the feature.

create table if not exists public.studio_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint studio_settings_allowed_keys check (
    key in ('pubgm_rank_accepting', 'pubgm_peak_accepting')
  )
);

alter table public.studio_settings enable row level security;

-- Only the server-side service role accesses this table.
revoke all on table public.studio_settings from anon, authenticated;
grant all on table public.studio_settings to service_role;

insert into public.studio_settings (key, value)
values
  ('pubgm_rank_accepting', 'true'::jsonb),
  ('pubgm_peak_accepting', 'true'::jsonb)
on conflict (key) do nothing;
