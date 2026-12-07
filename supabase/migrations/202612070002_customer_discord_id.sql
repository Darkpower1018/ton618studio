alter table public.orders
  add column if not exists customer_discord_id text;

comment on column public.orders.customer_discord_id is
  'Discord user snowflake ID supplied by customer for PUBG Mobile booster order coordination.';
