-- MCP (migración 044): conexiones, permisos de clientes de IA y el hook del token.
-- Un «cliente de IA» es un token con el claim client_id; la PWA no lo trae.
\set QUIET on
select gen_random_uuid() as a, gen_random_uuid() as b \gset
insert into auth.users (id, email) values (:'a', 'mcp-a-' || left(:'a', 8) || '@fortnight.test'), (:'b', 'mcp-b-' || left(:'b', 8) || '@fortnight.test');
-- Datos de A que un cliente de IA nunca debe ver.
insert into public.syncfy_credentials (user_id, syncfy_id_credential, syncfy_id_user, institution_name) values (:'a', 'cred', 'usr', 'BBVA');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (:'a', 'https://web.push.apple.com/' || :'a', 'p', 'a');
insert into public.accounts (user_id, name, type, balance) values (:'a', 'BBVA', 'debit', 1000);
select set_config('prueba.a', :'a', false), set_config('prueba.b', :'b', false) \gset

-- El hook (lo corre supabase_auth_admin; aquí como postgres).
create or replace function pg_temp.hook(evento jsonb) returns jsonb language sql as $$ select public.fortnight_access_token_hook(evento) $$;
do $$
declare
  url constant text := 'https://fortnight-ricoding.vercel.app/api/mcp';
  r jsonb;
begin
  r := pg_temp.hook('{"claims": {"aud": "authenticated", "sub": "x", "client_id": "c1"}}');
  if r #>> '{claims,fortnight_recurso}' is distinct from url then raise notice 'FALLA hook: sin fortnight_recurso (%)', r; else raise notice 'OK    hook: agrega fortnight_recurso a los tokens OAuth'; end if;
  if r -> 'claims' -> 'aud' is distinct from jsonb_build_array('authenticated', url) then raise notice 'FALLA hook: aud %', r -> 'claims' -> 'aud'; else raise notice 'OK    hook: aud en arreglo con la URL del MCP'; end if;
  r := pg_temp.hook('{"client_id": "c1", "claims": {"aud": "authenticated", "sub": "x"}}');
  if r #>> '{claims,fortnight_recurso}' is distinct from url then raise notice 'FALLA hook: client_id fuera de claims'; else raise notice 'OK    hook: también con client_id fuera de claims'; end if;
  r := pg_temp.hook('{"claims": {"aud": "authenticated", "sub": "x"}}');
  if r is distinct from '{"claims": {"aud": "authenticated", "sub": "x"}}'::jsonb then raise notice 'FALLA hook: tocó un token de la PWA (%)', r; else raise notice 'OK    hook: sin client_id (PWA) no cambia nada'; end if;
  update public.mcp_ajustes set valor = 'false' where clave = 'aud_arreglo';
  r := pg_temp.hook('{"claims": {"aud": "authenticated", "sub": "x", "client_id": "c1"}}');
  if r #>> '{claims,aud}' <> 'authenticated' or r #>> '{claims,fortnight_recurso}' is distinct from url then raise notice 'FALLA hook: bandera apagada %', r; else raise notice 'OK    hook: con la bandera apagada, sólo el claim propio (plan B)'; end if;
  update public.mcp_ajustes set valor = 'true' where clave = 'aud_arreglo';
  if has_function_privilege('supabase_auth_admin', 'public.fortnight_access_token_hook(jsonb)', 'execute')
     and not has_function_privilege('authenticated', 'public.fortnight_access_token_hook(jsonb)', 'execute')
     and not has_function_privilege('anon', 'public.fortnight_access_token_hook(jsonb)', 'execute')
  then raise notice 'OK    hook: sólo supabase_auth_admin lo ejecuta'; else raise notice 'FALLA hook: permisos de ejecución'; end if;
end $$;

set role authenticated;
create or replace function pg_temp.como(uid text, cliente text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when cliente is null then json_build_object('sub', uid, 'role', 'authenticated')::text
         else json_build_object('sub', uid, 'role', 'authenticated', 'client_id', cliente)::text end, false);
end $$;
create or replace function pg_temp.probar(nombre text, sentencia text, debe_fallar boolean default false) returns void language plpgsql as $$
begin
  execute sentencia;
  if debe_fallar then raise notice 'FALLA %: debía fallar y pasó', nombre; else raise notice 'OK    %', nombre; end if;
