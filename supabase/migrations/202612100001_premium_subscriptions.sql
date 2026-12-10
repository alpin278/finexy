-- Finexy Premium: subscriptions, premium gates, Mayar billing support.
-- Harga terkunci: Gratis; Premium Rp19.000/bulan; Rp149.000/tahun; Seumur hidup Rp249.000.
begin;

create table if not exists public.subscriptions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','premium_monthly','premium_yearly','lifetime')),
  status text not null default 'active' check (status in ('active','past_due','canceled','expired')),
  current_period_start timestamptz,
  current_period_end timestamptz,
  mayar_customer_id text,
  mayar_subscription_id text,
  mayar_product_id text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'mayar',
  event_id text not null unique,
  event_type text not null,
  user_id uuid references public.profiles(id) on delete set null,
  plan text,
  amount numeric,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.telegram_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  command_count integer not null default 0 check (command_count >= 0),
  primary key (user_id, month)
);

alter table public.subscriptions enable row level security;
alter table public.payment_events enable row level security;
alter table public.telegram_usage enable row level security;

drop policy if exists subscriptions_owner_select on public.subscriptions;
create policy subscriptions_owner_select on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists telegram_usage_owner_select on public.telegram_usage;
create policy telegram_usage_owner_select on public.telegram_usage
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on table public.payment_events from public, anon, authenticated;

create or replace function public.is_premium(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.subscriptions s
    where s.user_id = p_user
      and s.status in ('active','canceled')
      and (
        s.plan = 'lifetime'
        or (s.plan in ('premium_monthly','premium_yearly')
            and s.current_period_end is not null
            and s.current_period_end > now())
      )
  );
$$;

create or replace function public.require_premium(p_user uuid, p_feature text)
returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_user is null then raise exception using errcode='42501', message='Authentication required.'; end if;
  if not public.is_premium(p_user) then
    raise exception using errcode='42501', message = format('Premium required: %s. Upgrade at /harga.', p_feature);
  end if;
end;
$$;

create or replace function public.my_subscription()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u uuid := auth.uid(); s public.subscriptions%rowtype; m text; used integer;
begin
  if u is null then raise exception using errcode='42501', message='Authentication required.'; end if;
  select * into s from public.subscriptions where user_id = u;
  m := to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM');
  select command_count into used from public.telegram_usage where user_id = u and month = m;
  return jsonb_build_object(
    'plan', coalesce(s.plan, 'free'),
    'status', coalesce(s.status, 'active'),
    'is_premium', public.is_premium(u),
    'current_period_start', s.current_period_start,
    'current_period_end', s.current_period_end,
    'telegram_used_this_month', coalesce(used, 0),
    'telegram_free_limit', 30
  );
end;
$$;

