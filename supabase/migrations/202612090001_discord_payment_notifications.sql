alter table public.orders add column if not exists discord_payment_notified_at timestamptz;
update public.orders set discord_payment_notified_at = now() where payment_status = 'paid' and discord_payment_notified_at is null;
