create or replace function public.validate_transaction_split_set(p_transaction_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_parent public.transactions%rowtype; v_count integer; v_total numeric(20,4); v_invalid boolean;
begin
  select * into v_parent from public.transactions where id=p_transaction_id and user_id=p_user_id;
  if not found then return; end if;
  select count(*), coalesce(sum(amount), 0), bool_or(c.type::text <> v_parent.type::text or c.archived_at is not null)
    into v_count, v_total, v_invalid
    from public.transaction_splits s join public.categories c on c.id=s.category_id and c.user_id=s.user_id
   where s.transaction_id=p_transaction_id and s.user_id=p_user_id;
  if v_count = 0 then return; end if;
  if v_parent.type = 'transfer' or v_parent.transfer_id is not null then raise exception 'Transfer transactions cannot have split allocations'; end if;
  if v_count < 2 then raise exception 'Split transactions require at least two allocations'; end if;
  if v_total <> v_parent.amount then raise exception 'Split allocations must equal the parent transaction amount exactly'; end if;
  if coalesce(v_invalid, false) then raise exception 'Split categories must be active and match the parent transaction type'; end if;
end;
$$;
