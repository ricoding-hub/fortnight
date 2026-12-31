-- Identificar gastos (migración 048): categorías con padre, reglas por comercio y
-- unir movimientos entre cuentas propias. Datos sintéticos.
\set QUIET on
reset role;
select gen_random_uuid() as a, gen_random_uuid() as b \gset
insert into auth.users (id, email) values (:'a', 'ide-a-' || left(:'a', 8) || '@fortnight.test'), (:'b', 'ide-b-' || left(:'b', 8) || '@fortnight.test');
insert into public.accounts (user_id, name, type, balance) values (:'a', 'Débito', 'debit', 10000) returning id as debito \gset
insert into public.accounts (user_id, name, type, balance) values (:'a', 'Ahorro', 'debit', 500) returning id as ahorro \gset
insert into public.accounts (user_id, name, type, balance) values (:'a', 'Tarjeta', 'credit', 4000) returning id as tarjeta \gset
insert into public.accounts (user_id, name, type, balance) values (:'b', 'De B', 'credit', 4000) returning id as cuenta_b \gset
insert into public.categories (user_id, name, kind) values (:'a', 'Comer', 'variable') returning id as comer \gset
insert into public.categories (user_id, name, kind) values (:'a', 'Sueldo', 'income') returning id as sueldo \gset
insert into public.categories (user_id, name, kind) values (:'b', 'De B', 'variable') returning id as cat_b \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'a', :'debito', -1200, 'Pago tarjeta', '2026-11-13') returning id as sale \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'a', :'tarjeta', -1200, 'Pago recibido', '2026-11-14') returning id as entra \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'a', :'tarjeta', 300, 'Disposición', '2026-11-15') returning id as retiro \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'a', :'ahorro', 300, 'Depósito', '2026-11-15') returning id as llega \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'a', :'tarjeta', -1200, 'Otro pago', '2026-12-20') returning id as lejos \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'b', :'cuenta_b', -1200, 'Pago de B', '2026-11-13') returning id as entra_b \gset
insert into public.mcp_conexiones (user_id, client_id, client_nombre, permiso) values (:'a', 'cw', 'Claude', 'escritura'), (:'a', 'cr', 'Lector', 'lectura');
select format('%s,%s,%s', (select balance from public.accounts where id = :'debito'), (select balance from public.accounts where id = :'ahorro'), (select balance from public.accounts where id = :'tarjeta')) as saldos \gset
select set_config('p.saldos', :'saldos', false), set_config('p.debito', :'debito', false), set_config('p.ahorro', :'ahorro', false), set_config('p.tarjeta', :'tarjeta', false) \g /dev/null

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
  if debe_fallar then raise notice 'OK    % (%)', nombre, sqlstate; else raise notice 'FALLA %: % %', nombre, sqlstate, left(sqlerrm, 160); end if;
end $$;
create or replace function pg_temp.igual(nombre text, consulta text, esperado text) returns void language plpgsql as $$
declare v text;
begin
  execute consulta into v;
  if v is not distinct from esperado then raise notice 'OK    %', nombre; else raise notice 'FALLA %: dio % y se esperaba %', nombre, v, esperado; end if;
exception when others then raise notice 'FALLA %: % %', nombre, sqlstate, left(sqlerrm, 160);
end $$;
\set saldos_sql 'select format(''%s,%s,%s'', (select balance from public.accounts where id = current_setting(''p.debito'')::uuid), (select balance from public.accounts where id = current_setting(''p.ahorro'')::uuid), (select balance from public.accounts where id = current_setting(''p.tarjeta'')::uuid))'

