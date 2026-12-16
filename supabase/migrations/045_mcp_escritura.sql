-- v1.23: servidor MCP, escritura.
--
-- Hasta la 044 el permiso de cada conexión (lectura o escritura) sólo lo
-- revisaba el servidor MCP. Un token OAuth trae audiencia `authenticated`, así
-- que el cliente de IA podría escribir directo contra PostgREST sin pasar por
-- él. Desde aquí la base lo hace cumplir:
--
--   · mcp_puede_escribir(): true si quien llama es la PWA (sin client_id) o un
--     cliente de IA con conexión activa y permiso «escritura».
--   · Políticas restrictivas de alta, cambio y baja en todas las tablas con RLS
--     del esquema public (salvo las que ya le cierran todo a la IA). Una
--     conexión de «lectura» no escribe nada, aunque salte el servidor.
--   · transactions.source admite 'mcp', y un trigger lo pone en todo movimiento
--     que crea un cliente de IA: la PWA lo muestra y nadie puede disfrazarlo.
--
-- Una tabla nueva con RLS necesita estas tres políticas (supabase/pruebas/mcp.sql
-- falla si alguna no las tiene). Se puede correr más de una vez.

create or replace function public.mcp_puede_escribir()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  cliente text := nullif(auth.jwt() ->> 'client_id', '');
begin
  if cliente is null then
    return true;
  end if;
  return exists (
    select 1 from public.mcp_conexiones c
     where c.user_id = auth.uid() and c.client_id = cliente
       and c.revocada_en is null and c.permiso = 'escritura'
  );
end;
$$;
revoke all on function public.mcp_puede_escribir() from public, anon;
grant execute on function public.mcp_puede_escribir() to authenticated;

-- La condición corta primero por client_id: a la PWA no le cuesta una consulta.
do $$
declare
  t text;
  regla constant text := '((auth.jwt() ->> ''client_id'') is null or public.mcp_puede_escribir())';
begin
  for t in
    select c.relname
      from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity
       and c.relname not in ('mcp_conexiones', 'mcp_ajustes', 'push_llaves', 'syncfy_credentials', 'push_subscriptions', 'profiles')
  loop
    execute format('drop policy if exists "mcp: alta con permiso" on public.%I', t);
    execute format('create policy "mcp: alta con permiso" on public.%I as restrictive for insert to authenticated with check %s', t, regla);
    execute format('drop policy if exists "mcp: cambios con permiso" on public.%I', t);
    execute format('create policy "mcp: cambios con permiso" on public.%I as restrictive for update to authenticated using %s with check %s', t, regla, regla);
    execute format('drop policy if exists "mcp: bajas con permiso" on public.%I', t);
    execute format('create policy "mcp: bajas con permiso" on public.%I as restrictive for delete to authenticated using %s', t, regla);
  end loop;
end $$;

-- Origen 'mcp' en los movimientos.
alter table public.transactions drop constraint if exists transactions_source_check;
alter table public.transactions add constraint transactions_source_check
  check (source in ('manual', 'syncfy', 'mcp'));

create or replace function public.transactions_origen_mcp()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  if nullif(auth.jwt() ->> 'client_id', '') is not null then
    new.source := 'mcp';
  elsif tg_op = 'UPDATE' then
    -- Editar desde la app no borra que lo registró una IA.
    new.source := old.source;
  elsif new.source = 'mcp' then
    new.source := 'manual';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_transactions_origen_mcp on public.transactions;
create trigger trg_transactions_origen_mcp
  before insert or update of source on public.transactions
  for each row execute function public.transactions_origen_mcp();

-- Diagnóstico: ahora revisa también la 045.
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
    'version', 45,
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
        and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'transactions' and policyname = 'mcp: alta con permiso')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
