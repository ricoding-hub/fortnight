-- v1.27: reporte de gastos.
--
-- installments.category_id: en qué fue una compra a meses. Los planes que se
-- capturaron sin cargo (la deuda ya estaba en el saldo) no tienen un movimiento
-- al cual ponerle categoría, y en el reporte salían siempre «Sin categoría».
-- Si es null se usa la del cargo, cuando lo hay.
--
-- La columna no cambia montos ni calendarios. Se puede correr más de una vez.

alter table public.installments
  add column if not exists category_id uuid references public.categories(id) on delete set null;

-- Diagnóstico: ahora revisa también la 050.
create or replace function public.fortnight_estado_esquema()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  tipos text;
begin
  select pg_get_constraintdef(oid) into tipos
    from pg_constraint
   where conrelid = 'public.transactions'::regclass and conname = 'transactions_type_check';
  return jsonb_build_object(
    'version', 50,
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
        and public.fortnight_tiene_columna('user_config', 'notif_suscripciones'),
      '044', to_regclass('public.mcp_conexiones') is not null
        and to_regclass('public.mcp_ajustes') is not null
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'fortnight_access_token_hook')
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'mcp_conexion_actual'),
      '045', exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'mcp_puede_escribir')
        and exists (select 1 from pg_trigger where tgrelid = 'public.transactions'::regclass and tgname = 'trg_transactions_origen_mcp')
        and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'transactions' and policyname = 'mcp: alta con permiso'),
      '046', public.fortnight_tiene_columna('card_statements', 'due_date')
        and public.fortnight_tiene_columna('card_statements', 'statement_balance')
        and public.fortnight_tiene_columna('installments', 'clave')
        and to_regclass('public.mcp_propuestas') is not null
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'aplicar_propuesta')
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'deshacer_propuesta'),
      '047', exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'aplicar_propuesta' and prosrc like '%msi_corregir%'),
      '048', public.fortnight_tiene_columna('categories', 'padre_id')
        and to_regclass('public.comercio_reglas') is not null
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'unir_transferencia')
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'separar_transferencia'),
      '049', to_regclass('public.movimiento_enlaces') is not null,
      '050', public.fortnight_tiene_columna('installments', 'category_id')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
