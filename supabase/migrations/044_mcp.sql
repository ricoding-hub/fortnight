-- v1.22: servidor MCP, Fase 0 (conexión con Claude, ChatGPT o Gemini por OAuth).
--
-- Supabase Auth hace de servidor OAuth 2.1. Cada cliente de IA que el usuario
-- conecta obtiene tokens con el claim `client_id`; con eso se distinguen de las
-- sesiones normales de la PWA, que no lo traen.
--
--   · mcp_conexiones: cada cliente que el usuario aprobó en /oauth/consent, con
--     su permiso (lectura o escritura). Sólo la PWA la escribe: un cliente de IA
--     no puede darse más permiso a sí mismo.
--   · mcp_conexion_actual(): el permiso de la conexión del token que llama, o
--     nada si no existe o está revocada. Es lo que el servidor MCP revisa en
--     cada petición (sin service role).
--   · fortnight_access_token_hook: Custom Access Token Hook. A los tokens OAuth
--     les agrega la URL del MCP como audiencia y como claim propio.
--   · Políticas restrictivas: los tokens OAuth no leen credenciales de Syncfy,
--     suscripciones push ni llaves VAPID, y no escriben el perfil.
--
-- Se puede correr más de una vez.

create table if not exists public.mcp_conexiones (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  client_id     text not null,
  client_nombre text,
  redirect_host text,
  permiso       text not null default 'lectura' check (permiso in ('lectura', 'escritura')),
  creada_en     timestamptz not null default now(),
  ultimo_uso_en timestamptz,
  revocada_en   timestamptz,
  unique (user_id, client_id)
);
alter table public.mcp_conexiones enable row level security;
drop policy if exists "own mcp conexiones" on public.mcp_conexiones;
create policy "own mcp conexiones" on public.mcp_conexiones
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- Sólo la PWA (sin client_id) da de alta, cambia o borra conexiones.
drop policy if exists "mcp conexiones: alta sólo desde la app" on public.mcp_conexiones;
create policy "mcp conexiones: alta sólo desde la app" on public.mcp_conexiones
  as restrictive for insert to authenticated with check ((auth.jwt() ->> 'client_id') is null);
drop policy if exists "mcp conexiones: cambios sólo desde la app" on public.mcp_conexiones;
create policy "mcp conexiones: cambios sólo desde la app" on public.mcp_conexiones
  as restrictive for update to authenticated
  using ((auth.jwt() ->> 'client_id') is null) with check ((auth.jwt() ->> 'client_id') is null);
drop policy if exists "mcp conexiones: bajas sólo desde la app" on public.mcp_conexiones;
create policy "mcp conexiones: bajas sólo desde la app" on public.mcp_conexiones
  as restrictive for delete to authenticated using ((auth.jwt() ->> 'client_id') is null);
revoke all on public.mcp_conexiones from anon;
grant select, insert, update, delete on public.mcp_conexiones to authenticated;
grant all on public.mcp_conexiones to service_role;

-- Ajustes del MCP que lee el hook. Nadie más los ve.
create table if not exists public.mcp_ajustes (
  clave text primary key,
  valor jsonb not null
);
alter table public.mcp_ajustes enable row level security;
revoke all on public.mcp_ajustes from anon, authenticated;
grant all on public.mcp_ajustes to service_role;
-- aud en arreglo (lo que pide la spec). Si Supabase no emite el token así, una
-- migración lo apaga y queda sólo el claim propio `fortnight_recurso`.
insert into public.mcp_ajustes (clave, valor) values ('aud_arreglo', 'true') on conflict (clave) do nothing;

-- Custom Access Token Hook. Sin client_id (la PWA) no toca nada.
create or replace function public.fortnight_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  claims  jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  cliente text := coalesce(nullif(event ->> 'client_id', ''), nullif(claims ->> 'client_id', ''));
  recurso constant text := 'https://fortnight-ricoding.vercel.app/api/mcp';
  arreglo boolean;
  aud     jsonb;
begin
  if cliente is null then
    return event;
  end if;
  claims := jsonb_set(claims, '{fortnight_recurso}', to_jsonb(recurso));
  select (valor #>> '{}')::boolean into arreglo from public.mcp_ajustes where clave = 'aud_arreglo';
  if coalesce(arreglo, true) then
    aud := claims -> 'aud';
    if jsonb_typeof(aud) = 'array' then
      if not aud ? recurso then
        aud := aud || to_jsonb(recurso);
      end if;
    else
      aud := jsonb_build_array(coalesce(aud #>> '{}', 'authenticated'), recurso);
    end if;
    claims := jsonb_set(claims, '{aud}', aud);
  end if;
  return jsonb_set(event, '{claims}', claims);
end;
$$;
revoke all on function public.fortnight_access_token_hook(jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant execute on function public.fortnight_access_token_hook(jsonb) to supabase_auth_admin;
  end if;
end $$;

-- El permiso de la conexión del token que llama. La usa el servidor MCP con el
-- token del usuario: nada de service role.
create or replace function public.mcp_conexion_actual()
returns table (permiso text, client_nombre text)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  uid     uuid := auth.uid();
  cliente text := nullif(auth.jwt() ->> 'client_id', '');
begin
  if uid is null or cliente is null then
    return;
  end if;
  update public.mcp_conexiones c
     set ultimo_uso_en = now()
   where c.user_id = uid and c.client_id = cliente and c.revocada_en is null
     and (c.ultimo_uso_en is null or c.ultimo_uso_en < now() - interval '1 minute');
  return query
    select c.permiso, c.client_nombre
      from public.mcp_conexiones c
     where c.user_id = uid and c.client_id = cliente and c.revocada_en is null;
end;
$$;
revoke all on function public.mcp_conexion_actual() from public, anon;
grant execute on function public.mcp_conexion_actual() to authenticated;

-- Lo que un cliente de IA nunca ve ni toca, aunque sea del mismo usuario.
do $$
declare
  t text;
begin
  foreach t in array array['syncfy_credentials', 'push_subscriptions', 'push_llaves'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "sin clientes de ia" on public.%I', t);
      execute format(
        'create policy "sin clientes de ia" on public.%I as restrictive for all to authenticated '
        'using ((auth.jwt() ->> ''client_id'') is null) with check ((auth.jwt() ->> ''client_id'') is null)', t);
    end if;
  end loop;
end $$;

drop policy if exists "perfil: alta sólo desde la app" on public.profiles;
create policy "perfil: alta sólo desde la app" on public.profiles
  as restrictive for insert to authenticated with check ((auth.jwt() ->> 'client_id') is null);
drop policy if exists "perfil: cambios sólo desde la app" on public.profiles;
create policy "perfil: cambios sólo desde la app" on public.profiles
  as restrictive for update to authenticated
  using ((auth.jwt() ->> 'client_id') is null) with check ((auth.jwt() ->> 'client_id') is null);
drop policy if exists "perfil: bajas sólo desde la app" on public.profiles;
create policy "perfil: bajas sólo desde la app" on public.profiles
  as restrictive for delete to authenticated using ((auth.jwt() ->> 'client_id') is null);

-- Diagnóstico: ahora revisa también la 044.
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
    'version', 44,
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
        and exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'mcp_conexion_actual')
    )
  );
end;
$$;

revoke all on function public.fortnight_estado_esquema() from public, anon;
grant execute on function public.fortnight_estado_esquema() to authenticated;

notify pgrst, 'reload schema';
