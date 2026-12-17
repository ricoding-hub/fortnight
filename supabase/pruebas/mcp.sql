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

-- 6. Escritura (migración 045): la base hace cumplir el permiso de la conexión.
set role authenticated;
select pg_temp.como(current_setting('prueba.a'), null);
select pg_temp.probar('la app aprueba un cliente con escritura', $q$
  insert into public.mcp_conexiones (client_id, client_nombre, permiso) values ('c3', 'Claude', 'escritura')$q$);
select set_config('prueba.cuenta', (select id::text from public.accounts where name = 'BBVA'), false) \gset

select pg_temp.como(current_setting('prueba.a'), 'c1');
select pg_temp.probar('con «lectura» no registra movimientos', format($q$
  insert into public.transactions (user_id, account_id, amount, date, type) values (%L, %L, -50, current_date, 'transaction')$q$,
  current_setting('prueba.a'), current_setting('prueba.cuenta')), true);
select pg_temp.probar('ni cambia cuentas (no toca filas)', $q$ update public.accounts set name = 'hackeada' $q$);
select pg_temp.probar('ni borra cuentas (no toca filas)', $q$ delete from public.accounts $q$);
select pg_temp.probar('ni crea categorías', format($q$
  insert into public.categories (user_id, name, kind) values (%L, 'IA', 'variable')$q$, current_setting('prueba.a')), true);

select pg_temp.como(current_setting('prueba.a'), 'c3');
select pg_temp.igual('con «escritura» el cliente sí puede escribir', 'select public.mcp_puede_escribir()::text', 'true');
select pg_temp.probar('registra un gasto', format($q$
  insert into public.transactions (user_id, account_id, amount, description, date, type, source)
  values (%L, %L, -50, 'café por IA', current_date, 'transaction', 'manual')$q$,
  current_setting('prueba.a'), current_setting('prueba.cuenta')));
select pg_temp.igual('queda marcado como de IA aunque diga otra cosa', $q$
  select source from public.transactions where description = 'café por IA'$q$, 'mcp');
select pg_temp.igual('y el saldo se mueve con el trigger', 'select balance::numeric::text from public.accounts where name = ''BBVA''', '950.00');

select pg_temp.como(current_setting('prueba.b'), 'c3');
select pg_temp.probar('otro usuario con el mismo cliente no escribe en la cuenta de A', format($q$
  insert into public.transactions (user_id, account_id, amount, date, type) values (%L, %L, -1, current_date, 'transaction')$q$,
  current_setting('prueba.b'), current_setting('prueba.cuenta')), true);

select pg_temp.como(current_setting('prueba.a'), null);
select pg_temp.probar('la app edita el movimiento de la IA', $q$
  update public.transactions set description = 'café', source = 'manual' where description = 'café por IA'$q$);
select pg_temp.igual('y sigue marcado como de IA', $q$ select source from public.transactions where description = 'café'$q$, 'mcp');
select pg_temp.probar('la app no se hace pasar por IA', format($q$
  insert into public.transactions (user_id, account_id, amount, description, date, type, source)
  values (%L, %L, -10, 'disfraz', current_date, 'transaction', 'mcp')$q$, current_setting('prueba.a'), current_setting('prueba.cuenta')));
select pg_temp.igual('lo de la app queda como manual', $q$ select source from public.transactions where description = 'disfraz'$q$, 'manual');
select pg_temp.probar('la app cambia el permiso a lectura', $q$ update public.mcp_conexiones set permiso = 'lectura' where client_id = 'c3'$q$);

select pg_temp.como(current_setting('prueba.a'), 'c3');
select pg_temp.probar('al bajarlo a lectura deja de escribir en el acto', format($q$
  insert into public.transactions (user_id, account_id, amount, date, type) values (%L, %L, -5, current_date, 'transaction')$q$,
  current_setting('prueba.a'), current_setting('prueba.cuenta')), true);
reset role;

-- Toda tabla con RLS (salvo las que ya le cierran todo a la IA) tiene las tres políticas.
do $$
declare
  faltan text;
begin
  select string_agg(c.relname, ', ' order by c.relname) into faltan
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relrowsecurity
     and c.relname not in ('mcp_conexiones', 'mcp_ajustes', 'push_llaves', 'syncfy_credentials', 'push_subscriptions', 'profiles')
     and (select count(*) from pg_policies p
           where p.schemaname = 'public' and p.tablename = c.relname
             and p.policyname in ('mcp: alta con permiso', 'mcp: cambios con permiso', 'mcp: bajas con permiso')
             and p.permissive = 'RESTRICTIVE') < 3;
  if faltan is null then raise notice 'OK    toda tabla con RLS exige permiso de escritura a la IA';
  else raise notice 'FALLA tablas sin las políticas de escritura de la 045: %', faltan; end if;
end $$;
