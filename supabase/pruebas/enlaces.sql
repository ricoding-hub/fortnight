-- Dividir y prestar desde el movimiento (migración 049). Datos sintéticos.
\set QUIET on
reset role;
select gen_random_uuid() as a, gen_random_uuid() as b, gen_random_uuid() as c \gset
insert into auth.users (id, email) values (:'a', 'enl-a-' || left(:'a', 8) || '@fortnight.test'), (:'b', 'enl-b-' || left(:'b', 8) || '@fortnight.test'), (:'c', 'enl-c-' || left(:'c', 8) || '@fortnight.test');
insert into public.accounts (user_id, name, type, balance) values (:'a', 'Tarjeta', 'credit', 4000) returning id as tarjeta \gset
insert into public.accounts (user_id, name, type, balance) values (:'b', 'De B', 'credit', 4000) returning id as cuenta_b \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'a', :'tarjeta', 1000, 'RESTAURANTE', '2026-11-13') returning id as cena \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'a', :'tarjeta', 500, 'TAXI', '2026-11-13') returning id as taxi \gset
insert into public.transactions (user_id, account_id, amount, description, date) values (:'b', :'cuenta_b', 1000, 'DE B', '2026-11-13') returning id as mov_b \gset
-- Un grupo de A y B; C no está.
insert into public.split_groups (user_id, name) values (:'a', 'Cena') returning id as grupo \gset
insert into public.split_members (group_id, user_id, name, is_me, member_user_id) values (:'grupo', :'a', 'Yo', true, :'a') returning id as ma \gset
insert into public.split_members (group_id, user_id, name, is_me, member_user_id) values (:'grupo', :'a', 'B', false, :'b') returning id as mb \gset
insert into public.split_expenses (group_id, user_id, description, amount, paid_by_member_id, split_method) values (:'grupo', :'a', 'Cena', 1000, :'ma', 'equal') returning id as gasto \gset
insert into public.split_expense_shares (expense_id, member_id, user_id, amount, group_id) values (:'gasto', :'ma', :'a', 500, :'grupo'), (:'gasto', :'mb', :'a', 500, :'grupo');
insert into public.loans (user_id, name, amount, direction) values (:'a', 'Persona', 500, 'owed_to_me') returning id as prestamo \gset
insert into public.loans (user_id, name, amount, direction) values (:'b', 'Otra', 500, 'owed_to_me') returning id as prestamo_b \gset
insert into public.mcp_conexiones (user_id, client_id, client_nombre, permiso) values (:'a', 'cw', 'Claude', 'escritura'), (:'a', 'cr', 'Lector', 'lectura');
select balance::text as saldo from public.accounts where id = :'tarjeta' \gset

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

select pg_temp.como(:'a', null);
select pg_temp.probar('enlaces: ligo mi movimiento con el gasto dividido', format('insert into public.movimiento_enlaces (transaction_id, expense_id) values (%L, %L)', :'cena', :'gasto'));
select pg_temp.probar('enlaces: el mismo gasto no se liga dos veces', format('insert into public.movimiento_enlaces (transaction_id, expense_id) values (%L, %L)', :'taxi', :'gasto'), true);
select pg_temp.probar('enlaces: un movimiento puede repartirse en varios', format('insert into public.movimiento_enlaces (transaction_id, loan_id) values (%L, %L)', :'cena', :'prestamo'));
select pg_temp.probar('enlaces: uno sin destino no', format('insert into public.movimiento_enlaces (transaction_id) values (%L)', :'taxi'), true);
select pg_temp.probar('enlaces: no con el movimiento de otra persona', format('insert into public.movimiento_enlaces (transaction_id, loan_id) values (%L, %L)', :'mov_b', :'prestamo'), true);
select pg_temp.probar('enlaces: no con el préstamo de otra persona', format('insert into public.movimiento_enlaces (transaction_id, loan_id) values (%L, %L)', :'taxi', :'prestamo_b'), true);
select pg_temp.igual('enlaces: ligar no mueve el saldo', format('select balance::text from public.accounts where id = %L', :'tarjeta'), :'saldo');
select pg_temp.igual('enlaces: ni crea movimientos', format('select count(*)::text from public.transactions where account_id = %L', :'tarjeta'), '2');
select pg_temp.como(:'b', null);
select pg_temp.igual('enlaces: B ve el gasto del grupo', format('select count(*)::text from public.split_expenses where id = %L', :'gasto'), '1');
select pg_temp.igual('enlaces: pero no con qué movimiento lo pagó A', 'select count(*)::text from public.movimiento_enlaces', '0');
select pg_temp.probar('enlaces: B liga el mismo gasto con el suyo', format('insert into public.movimiento_enlaces (transaction_id, expense_id) values (%L, %L)', :'mov_b', :'gasto'));
select pg_temp.como(:'c', null);
select pg_temp.probar('enlaces: C, que no está en el grupo, no puede', format('insert into public.movimiento_enlaces (transaction_id, expense_id) values (%L, %L)', :'cena', :'gasto'), true);
select pg_temp.como(:'a', 'cr');
select pg_temp.probar('enlaces: una IA de lectura no liga', format('insert into public.movimiento_enlaces (transaction_id, loan_id) values (%L, %L)', :'taxi', :'prestamo'), true);
select pg_temp.igual('enlaces: ni borra', format('with x as (delete from public.movimiento_enlaces where transaction_id = %L returning 1) select count(*)::text from x', :'cena'), '0');
select pg_temp.como(:'a', null);
delete from public.split_expenses where id = :'gasto';
select pg_temp.igual('enlaces: borrar el gasto dividido quita su enlace y deja el movimiento', format('select (select count(*) from public.movimiento_enlaces where transaction_id = %1$L)::text || '','' || (select count(*) from public.transactions where id = %1$L)::text', :'cena'), '1,1');
delete from public.transactions where id = :'cena';
select pg_temp.igual('enlaces: borrar el movimiento deja el préstamo', format('select count(*)::text from public.loans where id = %L', :'prestamo'), '1');
reset role;