select pg_temp.como(:'a', null);
-- 1. Categorías con padre: un nivel, mías y de gasto.
insert into public.categories (user_id, name, kind, padre_id) values (:'a', 'Restaurantes', 'variable', :'comer') returning id as resta \gset
select pg_temp.igual('categorías: una puede colgar de otra', format('select padre_id::text from public.categories where id = %L', :'resta'), :'comer');
select pg_temp.probar('categorías: no hay segundo nivel', format('insert into public.categories (user_id, name, kind, padre_id) values (%L, ''Tacos'', ''variable'', %L)', :'a', :'resta'), true);
select pg_temp.probar('categorías: no cuelga de sí misma', format('update public.categories set padre_id = id where id = %L', :'resta'), true);
select pg_temp.probar('categorías: no cuelga de una de ingreso', format('update public.categories set padre_id = %L where id = %L', :'sueldo', :'resta'), true);
select pg_temp.probar('categorías: no cuelga de la de otra persona', format('update public.categories set padre_id = %L where id = %L', :'cat_b', :'resta'), true);

-- 2. Reglas por comercio.
select pg_temp.probar('reglas: guardo una', format('insert into public.comercio_reglas (comercio, category_id) values (''tienda uno'', %L)', :'resta'));
select pg_temp.probar('reglas: una por comercio', format('insert into public.comercio_reglas (comercio, category_id) values (''tienda uno'', %L)', :'comer'), true);
select pg_temp.probar('reglas: no con la categoría de otra persona', format('insert into public.comercio_reglas (comercio, category_id) values (''tienda dos'', %L)', :'cat_b'), true);
select pg_temp.como(:'b', null);
select pg_temp.igual('reglas: B no ve las de A', 'select count(*)::text from public.comercio_reglas', '0');
select pg_temp.como(:'a', 'cr');
select pg_temp.probar('reglas: una IA de lectura no escribe', format('insert into public.comercio_reglas (comercio, category_id) values (''tienda tres'', %L)', :'comer'), true);
select pg_temp.como(:'a', 'cw');
select pg_temp.probar('reglas: una IA con escritura sí', format('insert into public.comercio_reglas (comercio, category_id) values (''tienda tres'', %L)', :'comer'));

-- 3. Unir y separar movimientos entre cuentas propias.
select pg_temp.como(:'a', 'cr');
select pg_temp.probar('unir: una IA de lectura no puede', format('select public.unir_transferencia(%L, %L)', :'sale', :'entra'), true);
select pg_temp.como(:'a', null);
select pg_temp.probar('unir: el sentido importa', format('select public.unir_transferencia(%L, %L)', :'entra', :'sale'), true);
select pg_temp.probar('unir: montos distintos no', format('select public.unir_transferencia(%L, %L)', :'sale', :'llega'), true);
select pg_temp.probar('unir: con más de 10 días no', format('select public.unir_transferencia(%L, %L)', :'sale', :'lejos'), true);
select pg_temp.probar('unir: con el movimiento de otra persona no', format('select public.unir_transferencia(%L, %L)', :'sale', :'entra_b'), true);
select pg_temp.probar('unir: un pago de tarjeta', format('select public.unir_transferencia(%L, %L)', :'sale', :'entra'));
select pg_temp.probar('unir: una disposición de la tarjeta', format('select public.unir_transferencia(%L, %L)', :'retiro', :'llega'));
select pg_temp.igual('unir: quedan en pareja', format('select count(*)::text || '','' || count(distinct transfer_id)::text from public.transactions where id in (%L, %L, %L, %L) and type = ''transfer''', :'sale', :'entra', :'retiro', :'llega'), '4,2');
select pg_temp.igual('unir: ningún saldo cambia', :'saldos_sql', current_setting('p.saldos'));
select pg_temp.probar('unir: no dos veces', format('select public.unir_transferencia(%L, %L)', :'sale', :'entra'), true);
select transfer_id as par from public.transactions where id = :'sale' \gset
select pg_temp.como(:'b', null);
select pg_temp.igual('separar: B no toca lo de A', format('select public.separar_transferencia(%L)::text', :'par'), '0');
select pg_temp.como(:'a', null);
select pg_temp.igual('separar: vuelven a ser sueltos', format('select public.separar_transferencia(%L)::text', :'par'), '2');
select pg_temp.igual('separar: y el saldo sigue igual', :'saldos_sql', current_setting('p.saldos'));
reset role;