exception when others then
  if debe_fallar then raise notice 'OK    % (%)', nombre, sqlstate; else raise notice 'FALLA %: % %', nombre, sqlstate, left(sqlerrm, 140); end if;
end $$;
create or replace function pg_temp.igual(nombre text, consulta text, esperado text) returns void language plpgsql as $$
declare v text;
begin
  execute consulta into v;
  if v is not distinct from esperado then raise notice 'OK    %', nombre; else raise notice 'FALLA %: dio % y se esperaba %', nombre, v, esperado; end if;
exception when others then raise notice 'FALLA %: % %', nombre, sqlstate, left(sqlerrm, 140);
end $$;

-- 1. Desde la PWA (sin client_id), A aprueba dos clientes y revoca uno.
select pg_temp.como(current_setting('prueba.a'), null);
select pg_temp.probar('la app registra una conexión', $q$
  insert into public.mcp_conexiones (client_id, client_nombre, redirect_host, permiso) values ('c1', 'Claude', 'claude.ai', 'lectura')$q$);
select pg_temp.probar('la app registra otra', $q$
  insert into public.mcp_conexiones (client_id, client_nombre, permiso) values ('c2', 'ChatGPT', 'escritura')$q$);
select pg_temp.probar('y la revoca', $q$
  update public.mcp_conexiones set revocada_en = now() where client_id = 'c2'$q$);
select pg_temp.igual('desde la app no hay conexión actual (no es un cliente de IA)', 'select count(*)::text from public.mcp_conexion_actual()', '0');

-- 2. Como el cliente c1 de A.
select pg_temp.como(current_setting('prueba.a'), 'c1');
select pg_temp.igual('el cliente ve su permiso', 'select permiso from public.mcp_conexion_actual()', 'lectura');
select pg_temp.igual('y lee las cuentas de su usuario', 'select count(*)::text from public.accounts', '1');
select pg_temp.probar('un cliente de IA no se da de alta otra conexión', $q$
  insert into public.mcp_conexiones (client_id, permiso) values ('c3', 'escritura')$q$, true);
select pg_temp.probar('ni se sube de lectura a escritura (no toca filas)', $q$
  update public.mcp_conexiones set permiso = 'escritura' where client_id = 'c1'$q$);
select pg_temp.igual('el permiso sigue en lectura', 'select permiso from public.mcp_conexion_actual()', 'lectura');
select pg_temp.igual('no ve credenciales de Syncfy, ni las suyas', 'select count(*)::text from public.syncfy_credentials', '0');
select pg_temp.igual('no ve suscripciones push, ni las suyas', 'select count(*)::text from public.push_subscriptions', '0');
select pg_temp.probar('no cambia su perfil (no toca filas)', format($q$
  update public.profiles set display_name = 'hackeado' where id = %L$q$, current_setting('prueba.a')));

-- 3. Revocada, o de otro cliente.
select pg_temp.como(current_setting('prueba.a'), 'c2');
select pg_temp.igual('una conexión revocada no da permiso', 'select count(*)::text from public.mcp_conexion_actual()', '0');
select pg_temp.como(current_setting('prueba.a'), 'c9');
select pg_temp.igual('un cliente no aprobado no da permiso', 'select count(*)::text from public.mcp_conexion_actual()', '0');

-- 4. Otro usuario con el mismo cliente no ve nada de A.
select pg_temp.como(current_setting('prueba.b'), 'c1');
select pg_temp.igual('otro usuario no tiene la conexión de A', 'select count(*)::text from public.mcp_conexion_actual()', '0');
select pg_temp.igual('ni ve las conexiones de A', 'select count(*)::text from public.mcp_conexiones', '0');
select pg_temp.igual('ni sus cuentas', 'select count(*)::text from public.accounts', '0');

-- 5. Vuelta a la PWA: el perfil no cambió y ve sus credenciales.
select pg_temp.como(current_setting('prueba.a'), null);
select pg_temp.igual('el perfil sigue igual', format('select (display_name is distinct from ''hackeado'')::text from public.profiles where id = %L', current_setting('prueba.a')), 'true');
select pg_temp.igual('la app sí ve sus credenciales de Syncfy', 'select count(*)::text from public.syncfy_credentials', '1');
reset role;