create or replace function public.activate_subscription(
  p_user uuid, p_plan text, p_months integer default null,
  p_mayar_customer_id text default null, p_mayar_subscription_id text default null,
  p_mayar_product_id text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriptions%rowtype; v_start timestamptz; v_end timestamptz;
begin
  if p_plan not in ('premium_monthly','premium_yearly','lifetime') then
    raise exception using errcode='22023', message='Invalid plan.';
  end if;
  select * into s from public.subscriptions where user_id = p_user for update;
  if s.plan = 'lifetime' and s.status = 'active' then
    return jsonb_build_object('plan','lifetime','already_lifetime',true);
  end if;
  v_start := now();
  if p_plan = 'lifetime' then
    v_end := null;
  else
    v_start := case when s.current_period_end is not null and s.current_period_end > now()
                    then s.current_period_end else now() end;
    v_end := v_start + make_interval(months => coalesce(p_months, case p_plan when 'premium_yearly' then 12 else 1 end));
  end if;
  insert into public.subscriptions(user_id, plan, status, current_period_start, current_period_end, mayar_customer_id, mayar_subscription_id, mayar_product_id, updated_at)
  values (p_user, p_plan, 'active', v_start, v_end, p_mayar_customer_id, p_mayar_subscription_id, p_mayar_product_id, now())
  on conflict (user_id) do update set
    plan = excluded.plan, status = 'active',
    current_period_start = excluded.current_period_start,
    current_period_end = excluded.current_period_end,
    mayar_customer_id = coalesce(excluded.mayar_customer_id, public.subscriptions.mayar_customer_id),
    mayar_subscription_id = coalesce(excluded.mayar_subscription_id, public.subscriptions.mayar_subscription_id),
    mayar_product_id = coalesce(excluded.mayar_product_id, public.subscriptions.mayar_product_id),
    updated_at = now()
  returning * into s;
  return jsonb_build_object('plan', s.plan, 'status', s.status, 'current_period_end', s.current_period_end);
end;
$$;

create or replace function public.cancel_subscription(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.subscriptions%rowtype;
begin
  update public.subscriptions set status = 'canceled', updated_at = now()
  where user_id = p_user and plan <> 'lifetime' returning * into s;
  if s.user_id is null then return jsonb_build_object('canceled', false); end if;
  return jsonb_build_object('canceled', true, 'current_period_end', s.current_period_end);
end;
$$;

create or replace function public.consume_telegram_command(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m text; used integer; prem boolean;
begin
  m := to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM');
  prem := public.is_premium(p_user);
  insert into public.telegram_usage(user_id, month, command_count) values (p_user, m, 1)
  on conflict (user_id, month) do update set command_count = public.telegram_usage.command_count + 1
  returning command_count into used;
  if prem then
    return jsonb_build_object('allowed', true, 'premium', true, 'used', used, 'limit', null);
  end if;
  return jsonb_build_object('allowed', used <= 30, 'premium', false, 'used', used, 'limit', 30);
end;
$$;

revoke all on function public.is_premium(uuid) from public, anon;
grant execute on function public.is_premium(uuid) to authenticated, service_role;
revoke all on function public.require_premium(uuid, text) from public, anon, authenticated;
grant execute on function public.require_premium(uuid, text) to service_role;
revoke all on function public.my_subscription() from public, anon;
grant execute on function public.my_subscription() to authenticated;
revoke all on function public.activate_subscription(uuid, text, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.activate_subscription(uuid, text, integer, text, text, text) to service_role;
revoke all on function public.cancel_subscription(uuid) from public, anon, authenticated;
grant execute on function public.cancel_subscription(uuid) to service_role;
revoke all on function public.consume_telegram_command(uuid) from public, anon, authenticated;
grant execute on function public.consume_telegram_command(uuid) to service_role;

-- Pengguna lama sebelum peluncuran berbayar menjadi pendiri seumur hidup,
-- supaya pemakaian yang sudah berjalan tidak terputus.
insert into public.subscriptions(user_id, plan, status, current_period_start, current_period_end)
select id, 'lifetime', 'active', now(), null from public.profiles
on conflict (user_id) do nothing;


create or replace function public.save_transaction_with_splits(
  p_transaction_id uuid,
  p_wallet_id uuid, p_type public.transaction_type, p_amount numeric,
  p_currency public.currency_code, p_payee text, p_description text, p_note text,
  p_occurred_at timestamptz, p_status public.transaction_status, p_reference text,
  p_splits jsonb
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := auth.uid(); v_id uuid; v_first_category uuid; v_count integer; v_total numeric(20,4); v_split record;
begin
  if v_user is null then raise exception using errcode='42501', message='Authentication required.'; end if;
  perform public.require_premium(v_user, 'Split transaksi');
  if p_type = 'transfer' or p_splits is null or jsonb_typeof(p_splits) <> 'array' then raise exception using errcode='22023', message='Split transaction data is invalid.'; end if;
  select count(*), coalesce(sum((value->>'amount')::numeric), 0)
    into v_count, v_total from jsonb_array_elements(p_splits);
  select (value->>'category_id')::uuid into v_first_category from jsonb_array_elements(p_splits) limit 1;
  if v_count < 2 or v_total <> p_amount then raise exception using errcode='22023', message='Split allocations must equal the transaction total.'; end if;
  if p_transaction_id is null then
    insert into public.transactions (user_id,wallet_id,category_id,type,amount,currency,payee,description,note,occurred_at,status,source,reference)
    values (v_user,p_wallet_id,v_first_category,p_type,p_amount,p_currency,p_payee,p_description,p_note,p_occurred_at,p_status,'web',p_reference) returning id into v_id;
  else
    select id into v_id from public.transactions where id=p_transaction_id and user_id=v_user and deleted_at is null and transfer_id is null for update;
    if v_id is null then raise exception using errcode='42501', message='Transaction is unavailable for split editing.'; end if;
    update public.transactions set wallet_id=p_wallet_id,category_id=v_first_category,type=p_type,amount=p_amount,currency=p_currency,payee=p_payee,description=p_description,note=p_note,occurred_at=p_occurred_at,status=p_status,reference=p_reference where id=v_id and user_id=v_user;
    delete from public.transaction_splits where transaction_id=v_id and user_id=v_user;
  end if;
  for v_split in select (value->>'category_id')::uuid as category_id, (value->>'amount')::numeric as amount, nullif(value->>'note','') as note from jsonb_array_elements(p_splits) loop
    insert into public.transaction_splits (user_id,transaction_id,category_id,amount,note) values (v_user,v_id,v_split.category_id,v_split.amount,v_split.note);
  end loop;
  return v_id;
end;
$$;

create or replace function public.create_recurring_transaction_rule(p_type text,p_wallet_id uuid,p_category_id uuid,p_amount numeric,p_note text,p_frequency text,p_start_date date,p_end_date date default null,p_local_time time default '09:00') returns public.recurring_transaction_rules language plpgsql security definer set search_path=public,pg_temp as $$ declare u uuid:=auth.uid();r public.recurring_transaction_rules%rowtype;z text;begin if u is null then raise exception 'Authentication required';end if;perform public.require_premium(u,'Transaksi berulang');if p_type not in('income','expense') or p_frequency not in('weekly','monthly') or p_amount is null or p_amount<=0 or p_amount<>round(p_amount,4) or(p_end_date is not null and p_end_date<p_start_date) then raise exception 'Invalid recurring rule';end if;z:=public.recurring_tz(u);insert into public.recurring_transaction_rules(user_id,type,wallet_id,category_id,amount,note,frequency,start_date,end_date,next_due_at,local_time,timezone) values(u,p_type::public.category_type,p_wallet_id,p_category_id,p_amount,nullif(trim(p_note),''),p_frequency::public.recurring_frequency,p_start_date,p_end_date,public.recurring_due(p_start_date,p_local_time,z),p_local_time,z)returning * into r;while r.next_due_at<=now() loop r.next_due_at:=public.recurring_next(r);end loop;update public.recurring_transaction_rules set next_due_at=r.next_due_at where id=r.id returning * into r;return r;end $$;

create or replace function public.process_recurring_transaction_rules(p_rule_limit int default 50,p_occurrences_per_rule int default 12) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$ declare r public.recurring_transaction_rules%rowtype;w public.wallets%rowtype;c public.categories%rowtype;n int:=0;made int:=0;k int;key text;begin for r in select * from public.recurring_transaction_rules where active and archived_at is null and next_due_at<=now() and public.is_premium(user_id) order by next_due_at for update skip locked limit least(greatest(p_rule_limit,1),100) loop if not pg_try_advisory_xact_lock(hashtext('recurring:'||r.id::text)) then continue;end if;select * into w from public.wallets where id=r.wallet_id and user_id=r.user_id and status='active' and deleted_at is null;select * into c from public.categories where id=r.category_id and user_id=r.user_id and status='active' and archived_at is null and type=r.type;if w.id is null or c.id is null then update public.recurring_transaction_rules set active=false,last_error='Wallet or category is no longer active.' where id=r.id;continue;end if;k:=0;while r.next_due_at<=now() and(r.end_date is null or(r.next_due_at at time zone r.timezone)::date<=r.end_date)and k<least(greatest(p_occurrences_per_rule,1),12) loop key:='recurring:'||r.id::text||':'||to_char(r.next_due_at at time zone 'UTC','YYYYMMDD"T"HH24MISS"Z"');insert into public.transactions(user_id,wallet_id,category_id,type,amount,currency,description,note,occurred_at,status,source,idempotency_key,external_metadata) values(r.user_id,w.id,c.id,r.type::text::public.transaction_type,r.amount,w.currency,coalesce(nullif(r.note,''),'Recurring transaction'),nullif(r.note,''),r.next_due_at,'completed','recurring',key,jsonb_build_object('recurring_rule_id',r.id::text,'scheduled_occurrence',r.next_due_at)) on conflict(user_id,source,idempotency_key) where deleted_at is null do nothing;if found then made:=made+1;end if;r.next_due_at:=public.recurring_next(r);k:=k+1;end loop;if r.end_date is not null and(r.next_due_at at time zone r.timezone)::date>r.end_date then r.active:=false;end if;update public.recurring_transaction_rules set next_due_at=r.next_due_at,active=r.active where id=r.id;n:=n+1;end loop;return jsonb_build_object('processed_rules',n,'created_transactions',made,'catch_up_limit_per_rule',12);end $$;

create or replace function public.queue_telegram_finance_summaries() returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r record; z text; l timestamp; ps date; pe date; inc numeric; exp numeric; cnt integer; cats jsonb; buds jsonb;
begin
for r in select i.id integration_id,i.user_id,s.default_currency::text currency,s.timezone,p.preference_key from public.user_integrations i join public.user_settings s on s.user_id=i.user_id join public.notification_preferences p on p.user_id=i.user_id and p.channel='telegram' and p.enabled and p.preference_key in ('daily_summary','weekly_summary') where i.provider='telegram' and i.status='active' and i.deleted_at is null and public.is_premium(i.user_id) loop
 z:=split_part(coalesce(r.timezone,'UTC'),' ',1); if not exists(select 1 from pg_timezone_names where name=z) then z:='UTC'; end if; l:=now() at time zone z; if extract(hour from l)<>20 or (r.preference_key='weekly_summary' and extract(dow from l)<>0) then continue; end if;
 if r.preference_key='daily_summary' then ps:=l::date;pe:=ps+1; else ps:=l::date-extract(isodow from l)::integer+1;pe:=ps+7;end if;
 select coalesce(sum(amount) filter(where type='income'),0),coalesce(sum(amount) filter(where type='expense'),0),count(*) into inc,exp,cnt from public.transactions where user_id=r.user_id and currency::text=r.currency and status='completed' and transfer_id is null and deleted_at is null and occurred_at >= (ps::timestamp at time zone z) and occurred_at < (pe::timestamp at time zone z);
 select coalesce(jsonb_agg(jsonb_build_object('name',name,'amount',amount) order by amount desc),'[]'::jsonb) into cats from(select coalesce(c.name,'Tanpa kategori') name,sum(t.amount) amount from public.transactions t left join public.categories c on c.id=t.category_id where t.user_id=r.user_id and t.currency::text=r.currency and t.type='expense' and t.status='completed' and t.transfer_id is null and t.deleted_at is null and t.occurred_at >= (ps::timestamp at time zone z) and t.occurred_at < (pe::timestamp at time zone z) group by c.name order by amount desc limit 3)x;
 select coalesce(jsonb_agg(jsonb_build_object('category',category,'progress',progress) order by progress desc),'[]'::jsonb) into buds from(select coalesce(c.name,'Kategori') category,round(100*coalesce(sum(t.amount) filter(where t.type='expense' and t.status='completed' and t.transfer_id is null and t.deleted_at is null and t.currency=b.currency and t.occurred_at>=b.period_start and t.occurred_at<b.period_start+interval '1 month'),0)/b.limit_amount,1) progress from public.budgets b left join public.categories c on c.id=b.category_id left join public.transactions t on t.user_id=b.user_id and t.category_id=b.category_id where b.user_id=r.user_id and b.currency::text=r.currency and b.period_start=date_trunc('month',l)::date and b.archived_at is null group by c.name,b.limit_amount,b.currency,b.period_start)y where progress>=80 limit 3;
 insert into public.telegram_budget_notification_events(user_id,integration_id,budget_id,period_start,threshold,payload,next_retry_at) values(r.user_id,r.integration_id,null,ps,r.preference_key,jsonb_build_object('period_start',ps,'period_end',pe-1,'currency',r.currency,'income',inc,'expenses',exp,'net',inc-exp,'transaction_count',cnt,'categories',cats,'budgets',buds),now()) on conflict(user_id,threshold,period_start) where threshold in ('daily_summary','weekly_summary') do nothing;
end loop;end;$$;

create or replace function public.evaluate_and_queue_budget_notification(
  p_user_id uuid,
  p_budget_id uuid,
  p_category_id uuid,
  p_currency public.currency_code,
  p_period_start date,
  p_limit_amount numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_spent numeric;
  v_progress numeric;
  v_threshold text;
  v_category_name text;
  v_integration public.user_integrations%rowtype;
  v_in_app_enabled boolean;
  v_telegram_enabled boolean;
  v_timezone text;
  v_period_start_at timestamptz;
  v_period_end_at timestamptz;
begin
  if not public.is_premium(p_user_id) then
    return;
  end if;

  if p_limit_amount is null or p_limit_amount <= 0 then
    return;
  end if;

  v_timezone := public.recurring_tz(p_user_id);
  v_period_start_at := p_period_start::timestamp at time zone v_timezone;
  v_period_end_at := (p_period_start + interval '1 month')::timestamp at time zone v_timezone;

  select coalesce(sum(amount), 0) into v_spent
    from public.transactions
   where user_id = p_user_id
     and category_id = p_category_id
     and currency = p_currency
     and type = 'expense'
     and status = 'completed'
     and transfer_id is null
     and deleted_at is null
     and occurred_at >= v_period_start_at
     and occurred_at < v_period_end_at;

  v_progress := v_spent / p_limit_amount;
  if v_progress >= 1 then
    v_threshold := 'budget_over_limit';
  elsif v_progress >= 0.8 then
    v_threshold := 'budget_near_limit';
  else
    return;
  end if;

  select name into v_category_name
    from public.categories
   where id = p_category_id
     and user_id = p_user_id;

  select * into v_integration
    from public.user_integrations
   where user_id = p_user_id
     and provider = 'telegram'
     and status = 'active'
     and deleted_at is null;

  if found then
    select enabled into v_telegram_enabled
      from public.notification_preferences
     where user_id = p_user_id
       and channel = 'telegram'
       and preference_key = v_threshold;

    if coalesce(v_telegram_enabled, false) then
      insert into public.telegram_budget_notification_events (
        user_id, integration_id, budget_id, period_start, threshold, payload, next_retry_at
      ) values (
        p_user_id,
        v_integration.id,
        p_budget_id,
        p_period_start,
        v_threshold,
        jsonb_build_object(
          'category', coalesce(v_category_name, 'Kategori'),
          'spent', v_spent,
          'limit', p_limit_amount,
          'currency', p_currency::text,
          'progress', round(v_progress * 100, 1)
        ),
        timezone('utc', now())
      )
      on conflict (budget_id, period_start, threshold)
      where budget_id is not null
      do nothing;
    end if;
  end if;

  select enabled into v_in_app_enabled
    from public.notification_preferences
   where user_id = p_user_id
     and channel = 'in_app'
     and preference_key = v_threshold;

  if coalesce(v_in_app_enabled, true) then
    insert into public.notifications (
      user_id, type, title, message, metadata, dedupe_key
    ) values (
      p_user_id,
      v_threshold,
      case when v_threshold = 'budget_over_limit' then 'Budget exceeded' else 'Budget almost reached' end,
      case
        when v_threshold = 'budget_over_limit'
          then format('%s has exceeded its %s budget (%s%%).', coalesce(v_category_name, 'Category'), to_char(p_period_start, 'FMMonth'), round(v_progress * 100)::text)
        else
          format('%s has reached %s%% of its %s budget.', coalesce(v_category_name, 'Category'), round(v_progress * 100)::text, to_char(p_period_start, 'FMMonth'))
      end,
      jsonb_build_object(
        'budget_id', p_budget_id,
        'category_id', p_category_id,
        'category_name', coalesce(v_category_name, 'Category'),
        'spent', v_spent,
        'limit', p_limit_amount,
        'currency', p_currency::text,
        'progress', round(v_progress * 100, 1),
        'period_start', p_period_start
      ),
      format('%s:%s:%s', p_budget_id, p_period_start, v_threshold)
    )
    on conflict (user_id, dedupe_key) do nothing;
  end if;
end;
$$;

create or replace function public.queue_telegram_budget_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_budget public.budgets%rowtype;
  v_period_start date;
  v_timezone text;
begin
  if new.type <> 'expense' or new.status <> 'completed' or new.transfer_id is not null or new.deleted_at is not null then
    return new;
  end if;

  if not public.is_premium(new.user_id) then
    return new;
  end if;

  v_timezone := public.recurring_tz(new.user_id);
  v_period_start := date_trunc('month', new.occurred_at at time zone v_timezone)::date;

  select * into v_budget
    from public.budgets
   where user_id = new.user_id
     and category_id = new.category_id
     and currency = new.currency
     and period_type = 'monthly'
     and period_start = v_period_start
     and archived_at is null;

  if not found then
    return new;
  end if;

  perform public.evaluate_and_queue_budget_notification(
    new.user_id,
    v_budget.id,
    new.category_id,
    new.currency,
    v_period_start,
    v_budget.limit_amount
  );

  return new;
end;
$$;

create or replace function public.import_bank_statement(p_wallet_id uuid, p_file_name text, p_provider text, p_total_rows integer, p_duplicate_rows integer, p_rejected_rows integer, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_user uuid := auth.uid(); v_currency public.currency_code; v_session uuid; v_row jsonb; v_transaction uuid; v_count integer := 0; v_fingerprint text;
begin
  if v_user is null then raise exception using errcode='42501', message='Authentication required.'; end if;
  perform public.require_premium(v_user, 'Impor CSV');
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception using errcode='22023', message='Import rows are invalid.'; end if;
  select currency into v_currency from public.wallets where id=p_wallet_id and user_id=v_user and deleted_at is null and status='active';
  if v_currency is null then raise exception using errcode='42501', message='Destination wallet is unavailable.'; end if;
  insert into public.import_sessions(user_id,wallet_id,file_name,provider,total_rows,imported_rows,duplicate_rows,rejected_rows) values(v_user,p_wallet_id,left(trim(p_file_name),260),nullif(left(trim(coalesce(p_provider,'')),120),''),p_total_rows,0,p_duplicate_rows,p_rejected_rows) returning id into v_session;
  for v_row in select value from jsonb_array_elements(p_rows) loop
    if coalesce(v_row->>'fingerprint','') !~ '^[a-f0-9]{16,128}$' or v_row->>'type' not in ('income','expense') or coalesce(v_row->>'amount','') !~ '^[0-9]+(\.[0-9]{1,4})?$' or (v_row->>'amount')::numeric <= 0 or coalesce(v_row->>'description','') = '' then raise exception using errcode='22023', message='An approved import row is invalid.'; end if;
    if v_row->>'currency' <> v_currency::text then raise exception using errcode='22023', message='Import currency must match the wallet.'; end if;
    v_fingerprint := v_row->>'fingerprint';
    if exists(select 1 from public.transaction_import_fingerprints where user_id=v_user and wallet_id=p_wallet_id and fingerprint=v_fingerprint) then raise exception using errcode='23505', message='An approved import row was already imported.'; end if;
    if not exists(select 1 from public.categories where id=(v_row->>'category_id')::uuid and user_id=v_user and archived_at is null and type=(v_row->>'type')::public.category_type) then raise exception using errcode='22023', message='An approved import category is invalid.'; end if;
    insert into public.transactions(user_id,wallet_id,category_id,type,amount,currency,payee,description,occurred_at,status,source,reference,external_id,external_metadata)
    values(v_user,p_wallet_id,(v_row->>'category_id')::uuid,(v_row->>'type')::public.transaction_type,(v_row->>'amount')::numeric,v_currency,left(v_row->>'description',500),left(v_row->>'description',500),(v_row->>'occurred_at')::timestamptz,'completed','import',nullif(left(v_row->>'reference',200),''),v_fingerprint,jsonb_build_object('import_session_id',v_session)) returning id into v_transaction;
    insert into public.transaction_import_fingerprints(user_id,wallet_id,transaction_id,fingerprint,external_reference,import_session_id) values(v_user,p_wallet_id,v_transaction,v_fingerprint,nullif(left(v_row->>'reference',200),''),v_session);
    v_count := v_count + 1;
  end loop;
  update public.import_sessions set imported_rows=v_count where id=v_session;
  return jsonb_build_object('session_id',v_session,'imported_rows',v_count,'duplicate_rows',p_duplicate_rows,'rejected_rows',p_rejected_rows);
end; $$;

create or replace function public.finexy_export_backup()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_user uuid := auth.uid(); v_backup jsonb;
begin
  perform public.require_premium(auth.uid(), 'Backup');
  if v_user is null then raise exception using errcode = '42501', message = 'Authentication required.'; end if;
  v_backup := public.finexy_export_backup_v1();
  return v_backup || jsonb_build_object(
    'version', 2,
    'schema', jsonb_build_object('name', 'finexy', 'version', 'phase-30.1'),
    'transaction_splits', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ref', 'split_' || substr(encode(extensions.digest(s.id::text, 'sha256'), 'hex'), 1, 24),
        'transaction_ref', 'transaction_' || substr(encode(extensions.digest(s.transaction_id::text, 'sha256'), 'hex'), 1, 24),
        'category_ref', 'category_' || substr(encode(extensions.digest(s.category_id::text, 'sha256'), 'hex'), 1, 24),
        'amount', s.amount::text, 'note', s.note
      ) order by s.transaction_id, s.created_at, s.id)
      from public.transaction_splits s where s.user_id = v_user
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.finexy_import_backup(p_backup jsonb, p_mode text default 'merge')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_user uuid := auth.uid(); v_version integer; v_backup_key text; v_existing jsonb; v_base jsonb; v_summary jsonb;
  v_split jsonb; v_parent jsonb; v_ref text; v_fp text; v_parent_id uuid; v_category_id uuid; v_existing_id uuid; v_existing_fp text;
  v_total numeric; v_count integer; v_split_count integer := 0;
begin
  if v_user is null then raise exception using errcode = '42501', message = 'Authentication required.'; end if;
  perform public.require_premium(v_user, 'Restore backup');
  if p_backup is null or jsonb_typeof(p_backup) <> 'object' or p_backup->>'format' <> 'finexy-backup' then raise exception using errcode = '22023', message = 'Unsupported backup format.'; end if;
  if coalesce(p_backup->>'version', '') !~ '^[0-9]+$' then raise exception using errcode = '22023', message = 'Unsupported backup version.'; end if;
  v_version := (p_backup->>'version')::integer;
  if v_version = 1 then return public.finexy_import_backup_v1(p_backup, p_mode); end if;
  if v_version <> 2 then raise exception using errcode = '22023', message = format('Unsupported backup version: %s.', v_version); end if;
  if jsonb_typeof(p_backup->'transaction_splits') <> 'array' then raise exception using errcode = '22023', message = 'Transaction splits must be an array for backup v2.'; end if;
  v_backup_key := encode(extensions.digest(p_backup::text, 'sha256'), 'hex');
  select summary into v_existing from public.backup_imports where user_id=v_user and backup_key=v_backup_key;
  if v_existing is not null then return v_existing || jsonb_build_object('already_imported', true); end if;

  for v_parent in select value from jsonb_array_elements(p_backup->'transactions') elements(value) loop
    if v_parent->>'ref' !~ '^transaction_[A-Za-z0-9_-]{1,150}$' then raise exception using errcode='22023', message='Transaction reference is invalid.'; end if;
    select count(*), coalesce(sum((s.value->>'amount')::numeric), 0) into v_count, v_total from jsonb_array_elements(p_backup->'transaction_splits') s(value) where s.value->>'transaction_ref'=v_parent->>'ref';
    if v_count > 0 and (v_parent->>'type' = 'transfer' or v_count < 2 or v_total <> (v_parent->>'amount')::numeric) then raise exception using errcode='22023', message='Split allocations must be non-transfer, contain at least two rows, and equal their parent total.'; end if;
  end loop;
  for v_split in select value from jsonb_array_elements(p_backup->'transaction_splits') elements(value) loop
    v_ref := v_split->>'ref';
    if v_ref !~ '^split_[A-Za-z0-9_-]{1,150}$' or coalesce(v_split->>'amount','') !~ '^[0-9]+([.][0-9]{1,4})?$' or (v_split->>'amount')::numeric <= 0 then raise exception using errcode='22023', message='Split reference or amount is invalid.'; end if;
    select value into v_parent from jsonb_array_elements(p_backup->'transactions') elements(value) where value->>'ref'=v_split->>'transaction_ref';
    if v_parent is null or v_parent->>'type' = 'transfer' then raise exception using errcode='22023', message='Split parent transaction is invalid.'; end if;
    if not exists (select 1 from jsonb_array_elements(p_backup->'categories') elements(value) where value->>'ref'=v_split->>'category_ref' and value->>'type'=v_parent->>'type' and value->>'status'='active' and coalesce(value->>'archived_at','')='') then raise exception using errcode='22023', message='Split category is invalid.'; end if;
  end loop;

  v_base := (p_backup - 'transaction_splits') || jsonb_build_object('version', 1);
  v_summary := public.finexy_import_backup_v1(v_base, p_mode);
  for v_split in select value from jsonb_array_elements(p_backup->'transaction_splits') elements(value) loop
    v_ref := v_split->>'ref'; v_fp := encode(extensions.digest(v_split::text, 'sha256'), 'hex');
    select target_id, source_fingerprint into v_existing_id, v_existing_fp from public.backup_record_maps where user_id=v_user and entity_type='split' and source_ref=v_ref;
    if v_existing_id is not null then if v_existing_fp <> v_fp then raise exception using errcode='22023', message='Split reference does not match its prior import.'; end if; continue; end if;
    select target_id into v_parent_id from public.backup_record_maps where user_id=v_user and entity_type='transaction' and source_ref=v_split->>'transaction_ref';
    select target_id into v_category_id from public.backup_record_maps where user_id=v_user and entity_type='category' and source_ref=v_split->>'category_ref';
    if v_parent_id is null or v_category_id is null then raise exception using errcode='22023', message='Split relationship mapping is invalid.'; end if;
    insert into public.transaction_splits(user_id, transaction_id, category_id, amount, note) values (v_user, v_parent_id, v_category_id, (v_split->>'amount')::numeric, nullif(v_split->>'note','')) returning id into v_existing_id;
    insert into public.backup_record_maps(user_id, entity_type, source_ref, source_fingerprint, target_id) values (v_user, 'split', v_ref, v_fp, v_existing_id);
    v_split_count := v_split_count + 1;
  end loop;
  v_summary := v_summary || jsonb_build_object('version', 2, 'splits', v_split_count, 'already_imported', false);
  insert into public.backup_imports(user_id, backup_key, backup_version, mode, summary) values (v_user, v_backup_key, 2, lower(trim(coalesce(p_mode, 'merge'))), v_summary);
  return v_summary;
end;
$$;

revoke all on function public.finexy_export_backup_v1() from public, anon, authenticated;
revoke all on function public.finexy_import_backup_v1(jsonb, text) from public, anon, authenticated;
grant execute on function public.finexy_export_backup_v1() to service_role;
grant execute on function public.finexy_import_backup_v1(jsonb, text) to service_role;

commit;
