-- v1.26: dividir y prestar desde el movimiento.
--
-- movimiento_enlaces dice de quién es (en parte) un movimiento que ya existe:
--   · un gasto dividido  (pagaste la cuenta y te deben una parte);
--   · un préstamo        (la transferencia que hiciste ES el préstamo);
--   · un abono o una liquidación (lo que te pagaron, o lo que pagaste, de eso).
--
-- Con el enlace, dividir una compra ya importada no crea otro movimiento, y se
-- sabe cuánto de ella es tuyo: el monto menos lo que otros te deben.
--
-- Va en su propia tabla, privada por usuario. En split_expenses la vería todo el
-- grupo, y tus movimientos son sólo tuyos.
--
-- Se puede correr más de una vez.

create table if not exists public.movimiento_enlaces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  expense_id uuid references public.split_expenses(id) on delete cascade,
  loan_id uuid references public.loans(id) on delete cascade,
  loan_payment_id uuid references public.loan_payments(id) on delete cascade,
  settlement_id uuid references public.split_settlements(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint movimiento_enlaces_uno check (num_nonnulls(expense_id, loan_id, loan_payment_id, settlement_id) = 1)
);
create index if not exists idx_movimiento_enlaces_tx on public.movimiento_enlaces(transaction_id);
-- Lo mismo no se liga dos veces: su parte se restaría doble. Un gasto del grupo
-- lo puede ligar cada quien con SU movimiento, por eso es por usuario.
create unique index if not exists ux_movimiento_enlaces_gasto on public.movimiento_enlaces(user_id, expense_id) where expense_id is not null;
create unique index if not exists ux_movimiento_enlaces_prestamo on public.movimiento_enlaces(user_id, loan_id) where loan_id is not null;
create unique index if not exists ux_movimiento_enlaces_abono on public.movimiento_enlaces(user_id, loan_payment_id) where loan_payment_id is not null;
create unique index if not exists ux_movimiento_enlaces_liquidacion on public.movimiento_enlaces(user_id, settlement_id) where settlement_id is not null;

alter table public.movimiento_enlaces enable row level security;
drop policy if exists "own movimiento_enlaces" on public.movimiento_enlaces;
create policy "own movimiento_enlaces" on public.movimiento_enlaces for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.transactions t where t.id = transaction_id and t.user_id = auth.uid())
    -- Estas consultas pasan por la RLS de cada tabla: sólo lo que ya puedes ver.
    and (expense_id is null or exists (select 1 from public.split_expenses e where e.id = expense_id))
    and (loan_id is null or exists (select 1 from public.loans l where l.id = loan_id and l.user_id = auth.uid()))
    and (loan_payment_id is null or exists (select 1 from public.loan_payments p where p.id = loan_payment_id and p.user_id = auth.uid()))
    and (settlement_id is null or exists (select 1 from public.split_settlements s where s.id = settlement_id))
  );
do $$
declare
  regla constant text := '((auth.jwt() ->> ''client_id'') is null or public.mcp_puede_escribir())';
begin
  execute 'drop policy if exists "mcp: alta con permiso" on public.movimiento_enlaces';
  execute format('create policy "mcp: alta con permiso" on public.movimiento_enlaces as restrictive for insert to authenticated with check %s', regla);
  execute 'drop policy if exists "mcp: cambios con permiso" on public.movimiento_enlaces';
  execute format('create policy "mcp: cambios con permiso" on public.movimiento_enlaces as restrictive for update to authenticated using %s with check %s', regla, regla);
  execute 'drop policy if exists "mcp: bajas con permiso" on public.movimiento_enlaces';
  execute format('create policy "mcp: bajas con permiso" on public.movimiento_enlaces as restrictive for delete to authenticated using %s', regla);
end $$;
revoke all on public.movimiento_enlaces from anon;
grant select, insert, update, delete on public.movimiento_enlaces to authenticated;
grant select, insert, update, delete on public.movimiento_enlaces to service_role;

-- Diagnóstico: ahora revisa también la 049.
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
    'version', 49,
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
      '049', to_regclass('public.movimiento_enlaces') is not null
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
