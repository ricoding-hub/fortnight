-- Las escrituras que hace la app, con el payload que arma el código, como el
-- usuario autenticado (rol `authenticated`, RLS activo, su id en el JWT).
-- Cada una imprime «OK …» o «FALLA …: código mensaje». Usa un usuario nuevo
-- en cada corrida para poder repetirse sobre la misma base.
\set QUIET on
select gen_random_uuid() as uid, gen_random_uuid() as deb, gen_random_uuid() as cre, gen_random_uuid() as tx, gen_random_uuid() as tr \gset
insert into auth.users (id, email, raw_user_meta_data) values (:'uid', 'prueba-' || left(:'uid', 8) || '@fortnight.test', '{"full_name":"Prueba"}');
select set_config('prueba.uid', :'uid', false), set_config('prueba.deb', :'deb', false), set_config('prueba.cre', :'cre', false),
       set_config('prueba.tx', :'tx', false), set_config('prueba.tr', :'tr', false),
       set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, false) \gset
set role authenticated;

create or replace function pg_temp.probar(nombre text, sentencia text) returns void language plpgsql as $$
begin
  execute sentencia;
  raise notice 'OK    %', nombre;
exception when others then
  raise notice 'FALLA %: % %', nombre, sqlstate, left(sqlerrm, 140);
end $$;

-- 1. La cuenta de débito de la captura, con el payload exacto de AccountFormModal (v1.19).
select pg_temp.probar('alta de cuenta de débito «Plata Cajita»', format($q$
  insert into public.accounts (name, type, balance, color, logo_domain, credit_limit, cut_day, payment_due_day, payment_grace_days, min_payment_pct, user_id, sort_order)
  values ('Plata Cajita', 'debit', 10, null, 'platacard.mx', null, null, null, null, null, %L, 1730000001)
$q$, current_setting('prueba.uid')));

-- 2. Cuentas de apoyo para las demás pruebas (débito y crédito con estado de cuenta).
select pg_temp.probar('alta de cuenta de débito', format($q$
  insert into public.accounts (id, name, type, balance, user_id, sort_order) values (%L, 'BBVA', 'debit', 1000, %L, 1)
$q$, current_setting('prueba.deb'), current_setting('prueba.uid')));
select pg_temp.probar('alta de tarjeta con estado de cuenta y pago mínimo', format($q$
  insert into public.accounts (id, name, type, balance, credit_limit, cut_day, payment_due_day, min_payment_pct, track_statement, user_id, sort_order)
  values (%L, 'Nu', 'credit', 500, 20000, 15, 5, 5, true, %L, 2)
$q$, current_setting('prueba.cre'), current_setting('prueba.uid')));

-- 3. Un gasto: el saldo baja por el trigger.
select pg_temp.probar('registrar un gasto', format($q$
  insert into public.transactions (id, account_id, amount, category_id, description, date, type, user_id)
  values (%L, %L, -100, null, 'Súper', current_date, 'transaction', %L)
$q$, current_setting('prueba.tx'), current_setting('prueba.deb'), current_setting('prueba.uid')));
select pg_temp.probar('el gasto bajó el saldo (1000 → 900)', format($q$
  do $d$ begin if (select balance from public.accounts where id = %L) <> 900 then raise exception 'saldo %%', (select balance from public.accounts where id = %L); end if; end $d$
$q$, current_setting('prueba.deb'), current_setting('prueba.deb')));

-- 4. Editar el monto: el saldo se ajusta por la diferencia (migración 036).
select pg_temp.probar('editar el gasto a 120', format($q$
  update public.transactions set amount = -120 where id = %L
$q$, current_setting('prueba.tx')));
select pg_temp.probar('editar ajustó el saldo (900 → 880)', format($q$
  do $d$ begin if (select balance from public.accounts where id = %L) <> 880 then raise exception 'saldo %%', (select balance from public.accounts where id = %L); end if; end $d$
$q$, current_setting('prueba.deb'), current_setting('prueba.deb')));

-- 5. Pagar la tarjeta: dos partes con el mismo transfer_id (migración 038).
select pg_temp.probar('pagar la tarjeta (transfer)', format($q$
  insert into public.transactions (account_id, amount, description, date, category_id, type, transfer_id, user_id) values
    (%L, -200, 'Pago Nu', current_date, null, 'transfer', %L, %L),
    (%L, -200, 'Pago desde BBVA', current_date, null, 'transfer', %L, %L)
$q$, current_setting('prueba.deb'), current_setting('prueba.tr'), current_setting('prueba.uid'),
     current_setting('prueba.cre'), current_setting('prueba.tr'), current_setting('prueba.uid')));

-- 6. Préstamo con fecha (migración 034).
select pg_temp.probar('préstamo con fecha', format($q$
  insert into public.loans (name, amount, notes, direction, user_id, loan_date) values ('Toño', 300, null, 'owed_to_me', %L, current_date - 3)
$q$, current_setting('prueba.uid')));

-- 7. Plan MSI con el esquema nuevo (migraciones 019 y 036), como useInstallments.create.
select pg_temp.probar('plan MSI', format($q$
  insert into public.installments (name, total_amount, monthly_amount, months_total, months_paid, account_id, user_id, start_date, is_zero_interest, month_status, billing_offset, status)
  values ('iPhone', 12000, 1000, 12, 0, %L, %L, current_date, true, '{"_v":2}', 0, 'active') returning id
$q$, current_setting('prueba.cre'), current_setting('prueba.uid')));

-- 8. Corrección del estado de cuenta (migración 038).
select pg_temp.probar('corrección del estado de cuenta', format($q$
  insert into public.card_statements (account_id, user_id, cut_date, no_interest_amount) values (%L, %L, current_date - 10, 1500)
$q$, current_setting('prueba.cre'), current_setting('prueba.uid')));

-- 9. Grupo nuevo con su RETURNING (migración 029).
select pg_temp.probar('crear un grupo', format($q$
  with g as (insert into public.split_groups (user_id, name, emoji) values (%L, 'Viaje', null) returning id) select id from g
$q$, current_setting('prueba.uid')));

-- 10. Ajustes de la app.
select pg_temp.probar('orden de cuentas (migración 035)', format($q$
  update public.user_config set accounts_first = 'credit' where user_id = %L
$q$, current_setting('prueba.uid')));
select pg_temp.probar('historial del score', format($q$
  insert into public.score_history (user_id, day, score, utilization, liquidity, savings_rate, budget_adherence)
  values (%L, current_date, 3.5, 0.4, 0.1, 0.2, 0.5)
  on conflict (user_id, day) do update set score = excluded.score
$q$, current_setting('prueba.uid')));

reset role;
