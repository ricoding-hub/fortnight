-- 046: importar estados de cuenta por MCP (v1.24).
--
--   · card_statements guarda el estado del banco completo: fecha límite real,
--     periodo, saldo deudor total, saldo anterior, MSI por facturar y límite.
--     Una fila importada se marca origen = 'estado_cuenta'.
--   · installments.clave: llave natural de un MSI importado, para que volver a
--     subir el estado (o el del mes siguiente) no cree el plan otra vez.
--   · mcp_propuestas: lo que el MCP propone importar. Nada se escribe hasta que
--     el usuario confirma; la propuesta vence en 24 h y se aplica una sola vez.
--   · aplicar_propuesta / deshacer_propuesta: aplican y revierten TODO en una
--     transacción, con el token del usuario (security invoker: RLS y las
--     políticas «mcp: … con permiso» de la 045 siguen mandando).
--
-- Se puede correr más de una vez.

-- 1. Estado de cuenta completo.
alter table public.card_statements add column if not exists due_date date;
alter table public.card_statements add column if not exists period_start date;
alter table public.card_statements add column if not exists statement_balance numeric(14,2);
alter table public.card_statements add column if not exists previous_balance numeric(14,2);
alter table public.card_statements add column if not exists msi_pending numeric(14,2);
alter table public.card_statements add column if not exists credit_limit numeric(14,2);
alter table public.card_statements add column if not exists origen text not null default 'manual';
alter table public.card_statements add column if not exists propuesta_id uuid;
alter table public.card_statements drop constraint if exists card_statements_origen_check;
alter table public.card_statements add constraint card_statements_origen_check
  check (origen in ('manual', 'estado_cuenta'));

-- 2. Llave natural de los MSI importados (los NULL no chocan entre sí).
alter table public.installments add column if not exists clave text;
create unique index if not exists ux_installments_user_clave on public.installments (user_id, clave);

-- 3. Propuestas del MCP.
create table if not exists public.mcp_propuestas (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id   text,
  tipo        text not null check (tipo in ('estado_cuenta')),
  account_id  uuid references public.accounts(id) on delete cascade,
  entrada     jsonb not null,
  plan        jsonb not null,
  estado      text not null default 'pendiente' check (estado in ('pendiente', 'aplicada', 'descartada', 'deshecha')),
  resultado   jsonb,
  creada_en   timestamptz not null default now(),
  vence_en    timestamptz not null default now() + interval '24 hours',
  aplicada_en timestamptz,
  deshecha_en timestamptz
);
create index if not exists idx_mcp_propuestas_usuario on public.mcp_propuestas (user_id, creada_en desc);
alter table public.mcp_propuestas enable row level security;
drop policy if exists "own mcp propuestas" on public.mcp_propuestas;
create policy "own mcp propuestas" on public.mcp_propuestas
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- Las tres de la 045: una conexión de sólo lectura no propone ni aplica.
drop policy if exists "mcp: alta con permiso" on public.mcp_propuestas;
create policy "mcp: alta con permiso" on public.mcp_propuestas as restrictive for insert to authenticated
  with check ((auth.jwt() ->> 'client_id') is null or public.mcp_puede_escribir());
drop policy if exists "mcp: cambios con permiso" on public.mcp_propuestas;
create policy "mcp: cambios con permiso" on public.mcp_propuestas as restrictive for update to authenticated
  using ((auth.jwt() ->> 'client_id') is null or public.mcp_puede_escribir())
  with check ((auth.jwt() ->> 'client_id') is null or public.mcp_puede_escribir());
drop policy if exists "mcp: bajas con permiso" on public.mcp_propuestas;
create policy "mcp: bajas con permiso" on public.mcp_propuestas as restrictive for delete to authenticated
  using ((auth.jwt() ->> 'client_id') is null or public.mcp_puede_escribir());
revoke all on public.mcp_propuestas from anon;
grant select, insert, update, delete on public.mcp_propuestas to authenticated;
grant all on public.mcp_propuestas to service_role;

