-- v1.25: identificar en qué se va el dinero.
--
--   · categories.padre_id: «Restaurantes» puede colgar de «Comida». El reporte
--     las ve por separado y el presupuesto de la de arriba no se queda corto.
--     Un solo nivel.
--   · comercio_reglas: lo que el usuario eligió para un comercio («en esta
--     tienda siempre es Comida»). Se aplica a lo que llegue después.
--   · unir_transferencia / separar_transferencia: un pago que salió de débito y
--     entró a una tarjeta llega como dos movimientos sueltos al importar dos
--     estados. Unirlos (type = 'transfer', mismo transfer_id) evita contarlo
--     como gasto. No cambia ningún saldo.
--
-- Se puede correr más de una vez.

alter table public.categories
  add column if not exists padre_id uuid references public.categories(id) on delete set null;

create or replace function public.categoria_padre_valido()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  if new.padre_id is null then
    return new;
  end if;
  if new.padre_id = new.id then
    raise exception 'categoria_padre_invalido' using errcode = '23514', detail = 'Una categoría no puede colgar de sí misma.';
  end if;
  if not exists (
    select 1 from public.categories p
     where p.id = new.padre_id and p.user_id = new.user_id and p.padre_id is null and p.kind <> 'income'
  ) then
    raise exception 'categoria_padre_invalido' using errcode = '23514', detail = 'La categoría de arriba debe ser tuya, de gasto y de primer nivel.';
  end if;
  if exists (select 1 from public.categories h where h.padre_id = new.id) then
    raise exception 'categoria_padre_invalido' using errcode = '23514', detail = 'Esta categoría ya tiene otras debajo.';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_categoria_padre on public.categories;
create trigger trg_categoria_padre
  before insert or update of padre_id, user_id on public.categories
  for each row execute function public.categoria_padre_valido();

create table if not exists public.comercio_reglas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- La clave de src/dominio/comercios.ts, no la descripción del banco.
  comercio text not null check (char_length(comercio) between 2 and 80),
  category_id uuid not null references public.categories(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, comercio)
);
create index if not exists idx_comercio_reglas_categoria on public.comercio_reglas(category_id);

alter table public.comercio_reglas enable row level security;
drop policy if exists "own comercio_reglas" on public.comercio_reglas;
create policy "own comercio_reglas" on public.comercio_reglas for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.categories c where c.id = category_id and c.user_id = auth.uid())
  );
-- Lo que escribe una IA exige una conexión con permiso (ver la 045).
do $$
declare
  regla constant text := '((auth.jwt() ->> ''client_id'') is null or public.mcp_puede_escribir())';
begin
  execute 'drop policy if exists "mcp: alta con permiso" on public.comercio_reglas';
  execute format('create policy "mcp: alta con permiso" on public.comercio_reglas as restrictive for insert to authenticated with check %s', regla);
  execute 'drop policy if exists "mcp: cambios con permiso" on public.comercio_reglas';
  execute format('create policy "mcp: cambios con permiso" on public.comercio_reglas as restrictive for update to authenticated using %s with check %s', regla, regla);
  execute 'drop policy if exists "mcp: bajas con permiso" on public.comercio_reglas';
  execute format('create policy "mcp: bajas con permiso" on public.comercio_reglas as restrictive for delete to authenticated using %s', regla);
end $$;
revoke all on public.comercio_reglas from anon;
grant select, insert, update, delete on public.comercio_reglas to authenticated;
grant select, insert, update, delete on public.comercio_reglas to service_role;

/*
 * Une dos movimientos sueltos que son el mismo dinero:
 *   · pago de tarjeta: sale de débito (−X) y baja la deuda de la tarjeta (−X);
 *   · traspaso: sale de débito (−X) y entra a otro débito (+X);
 *   · disposición: sube la deuda de la tarjeta (+X) y entra a un débito (+X).
 * SECURITY INVOKER: la RLS decide qué filas existen.
 */
create or replace function public.unir_transferencia(p_salida uuid, p_entrada uuid)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  s record;
  e record;
  v_id uuid := gen_random_uuid();
  v_filas int;
begin
  if p_salida is null or p_entrada is null or p_salida = p_entrada then
    raise exception 'transferencia_invalida' using errcode = '22023';
  end if;
  select t.id, t.account_id, t.amount, t.date, t.type, t.transfer_id, a.type as cuenta into s
    from public.transactions t join public.accounts a on a.id = t.account_id where t.id = p_salida for update of t;
  select t.id, t.account_id, t.amount, t.date, t.type, t.transfer_id, a.type as cuenta into e
    from public.transactions t join public.accounts a on a.id = t.account_id where t.id = p_entrada for update of t;
  if s.id is null or e.id is null then
    raise exception 'movimiento_no_encontrado' using errcode = 'P0002';
  end if;
  if s.account_id = e.account_id
     or s.type not in ('transaction', 'sync') or e.type not in ('transaction', 'sync')
     or s.transfer_id is not null or e.transfer_id is not null
     or abs(s.amount) <> abs(e.amount) or s.amount = 0
     or abs(s.date - e.date) > 10
     -- El dinero sale de `s` y entra en `e`.
     or not (case s.cuenta when 'credit' then s.amount > 0 else s.amount < 0 end)
     or not (case e.cuenta when 'credit' then e.amount < 0 else e.amount > 0 end) then
    raise exception 'transferencia_invalida' using errcode = '22023';
  end if;
  update public.transactions set type = 'transfer', transfer_id = v_id, category_id = null where id in (p_salida, p_entrada);
  get diagnostics v_filas = row_count;
  if v_filas <> 2 then
    raise exception 'transferencia_invalida' using errcode = '42501';
  end if;
  return v_id;
end;
$$;
revoke all on function public.unir_transferencia(uuid, uuid) from public, anon;
grant execute on function public.unir_transferencia(uuid, uuid) to authenticated;

/* Deshace unir_transferencia: los dos vuelven a ser movimientos sueltos. */
create or replace function public.separar_transferencia(p_transfer uuid)
returns int
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_filas int;
begin
  update public.transactions
     set type = case when source = 'syncfy' then 'sync' else 'transaction' end, transfer_id = null
   where transfer_id = p_transfer and type = 'transfer';
  get diagnostics v_filas = row_count;
  return v_filas;
end;
$$;
revoke all on function public.separar_transferencia(uuid) from public, anon;
grant execute on function public.separar_transferencia(uuid) to authenticated;

-- Diagnóstico: ahora revisa también la 048.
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
    'version', 48,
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
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'separar_transferencia')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
