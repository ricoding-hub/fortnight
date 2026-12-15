-- v1.19.2: asegura las columnas de migraciones viejas que nunca llegaron.
--
-- Al registrar la línea base (LINEA_BASE=039), la 001–039 quedaron marcadas como
-- aplicadas sin correrlas. La verificación encontró que a la base de producción
-- le faltaban las columnas de la 019 (pago mínimo, costo, APR, colchón de
-- prepago de las tarjetas y «sin intereses» de los MSI): por eso crear una
-- cuenta fallaba desde v1.19, que empezó a mandar `min_payment_pct`.
--
-- Aquí van, tal cual, las columnas de la 015, la 019 y la 026: sólo
-- `add column if not exists`, así que en una base que ya las tiene no cambia
-- nada. El diagnóstico ahora también revisa la 015 y la 026.

-- 015: orden y logo de las cuentas.
alter table public.accounts
  add column if not exists sort_order numeric,
  add column if not exists logo_domain text;
create index if not exists idx_accounts_user_sort
  on public.accounts(user_id, sort_order);

-- 019: inteligencia de deuda.
alter table public.accounts
  add column if not exists cost_type text not null default 'con_costo'
    check (cost_type in ('con_costo', 'sin_costo')),
  add column if not exists apr numeric(5,2)
    check (apr is null or apr >= 0),
  add column if not exists min_payment_pct numeric(5,2) default 1.5
    check (min_payment_pct is null or (min_payment_pct >= 0 and min_payment_pct <= 100)),
  add column if not exists prepay_buffer numeric(12,2) not null default 0
    check (prepay_buffer >= 0);
alter table public.installments
  add column if not exists is_zero_interest boolean not null default true;

-- 026: foto del grupo y orden de los préstamos.
alter table public.split_groups
  add column if not exists image_url text;
alter table public.user_config
  add column if not exists loan_order jsonb not null default '{}'::jsonb;

-- Diagnóstico: ahora revisa también la 015 y la 026.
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
    'version', 41,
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
      '039', public.fortnight_tiene_columna('accounts', 'track_statement')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
