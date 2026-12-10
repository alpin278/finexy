alter table public.transactions drop constraint transactions_transfer_owner_fk;
alter table public.transactions add constraint transactions_transfer_owner_fk
  foreign key (transfer_id, user_id) references public.wallet_transfers (id, user_id)
  on delete restrict deferrable initially deferred;

alter table public.wallet_transfers drop constraint wallet_transfers_source_transaction_fk;
alter table public.wallet_transfers add constraint wallet_transfers_source_transaction_fk
  foreign key (source_transaction_id) references public.transactions (id)
  on delete restrict deferrable initially deferred;

alter table public.wallet_transfers drop constraint wallet_transfers_destination_transaction_fk;
alter table public.wallet_transfers add constraint wallet_transfers_destination_transaction_fk
  foreign key (destination_transaction_id) references public.transactions (id)
  on delete restrict deferrable initially deferred;

create or replace function public.reset_my_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_counts jsonb := '{}'::jsonb;
  v_n bigint;
begin
  if v_user is null then
    raise exception 'not_authenticated';
  end if;

  set constraints all deferred;

  delete from public.transaction_import_fingerprints where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('transaction_import_fingerprints', v_n);
  delete from public.import_sessions where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('import_sessions', v_n);
  delete from public.transaction_splits where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('transaction_splits', v_n);
  delete from public.transactions where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('transactions', v_n);
  delete from public.wallet_transfers where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('wallet_transfers', v_n);
  delete from public.recurring_transaction_rules where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('recurring_transaction_rules', v_n);
  delete from public.budgets where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('budgets', v_n);
  delete from public.category_rules where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('category_rules', v_n);
  delete from public.categories where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('categories', v_n);
  delete from public.wallets where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('wallets', v_n);
  delete from public.notifications where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('notifications', v_n);
  delete from public.telegram_budget_notification_events where user_id = v_user;
  delete from public.backup_record_maps where user_id = v_user;
  delete from public.backup_imports where user_id = v_user;
  delete from public.user_settings where user_id = v_user;
  get diagnostics v_n = row_count; v_counts := v_counts || jsonb_build_object('user_settings', v_n);

  return jsonb_build_object('ok', true, 'deleted', v_counts);
end;
$$;

revoke all on function public.reset_my_data() from public;
grant execute on function public.reset_my_data() to authenticated;
