-- TON618 Studio: quote-based PUBG orders, manual invoices, refunds and customer wallet.
-- This migration is committed to the development branch only. It is NOT applied to Supabase.

alter table public.orders
  add column if not exists order_type text not null default 'standard',
  add column if not exists assigned_booster_discord_id text,
  add column if not exists discord_channel_id text,
  add column if not exists discord_claim_message_id text,
  add column if not exists payment_provider text,
  add column if not exists paypal_capture_id text,
  add column if not exists paid_at timestamptz,
  add column if not exists studio_fee_amount numeric(12,2) not null default 0,
  add column if not exists booster_payout_amount numeric(12,2) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_order_type_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_order_type_check
      check (order_type in ('standard', 'pubgm_boost', 'manual'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_fee_amounts_nonnegative'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_fee_amounts_nonnegative
      check (studio_fee_amount >= 0 and booster_payout_amount >= 0);
  end if;
end $$;

create table if not exists public.pubgm_quotes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  booster_discord_id text not null,
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'HKD' check (currency = 'HKD'),
  note text not null default '',
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected', 'withdrawn', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  constraint pubgm_quotes_order_booster_unique unique (order_id, booster_discord_id)
);

create unique index if not exists pubgm_quotes_one_accepted_per_order
  on public.pubgm_quotes(order_id)
  where status = 'accepted';

alter table public.orders
  add column if not exists accepted_quote_id uuid
  references public.pubgm_quotes(id) on delete set null;

create table if not exists public.customer_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  currency text not null default 'HKD' check (currency = 'HKD'),
  balance numeric(12,2) not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  refund_id uuid,
  transaction_type text not null check (transaction_type in ('credit', 'debit')),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'HKD' check (currency = 'HKD'),
  balance_after numeric(12,2) not null check (balance_after >= 0),
  description text not null default '',
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.order_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete restrict,
  user_id uuid references auth.users(id) on delete set null,
  method text not null check (method in ('original', 'wallet')),
  amount numeric(12,2) not null check (amount > 0),
  currency text not null default 'HKD' check (currency = 'HKD'),
  reason text not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'succeeded', 'failed')),
  provider text,
  provider_refund_id text,
  idempotency_key text not null unique,
  created_by uuid references auth.users(id) on delete set null,
  processed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.wallet_transactions
  drop constraint if exists wallet_transactions_refund_id_fkey;
alter table public.wallet_transactions
  add constraint wallet_transactions_refund_id_fkey
  foreign key (refund_id) references public.order_refunds(id) on delete set null;

create index if not exists pubgm_quotes_order_id_created_at_idx
  on public.pubgm_quotes(order_id, created_at desc);
create index if not exists order_refunds_order_id_created_at_idx
  on public.order_refunds(order_id, created_at desc);
create index if not exists wallet_transactions_user_id_created_at_idx
  on public.wallet_transactions(user_id, created_at desc);

create table if not exists public.order_audit_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_type text not null check (actor_type in ('customer', 'booster', 'admin', 'system')),
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists order_audit_events_order_id_created_at_idx
  on public.order_audit_events(order_id, created_at desc);

-- No browser/client writes: all mutations must go through authenticated server-side APIs or the bot.
-- Explicit grants are required for newly-created tables in Supabase's Data API.
grant all on public.pubgm_quotes to service_role;
grant all on public.customer_wallets to service_role;
grant all on public.wallet_transactions to service_role;
grant all on public.order_refunds to service_role;
grant all on public.order_audit_events to service_role;
alter table public.pubgm_quotes enable row level security;
alter table public.customer_wallets enable row level security;
alter table public.wallet_transactions enable row level security;
alter table public.order_refunds enable row level security;
alter table public.order_audit_events enable row level security;

revoke all on public.pubgm_quotes from anon, authenticated;
revoke all on public.customer_wallets from anon, authenticated;
revoke all on public.wallet_transactions from anon, authenticated;
revoke all on public.order_refunds from anon, authenticated;
revoke all on public.order_audit_events from anon, authenticated;

grant select on public.customer_wallets to authenticated;
grant select on public.wallet_transactions to authenticated;
grant select on public.order_refunds to authenticated;

drop policy if exists "Customers can read own wallet" on public.customer_wallets;
create policy "Customers can read own wallet"
  on public.customer_wallets for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Customers can read own wallet transactions" on public.wallet_transactions;
create policy "Customers can read own wallet transactions"
  on public.wallet_transactions for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Customers can read own refunds" on public.order_refunds;
create policy "Customers can read own refunds"
  on public.order_refunds for select to authenticated
  using (auth.uid() = user_id);

comment on column public.orders.order_type is
  'standard=existing services; pubgm_boost=booster-quoted PUBG order; manual=admin-created custom invoice.';
comment on column public.orders.studio_fee_amount is
  'TON618 Studio 5 percent share of the currently retained paid amount, recalculated after refunds.';
comment on column public.orders.booster_payout_amount is
  'Booster share of the currently retained paid amount, recalculated after refunds.';
comment on table public.pubgm_quotes is
  'Booster-submitted quotes for PUBG orders. Only one quote may be accepted per order.';
comment on table public.order_refunds is
  'Admin-managed full or partial refunds through original payment method or TON618 wallet.';
comment on table public.order_audit_events is
  'Append-only audit trail for customer, booster, admin and system order actions.';
