-- v1.21: avisos por tipo.
--
-- «Pago próximo» (notif_due_card) cubría a la vez la fecha límite de las
-- tarjetas, los gastos fijos y las suscripciones. Ahora cada tipo tiene su
-- interruptor, y hay un aviso nuevo el día de corte (apagado de entrada):
--   · notif_tarjeta_pago   — fecha límite de pago de tus tarjetas
--   · notif_tarjeta_corte  — el día que corta tu tarjeta
--   · notif_gastos_fijos   — renta, luz, internet… un día antes
--   · notif_suscripciones  — Netflix, Spotify… un día antes
-- Quien había apagado «Pago próximo» los conserva apagados.
--
-- Se puede correr más de una vez: la copia de la preferencia vieja sólo pasa
-- la primera vez, al crear las columnas.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'user_config' and column_name = 'notif_tarjeta_pago'
  ) then
    alter table public.user_config
      add column notif_tarjeta_pago boolean not null default true,
      add column notif_tarjeta_corte boolean not null default false,
      add column notif_gastos_fijos boolean not null default true,
      add column notif_suscripciones boolean not null default true;
    update public.user_config
       set notif_tarjeta_pago = false, notif_gastos_fijos = false, notif_suscripciones = false
     where notif_due_card is false;
  end if;
end $$;

-- Tipos de aviso: suscripciones aparte de los gastos fijos, y el corte.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('payment_due','payday','goal','mission','split','bill_due','subscription_due','card_cut'));

-- Diagnóstico: ahora revisa también la 043.
create or replace function public.fortnight_estado_esquema()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  tipos text;
  col boolean;
begin
  select pg_get_constraintdef(oid) into tipos
    from pg_constraint
   where conrelid = 'public.transactions'::regclass and conname = 'transactions_type_check';
  return jsonb_build_object(
    'version', 43,
    'tipos_de_movimiento', coalesce(tipos like '%transfer%' and tipos like '%installment%', false),
    'saldo_al_editar', exists (
      select 1 from pg_proc
       where pronamespace = 'public'::regnamespace and proname = 'update_account_balance' and prosrc like '%UPDATE%'
    ) and exists (
      select 1 from pg_trigger
       where tgrelid = 'public.transactions'::regclass and tgname = 'trg_update_balance' and pg_get_triggerdef(oid) like '%UPDATE%'
    ),
    'crear_grupos', exists (
      select 1 from pg_policies
       where schemaname = 'public' and tablename = 'split_groups' and policyname = 'member select groups'
         and qual like '%user_id = auth.uid()%'
    ),
    'migraciones', jsonb_build_object(
      '015', public.fortnight_tiene_columna('accounts', 'logo_domain') and public.fortnight_tiene_columna('accounts', 'sort_order'),
      '019', public.fortnight_tiene_columna('accounts', 'min_payment_pct') and public.fortnight_tiene_columna('accounts', 'cost_type')
        and public.fortnight_tiene_columna('accounts', 'apr') and public.fortnight_tiene_columna('accounts', 'prepay_buffer')
        and public.fortnight_tiene_columna('installments', 'is_zero_interest'),
      '026', public.fortnight_tiene_columna('split_groups', 'image_url') and public.fortnight_tiene_columna('user_config', 'loan_order'),
      '030', public.fortnight_tiene_columna('split_expenses', 'category_id'),
      '031', public.fortnight_tiene_columna('transactions', 'installment_id'),
      '032', public.fortnight_tiene_columna('subscriptions', 'kind'),
      '033', public.fortnight_tiene_columna('split_settlements', 'expense_id'),
      '034', public.fortnight_tiene_columna('loans', 'loan_date'),
      '035', public.fortnight_tiene_columna('user_config', 'accounts_first'),
      '036', public.fortnight_tiene_columna('installments', 'month_status'),
      '038', public.fortnight_tiene_columna('transactions', 'transfer_id') and to_regclass('public.card_statements') is not null,
      '039', public.fortnight_tiene_columna('accounts', 'track_statement'),
      '042', to_regclass('public.push_subscriptions') is not null
        and public.fortnight_tiene_columna('notifications', 'push_enviada_at')
        and public.fortnight_tiene_columna('user_config', 'notif_prestamos'),
      '043', public.fortnight_tiene_columna('user_config', 'notif_tarjeta_pago')
        and public.fortnight_tiene_columna('user_config', 'notif_tarjeta_corte')
        and public.fortnight_tiene_columna('user_config', 'notif_gastos_fijos')
        and public.fortnight_tiene_columna('user_config', 'notif_suscripciones')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
