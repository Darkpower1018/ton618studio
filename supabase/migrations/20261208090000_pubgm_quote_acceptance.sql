create or replace function public.accept_pubgm_quote(
  p_quote_id uuid,
  p_customer_discord_id text
)
returns table (
  order_id uuid,
  order_number text,
  quote_amount numeric,
  studio_fee_amount numeric,
  booster_payout_amount numeric
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_quote public.pubgm_quotes%rowtype;
  v_fee numeric(12,2);
begin
  select q.order_id into v_order_id
  from public.pubgm_quotes as q
  where q.id = p_quote_id;

  if v_order_id is null then
    raise exception '報價不存在。' using errcode = 'P0002';
  end if;

  -- Lock the order before the quote to keep acceptance and booster release lock order consistent.
  select o.* into v_order
  from public.orders as o
  where o.id = v_order_id
  for update;

  select q.* into v_quote
  from public.pubgm_quotes as q
  where q.id = p_quote_id
  for update;

  if not found or v_quote.status <> 'pending' then
    raise exception '報價已失效或已回覆。' using errcode = '40001';
  end if;
  if v_order.order_type <> 'pubgm_boost'
     or v_order.status <> 'pending'
     or v_order.payment_status <> 'unpaid'
     or v_order.accepted_quote_id is not null
     or v_order.booster_release_requested
     or v_order.assigned_booster_discord_id is distinct from v_quote.booster_discord_id
     or v_order.customer_discord_id is distinct from p_customer_discord_id then
    raise exception '訂單狀態已變更，無法接受這個報價。' using errcode = '42501';
  end if;
  if v_quote.currency <> 'HKD' or v_quote.amount <= 0 then
    raise exception '報價金額無效。' using errcode = '22023';
  end if;

  v_fee := round(v_quote.amount * 0.05, 2);

  update public.pubgm_quotes as q
  set status = case when q.id = p_quote_id then 'accepted' else 'rejected' end,
      accepted_at = case when q.id = p_quote_id then now() else q.accepted_at end,
      updated_at = now()
  where q.order_id = v_order_id and q.status = 'pending';

  update public.orders as o
  set accepted_quote_id = p_quote_id,
      price = v_quote.amount,
      original_price = v_quote.amount,
      discount_amount = 0,
      studio_fee_amount = v_fee,
      booster_payout_amount = v_quote.amount - v_fee,
      booster_release_requested = false
  where o.id = v_order_id;

  insert into public.order_audit_events (
    order_id, actor_user_id, actor_type, event_type, details
  ) values (
    v_order_id, v_order.user_id, 'customer', 'pubgm_quote_accepted',
    jsonb_build_object('quote_id', p_quote_id, 'amount', v_quote.amount,
      'studio_fee_amount', v_fee, 'booster_payout_amount', v_quote.amount - v_fee)
  );

  return query select v_order_id, v_order.order_number, v_quote.amount,
    v_fee, v_quote.amount - v_fee;
end;
$$;

revoke all on function public.accept_pubgm_quote(uuid, text) from public, anon, authenticated;
grant execute on function public.accept_pubgm_quote(uuid, text) to service_role;

create or replace function public.reject_pubgm_quote(
  p_quote_id uuid,
  p_customer_discord_id text
)
returns table (order_id uuid, order_number text, quote_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order_id uuid;
  v_order public.orders%rowtype;
  v_quote public.pubgm_quotes%rowtype;
begin
  select q.order_id into v_order_id
  from public.pubgm_quotes as q
  where q.id = p_quote_id;
  if v_order_id is null then
    raise exception '報價不存在。' using errcode = 'P0002';
  end if;

  -- Use the same order-then-quote lock sequence as acceptance and release paths.
  select o.* into v_order
  from public.orders as o
  where o.id = v_order_id
  for update;

  select q.* into v_quote
  from public.pubgm_quotes as q
  where q.id = p_quote_id
  for update;

  if not found or v_quote.status <> 'pending' then
    raise exception '報價已失效或已回覆。' using errcode = '40001';
  end if;
  if v_order.order_type <> 'pubgm_boost'
     or v_order.status <> 'pending'
     or v_order.payment_status <> 'unpaid'
     or v_order.accepted_quote_id is not null
     or v_order.booster_release_requested
     or v_order.assigned_booster_discord_id is distinct from v_quote.booster_discord_id
     or v_order.customer_discord_id is distinct from p_customer_discord_id then
    raise exception '訂單狀態已變更，無法回覆這個報價。' using errcode = '42501';
  end if;

  update public.pubgm_quotes as q
  set status = 'rejected', updated_at = now()
  where q.id = p_quote_id and q.status = 'pending';

  insert into public.order_audit_events (
    order_id, actor_user_id, actor_type, event_type, details
  ) values (
    v_order_id, v_order.user_id, 'customer', 'pubgm_quote_rejected',
    jsonb_build_object('quote_id', p_quote_id, 'booster_discord_id', v_quote.booster_discord_id)
  );

  return query select v_order_id, v_order.order_number, p_quote_id;
end;
$$;

revoke all on function public.reject_pubgm_quote(uuid, text) from public, anon, authenticated;
grant execute on function public.reject_pubgm_quote(uuid, text) to service_role;