-- 4. Aplicar una propuesta. `p_ops` lo arma el servidor MCP a partir del plan
-- guardado y de lo que el usuario eligió al confirmar:
--   msi_crear   [{clave, nombre, total, mensual, meses, inicio, cero, billing_offset}]
--   msi_ligar   [{id, clave}]
--   insertar    [{cuenta, monto, fecha, descripcion, categoria?, tipo, clave, transfer?, msi?}]
--   ligar       [{id, clave}]            filas existentes sin llave: reciben la del renglón
--   adoptar     [{id, msi}]              una compra existente pasa a ser el cargo del plan
--   transferir  [{id, transfer}]         una fila existente se vuelve la otra mitad de un pago
--   estado      {cut_date, due_date, period_start, no_interest_amount, min_amount,
--                statement_balance, previous_balance, msi_pending, credit_limit}
--   cuenta      {track_statement?, cut_day?, payment_due_day?, payment_grace_days?}
--   ajuste      {corte, objetivo, mantener_saldo_actual}
create or replace function public.aplicar_propuesta(p_id uuid, p_ops jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_uid uuid := auth.uid();
  v_prop public.mcp_propuestas%rowtype;
  v_cuenta uuid;
  r jsonb;
  v_id uuid;
  v_tid uuid;
  v_tipo text;
  v_msi jsonb := '{}';
  v_trf jsonb := '{}';
  v_creadas uuid[] := '{}';
  v_ajustes uuid[] := '{}';
  v_msi_creados uuid[] := '{}';
  v_msi_ligados jsonb := '[]';
  v_ligadas jsonb := '[]';
  v_adoptadas jsonb := '[]';
  v_transferidas jsonb := '[]';
  v_estado jsonb;
  v_estado_id uuid;
  v_estado_previo jsonb;
  v_cuenta_previa jsonb;
  v_corte date;
  v_saldo numeric;
  v_despues numeric;
  v_delta numeric := 0;
  v_saldo_inicial numeric;
  v_comp numeric := 0;
  v_obs date;
  v_res jsonb;
begin
  if v_uid is null then
    raise exception 'sin_sesion' using errcode = '42501';
  end if;
  select * into v_prop from public.mcp_propuestas where id = p_id for update;
  if not found then
    raise exception 'propuesta_no_encontrada' using errcode = 'P0002';
  end if;
  if v_prop.estado <> 'pendiente' then
    raise exception 'propuesta_%', v_prop.estado using errcode = 'P0001';
  end if;
  if v_prop.vence_en < now() then
    raise exception 'propuesta_vencida' using errcode = 'P0001';
  end if;
  v_cuenta := v_prop.account_id;
  select balance into v_saldo_inicial from public.accounts where id = v_cuenta and user_id = v_uid;
  if not found then
    raise exception 'cuenta_no_encontrada' using errcode = '42501';
  end if;

  -- MSI nuevos (antes que los movimientos: el cargo necesita el id del plan).
  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'msi_crear', '[]'::jsonb)) loop
    v_id := null;
    insert into public.installments (user_id, account_id, name, total_amount, monthly_amount, months_total, months_paid,
                                     start_date, status, is_zero_interest, month_status, billing_offset, clave)
    values (v_uid, v_cuenta, r ->> 'nombre', (r ->> 'total')::numeric, (r ->> 'mensual')::numeric, (r ->> 'meses')::int, 0,
            (r ->> 'inicio')::date, 'active', coalesce((r ->> 'cero')::boolean, true), '{"_v": 2}'::jsonb,
            coalesce((r ->> 'billing_offset')::int, 0), r ->> 'clave')
    on conflict (user_id, clave) do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from public.installments where user_id = v_uid and clave = r ->> 'clave';
    else
      v_msi_creados := v_msi_creados || v_id;
    end if;
    v_msi := v_msi || jsonb_build_object(r ->> 'clave', v_id);
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'msi_ligar', '[]'::jsonb)) loop
    update public.installments set clave = r ->> 'clave'
     where id = (r ->> 'id')::uuid and clave is null
       and not exists (select 1 from public.installments i2 where i2.user_id = v_uid and i2.clave = r ->> 'clave');
    if found then
      v_msi_ligados := v_msi_ligados || jsonb_build_object('id', r ->> 'id', 'clave', r ->> 'clave');
    end if;
    v_msi := v_msi || jsonb_build_object(r ->> 'clave', r ->> 'id');
  end loop;

  -- Movimientos nuevos. La llave del renglón hace que repetir no duplique.
  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'insertar', '[]'::jsonb)) loop
    v_tid := null;
    if r ? 'transfer' then
      if not v_trf ? (r ->> 'transfer') then
        v_trf := v_trf || jsonb_build_object(r ->> 'transfer', gen_random_uuid());
      end if;
      v_tid := (v_trf ->> (r ->> 'transfer'))::uuid;
    end if;
    v_id := null;
    insert into public.transactions (user_id, account_id, amount, category_id, description, date, type, external_id, transfer_id, installment_id)
    values (v_uid, (r ->> 'cuenta')::uuid, (r ->> 'monto')::numeric, nullif(r ->> 'categoria', '')::uuid, r ->> 'descripcion',
            (r ->> 'fecha')::date, r ->> 'tipo', r ->> 'clave', v_tid,
            case when r ? 'msi' then (v_msi ->> (r ->> 'msi'))::uuid end)
    on conflict (user_id, external_id) do nothing
    returning id into v_id;
    if v_id is not null then
      v_creadas := v_creadas || v_id;
    end if;
  end loop;

  -- Lo que ya existía y coincide: recibe la llave del renglón.
  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'ligar', '[]'::jsonb)) loop
    update public.transactions set external_id = r ->> 'clave'
     where id = (r ->> 'id')::uuid and external_id is null
       and not exists (select 1 from public.transactions t2 where t2.user_id = v_uid and t2.external_id = r ->> 'clave');
    if found then
      v_ligadas := v_ligadas || jsonb_build_object('id', r ->> 'id', 'clave', r ->> 'clave');
    end if;
  end loop;

  -- Una compra capturada antes se vuelve el cargo del plan («Fue a meses»).
  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'adoptar', '[]'::jsonb)) loop
    select type into v_tipo from public.transactions where id = (r ->> 'id')::uuid;
    update public.transactions set type = 'installment', installment_id = (v_msi ->> (r ->> 'msi'))::uuid
     where id = (r ->> 'id')::uuid and installment_id is null and type in ('transaction', 'sync');
    if found then
      v_adoptadas := v_adoptadas || jsonb_build_object('id', r ->> 'id', 'tipo', v_tipo);
    end if;
  end loop;

  -- Un gasto o ingreso ya capturado en la otra cuenta se vuelve la mitad del pago.
  for r in select * from jsonb_array_elements(coalesce(p_ops -> 'transferir', '[]'::jsonb)) loop
    if not v_trf ? (r ->> 'transfer') then
      v_trf := v_trf || jsonb_build_object(r ->> 'transfer', gen_random_uuid());
    end if;
    select type into v_tipo from public.transactions where id = (r ->> 'id')::uuid;
    update public.transactions set type = 'transfer', transfer_id = (v_trf ->> (r ->> 'transfer'))::uuid
     where id = (r ->> 'id')::uuid and transfer_id is null and type in ('transaction', 'sync');
    if found then
      v_transferidas := v_transferidas || jsonb_build_object('id', r ->> 'id', 'tipo', v_tipo);
    end if;
  end loop;

  -- Cifras del banco. Si ya había una fila de ese corte (±3 días: la app pudo
  -- guardarla con el día de corte configurado), se actualiza esa.
  v_estado := p_ops -> 'estado';
  if v_estado is not null and jsonb_typeof(v_estado) = 'object' then
    select to_jsonb(cs) into v_estado_previo
      from public.card_statements cs
     where cs.account_id = v_cuenta
       and abs(cs.cut_date - (v_estado ->> 'cut_date')::date) <= 3
     order by abs(cs.cut_date - (v_estado ->> 'cut_date')::date), cs.updated_at desc
     limit 1;
    if v_estado_previo is not null then
      v_estado_id := (v_estado_previo ->> 'id')::uuid;
      update public.card_statements set
        cut_date = (v_estado ->> 'cut_date')::date,
        no_interest_amount = (v_estado ->> 'no_interest_amount')::numeric,
        min_amount = (v_estado ->> 'min_amount')::numeric,
        due_date = (v_estado ->> 'due_date')::date,
        period_start = (v_estado ->> 'period_start')::date,
        statement_balance = (v_estado ->> 'statement_balance')::numeric,
        previous_balance = (v_estado ->> 'previous_balance')::numeric,
        msi_pending = (v_estado ->> 'msi_pending')::numeric,
        credit_limit = (v_estado ->> 'credit_limit')::numeric,
        origen = 'estado_cuenta',
        propuesta_id = p_id,
        updated_at = now()
      where id = v_estado_id;
    else
      insert into public.card_statements (user_id, account_id, cut_date, no_interest_amount, min_amount, due_date, period_start,
                                          statement_balance, previous_balance, msi_pending, credit_limit, origen, propuesta_id)
      values (v_uid, v_cuenta, (v_estado ->> 'cut_date')::date, (v_estado ->> 'no_interest_amount')::numeric,
              (v_estado ->> 'min_amount')::numeric, (v_estado ->> 'due_date')::date, (v_estado ->> 'period_start')::date,
              (v_estado ->> 'statement_balance')::numeric, (v_estado ->> 'previous_balance')::numeric,
              (v_estado ->> 'msi_pending')::numeric, (v_estado ->> 'credit_limit')::numeric, 'estado_cuenta', p_id)
      returning id into v_estado_id;
    end if;
  end if;

  -- Configuración de la tarjeta (sólo lo que el usuario aceptó).
  if p_ops ? 'cuenta' and jsonb_typeof(p_ops -> 'cuenta') = 'object' then
    select jsonb_build_object('track_statement', track_statement, 'cut_day', cut_day,
                              'payment_due_day', payment_due_day, 'payment_grace_days', payment_grace_days)
      into v_cuenta_previa from public.accounts where id = v_cuenta;
    update public.accounts set
      track_statement = case when p_ops -> 'cuenta' ? 'track_statement' then (p_ops -> 'cuenta' ->> 'track_statement')::boolean else track_statement end,
      cut_day = case when p_ops -> 'cuenta' ? 'cut_day' then (p_ops -> 'cuenta' ->> 'cut_day')::int else cut_day end,
      payment_due_day = case when p_ops -> 'cuenta' ? 'payment_due_day' then (p_ops -> 'cuenta' ->> 'payment_due_day')::int else payment_due_day end,
      payment_grace_days = case when p_ops -> 'cuenta' ? 'payment_grace_days' then (p_ops -> 'cuenta' ->> 'payment_grace_days')::int else payment_grace_days end
    where id = v_cuenta;
  end if;

  -- El ajuste se calcula AQUÍ, después de insertar: el saldo al corte de la app
  -- (saldo − lo posterior al corte) tiene que ser el del banco. Va con fecha del
  -- corte: con fecha de hoy, la app lo leería como un pago y el estado saldría
  -- pagado.
  --
  -- Si después del corte el usuario fijó su saldo a mano (un ajuste suyo), ese
  -- saldo era la verdad de ese día: lo importado habla del pasado, no de hoy.
  -- Una compensación en esa fecha deja el saldo de hoy como estaba antes de
  -- importar (deshace todo lo que movió la importación: renglones, cargos de
  -- MSI y el ajuste del corte).
  if p_ops ? 'ajuste' and jsonb_typeof(p_ops -> 'ajuste') = 'object' then
    v_corte := (p_ops -> 'ajuste' ->> 'corte')::date;
    select balance into v_saldo from public.accounts where id = v_cuenta;
    select coalesce(sum(amount), 0) into v_despues from public.transactions where account_id = v_cuenta and date > v_corte;
    v_delta := round((p_ops -> 'ajuste' ->> 'objetivo')::numeric - (coalesce(v_saldo, 0) - v_despues), 2);
    if abs(v_delta) >= 0.01 then
      insert into public.transactions (user_id, account_id, amount, description, date, type, external_id)
      values (v_uid, v_cuenta, v_delta, 'Ajuste al estado de cuenta del ' || to_char(v_corte, 'DD/MM/YYYY'), v_corte, 'adjustment',
              'edc:ajuste:' || p_id::text)
      returning id into v_id;
      v_ajustes := v_ajustes || v_id;
    else
      v_delta := 0;
    end if;
    if coalesce((p_ops -> 'ajuste' ->> 'mantener_saldo_actual')::boolean, true) then
      select max(date) into v_obs from public.transactions
       where account_id = v_cuenta and type = 'adjustment' and date > v_corte and installment_id is null
         and (external_id is null or external_id not like 'edc:%');
      if v_obs is not null then
        select balance into v_saldo from public.accounts where id = v_cuenta;
        v_comp := round(coalesce(v_saldo_inicial, 0) - coalesce(v_saldo, 0), 2);
        if abs(v_comp) >= 0.01 then
          insert into public.transactions (user_id, account_id, amount, description, date, type, external_id)
          values (v_uid, v_cuenta, v_comp, 'Conserva el saldo que fijaste el ' || to_char(v_obs, 'DD/MM/YYYY'), v_obs, 'adjustment',
                  'edc:compensa:' || p_id::text)
          returning id into v_id;
          v_ajustes := v_ajustes || v_id;
        else
          v_comp := 0;
        end if;
      end if;
    end if;
  end if;

  v_res := jsonb_build_object(
    'transacciones', to_jsonb(v_creadas),
    'ajustes', to_jsonb(v_ajustes),
    'ligadas', v_ligadas,
    'adoptadas', v_adoptadas,
    'transferidas', v_transferidas,
    'msi_creados', to_jsonb(v_msi_creados),
    'msi_ligados', v_msi_ligados,
    'estado_id', v_estado_id,
    'estado_previo', v_estado_previo,
    'cuenta_previa', v_cuenta_previa,
    'ajuste', v_delta,
    'compensacion', v_comp
  );
  update public.mcp_propuestas set estado = 'aplicada', aplicada_en = now(), resultado = v_res where id = p_id;

  select balance into v_saldo from public.accounts where id = v_cuenta;
  return v_res || jsonb_build_object('saldo_nuevo', v_saldo);
end;
$$;
revoke all on function public.aplicar_propuesta(uuid, jsonb) from public, anon;
grant execute on function public.aplicar_propuesta(uuid, jsonb) to authenticated;

-- 5. Deshacer una propuesta aplicada: todo vuelve como estaba, en una transacción.
create or replace function public.deshacer_propuesta(p_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_prop public.mcp_propuestas%rowtype;
  v_res jsonb;
  r jsonb;
  v_previo jsonb;
  v_borradas int := 0;
  v_saldo numeric;
begin
  if auth.uid() is null then
    raise exception 'sin_sesion' using errcode = '42501';
  end if;
  select * into v_prop from public.mcp_propuestas where id = p_id for update;
  if not found then
    raise exception 'propuesta_no_encontrada' using errcode = 'P0002';
  end if;
  if v_prop.estado <> 'aplicada' then
    raise exception 'propuesta_%', v_prop.estado using errcode = 'P0001';
  end if;
  v_res := coalesce(v_prop.resultado, '{}'::jsonb);

  -- Primero lo que se volvió transferencia o cargo: regresa a como era.
  for r in select * from jsonb_array_elements(coalesce(v_res -> 'transferidas', '[]'::jsonb)) loop
    update public.transactions set type = coalesce(r ->> 'tipo', 'transaction'), transfer_id = null
     where id = (r ->> 'id')::uuid and type = 'transfer';
  end loop;
  for r in select * from jsonb_array_elements(coalesce(v_res -> 'adoptadas', '[]'::jsonb)) loop
    update public.transactions set type = coalesce(r ->> 'tipo', 'transaction'), installment_id = null
     where id = (r ->> 'id')::uuid and type = 'installment';
  end loop;

  delete from public.transactions
   where id in (select (jsonb_array_elements_text(coalesce(v_res -> 'transacciones', '[]'::jsonb)))::uuid
                union all
                select (jsonb_array_elements_text(coalesce(v_res -> 'ajustes', '[]'::jsonb)))::uuid);
  get diagnostics v_borradas = row_count;

  for r in select * from jsonb_array_elements(coalesce(v_res -> 'ligadas', '[]'::jsonb)) loop
    update public.transactions set external_id = null where id = (r ->> 'id')::uuid and external_id = r ->> 'clave';
  end loop;

  delete from public.installments
   where id in (select (jsonb_array_elements_text(coalesce(v_res -> 'msi_creados', '[]'::jsonb)))::uuid);
  for r in select * from jsonb_array_elements(coalesce(v_res -> 'msi_ligados', '[]'::jsonb)) loop
    update public.installments set clave = null where id = (r ->> 'id')::uuid and clave = r ->> 'clave';
  end loop;

  v_previo := v_res -> 'estado_previo';
  if v_res ->> 'estado_id' is not null then
    if v_previo is null or jsonb_typeof(v_previo) = 'null' then
      delete from public.card_statements where id = (v_res ->> 'estado_id')::uuid;
    else
      update public.card_statements set
        cut_date = (v_previo ->> 'cut_date')::date,
        no_interest_amount = (v_previo ->> 'no_interest_amount')::numeric,
        min_amount = (v_previo ->> 'min_amount')::numeric,
        due_date = (v_previo ->> 'due_date')::date,
        period_start = (v_previo ->> 'period_start')::date,
        statement_balance = (v_previo ->> 'statement_balance')::numeric,
        previous_balance = (v_previo ->> 'previous_balance')::numeric,
        msi_pending = (v_previo ->> 'msi_pending')::numeric,
        credit_limit = (v_previo ->> 'credit_limit')::numeric,
        origen = coalesce(v_previo ->> 'origen', 'manual'),
        propuesta_id = (v_previo ->> 'propuesta_id')::uuid,
        updated_at = now()
      where id = (v_res ->> 'estado_id')::uuid;
    end if;
  end if;

  if v_res -> 'cuenta_previa' is not null and jsonb_typeof(v_res -> 'cuenta_previa') = 'object' then
    update public.accounts set
      track_statement = coalesce((v_res -> 'cuenta_previa' ->> 'track_statement')::boolean, track_statement),
      cut_day = (v_res -> 'cuenta_previa' ->> 'cut_day')::int,
      payment_due_day = (v_res -> 'cuenta_previa' ->> 'payment_due_day')::int,
      payment_grace_days = (v_res -> 'cuenta_previa' ->> 'payment_grace_days')::int
    where id = v_prop.account_id;
  end if;

  update public.mcp_propuestas set estado = 'deshecha', deshecha_en = now() where id = p_id;
  select balance into v_saldo from public.accounts where id = v_prop.account_id;
  return jsonb_build_object('borradas', v_borradas, 'saldo_nuevo', v_saldo);
end;
$$;
revoke all on function public.deshacer_propuesta(uuid) from public, anon;
grant execute on function public.deshacer_propuesta(uuid) to authenticated;

-- 6. Diagnóstico: ahora revisa también la 046.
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
    'version', 46,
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
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'deshacer_propuesta')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
