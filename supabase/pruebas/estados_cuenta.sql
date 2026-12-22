-- Importar estados de cuenta (migración 046): propuesta → aplicar → reimportar → deshacer.
-- Datos sintéticos. Un «cliente de IA» es un token con client_id (ver mcp.sql).
\set QUIET on
select gen_random_uuid() as a, gen_random_uuid() as b \gset
insert into auth.users (id, email) values (:'a', 'edc-a-' || left(:'a', 8) || '@fortnight.test'), (:'b', 'edc-b-' || left(:'b', 8) || '@fortnight.test');
insert into public.accounts (user_id, name, type, balance, cut_day, payment_due_day, track_statement)
  values (:'a', 'Tarjeta', 'credit', 20000, 7, 26, false) returning id as tarjeta \gset
insert into public.accounts (user_id, name, type, balance) values (:'a', 'Débito', 'debit', 30000) returning id as debito \gset
insert into public.accounts (user_id, name, type, balance) values (:'a', 'Tarjeta 2', 'credit', 1000) returning id as tarjeta2 \gset
insert into public.accounts (user_id, name, type, balance) values (:'b', 'De B', 'credit', 500) returning id as cuenta_b \gset
-- Lo que A ya tenía: un gasto capturado a mano (sin llave) y su saldo fijado a mano después del corte.
insert into public.transactions (user_id, account_id, amount, description, date, type)
  values (:'a', :'tarjeta', 165, 'Cafe', '2026-11-07', 'transaction') returning id as legado \gset
insert into public.transactions (user_id, account_id, amount, date, type) values (:'a', :'tarjeta', 25, '2026-12-10', 'adjustment');
-- Una corrección a mano guardada con el corte que calculó la app (día 7; el banco cortó el 6).
insert into public.card_statements (user_id, account_id, cut_date, no_interest_amount) values (:'a', :'tarjeta', '2026-12-07', 100);
insert into public.mcp_conexiones (user_id, client_id, client_nombre, permiso) values (:'a', 'cw', 'Claude', 'escritura'), (:'a', 'cr', 'Lector', 'lectura');
select set_config('prueba.a', :'a', false), set_config('prueba.b', :'b', false);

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

-- Las operaciones que armaría el servidor MCP para este estado.
select format($j${
  "msi_crear": [{"clave": "msi:%1$s:2026-06-05:1200000:12", "nombre": "Tienda", "total": 12000, "mensual": 1000, "meses": 12,
                 "inicio": "2026-06-05", "cero": true, "billing_offset": 0}],
  "insertar": [
    {"cuenta": "%1$s", "monto": 186.40, "fecha": "2026-11-09", "descripcion": "RESTAURANTE", "tipo": "transaction", "clave": "edc:k1"},
    {"cuenta": "%1$s", "monto": -15000, "fecha": "2026-11-14", "descripcion": "PAGO POR TRANSFERENCIA", "tipo": "transfer", "clave": "edc:k2", "transfer": "t1"},
    {"cuenta": "%2$s", "monto": -15000, "fecha": "2026-11-14", "descripcion": "Pago a Tarjeta", "tipo": "transfer", "clave": "edc:k2:par", "transfer": "t1"},
    {"cuenta": "%1$s", "monto": 6000, "fecha": "2026-06-05", "descripcion": "Tienda (MSI)", "tipo": "installment", "clave": "edc:k3",
     "msi": "msi:%1$s:2026-06-05:1200000:12"}
  ],
  "ligar": [{"id": "%3$s", "clave": "edc:k0"}],
  "estado": {"cut_date": "2026-12-06", "due_date": "2026-12-26", "period_start": "2026-11-07", "no_interest_amount": 0,
             "min_amount": 0, "statement_balance": 5000, "previous_balance": 3100, "msi_pending": 5000, "credit_limit": 30000},
  "cuenta": {"track_statement": true, "cut_day": 6, "payment_due_day": 26, "payment_grace_days": null},
  "ajuste": {"corte": "2026-12-06", "objetivo": 5000, "mantener_saldo_actual": true}
}$j$, :'tarjeta', :'debito', :'legado') as ops \gset

-- 1. Proponer: sólo con permiso de escritura.
select pg_temp.como(current_setting('prueba.a'), 'cr');
select pg_temp.probar('sólo lectura no puede proponer', format($q$
  insert into public.mcp_propuestas (tipo, account_id, entrada, plan) values ('estado_cuenta', %L, '{}', '{}')$q$, :'tarjeta'), true);
select pg_temp.como(current_setting('prueba.a'), 'cw');
insert into public.mcp_propuestas (tipo, account_id, entrada, plan, client_id) values ('estado_cuenta', :'tarjeta', '{}', '{}', 'cw') returning id as prop \gset
select pg_temp.igual('la propuesta nace pendiente', format('select estado from public.mcp_propuestas where id = %L', :'prop'), 'pendiente');

-- 2. Nadie más la ve ni la aplica.
select pg_temp.como(current_setting('prueba.b'), null);
select pg_temp.igual('otro usuario no ve la propuesta', format('select count(*)::text from public.mcp_propuestas where id = %L', :'prop'), '0');
select pg_temp.probar('otro usuario no la aplica', format('select public.aplicar_propuesta(%L, %L)', :'prop', :'ops'), true);
select pg_temp.como(current_setting('prueba.a'), 'cr');
select pg_temp.probar('una conexión de sólo lectura no la aplica', format('select public.aplicar_propuesta(%L, %L)', :'prop', :'ops'), true);

-- 3. Atómico: si una operación falla (cuenta ajena), no queda nada.
select pg_temp.como(current_setting('prueba.a'), 'cw');
select pg_temp.probar('una cuenta ajena hace fallar todo', format('select public.aplicar_propuesta(%L, %L)', :'prop',
  jsonb_set(:'ops'::jsonb, '{insertar,0,cuenta}', to_jsonb(:'cuenta_b'::text))), true);
select pg_temp.igual('…y no dejó nada escrito', format($q$
  select (select count(*) from public.transactions where account_id = %L)::text || '/' || (select estado from public.mcp_propuestas where id = %L)$q$,
  :'tarjeta', :'prop'), '2/pendiente');

-- 4. Aplicar.
select pg_temp.probar('aplicar la propuesta', format('select public.aplicar_propuesta(%L, %L)', :'prop', :'ops'));
select pg_temp.igual('tu saldo de hoy se conserva (lo fijaste después del corte)',
  format('select balance::text from public.accounts where id = %L', :'tarjeta'), '20190.00');
select pg_temp.igual('el saldo al corte es el del banco', format($q$
  select (a.balance - coalesce((select sum(amount) from public.transactions t where t.account_id = a.id and t.date > '2026-12-06'), 0))::text
    from public.accounts a where a.id = %L$q$, :'tarjeta'), '5000.00');
select pg_temp.igual('el ajuste va con fecha del corte', format($q$
  select string_agg(date::text || ' ' || amount::text, ', ' order by date) from public.transactions
   where account_id = %L and external_id like 'edc:%%'
     and (external_id like 'edc:ajuste:%%' or external_id like 'edc:compensa:%%')$q$, :'tarjeta'), '2026-12-06 -6351.40, 2026-12-10 15165.00');
select pg_temp.igual('el pago bajó la cuenta de origen', format('select balance::text from public.accounts where id = %L', :'debito'), '15000.00');
select pg_temp.igual('las dos mitades del pago comparten transferencia', $q$
  select count(distinct transfer_id)::text from public.transactions where external_id in ('edc:k2', 'edc:k2:par')$q$, '1');
select pg_temp.igual('lo importado queda marcado como de la IA; lo tuyo conserva su origen', $q$
  select string_agg(distinct source, ',') from public.transactions where external_id in ('edc:k1', 'edc:k2', 'edc:k2:par', 'edc:k3')$q$, 'mcp');
select pg_temp.igual('…y lo que ya tenías sigue siendo tuyo', format('select source from public.transactions where id = %L', :'legado'), 'manual');
select pg_temp.igual('el MSI se creó con su llave y su cargo', format($q$
  select count(*)::text from public.transactions t join public.installments i on i.id = t.installment_id
   where t.external_id = 'edc:k3' and t.type = 'installment' and i.clave = 'msi:%s:2026-06-05:1200000:12'$q$, :'tarjeta'), '1');
select pg_temp.igual('lo que ya tenías recibió la llave del renglón', format('select external_id from public.transactions where id = %L', :'legado'), 'edc:k0');
select pg_temp.igual('la corrección del corte 7 se movió al corte real del banco', format($q$
  select string_agg(cut_date::text || ' ' || origen || ' ' || due_date::text || ' ' || statement_balance::text || ' ' || no_interest_amount::text, '; ')
    from public.card_statements where account_id = %L$q$, :'tarjeta'), '2026-12-06 estado_cuenta 2026-12-26 5000.00 0.00');
select pg_temp.igual('la tarjeta quedó con el ciclo del banco y en modo estado de cuenta', format($q$
  select cut_day || '/' || payment_due_day || '/' || track_statement from public.accounts where id = %L$q$, :'tarjeta'), '6/26/true');
select pg_temp.probar('no se aplica dos veces', format('select public.aplicar_propuesta(%L, %L)', :'prop', :'ops'), true);

-- 5. Reimportar el mismo estado: nada nuevo.
insert into public.mcp_propuestas (tipo, account_id, entrada, plan, client_id) values ('estado_cuenta', :'tarjeta', '{}', '{}', 'cw') returning id as prop2 \gset
select count(*) as antes from public.transactions where user_id = current_setting('prueba.a')::uuid \gset
select pg_temp.probar('reimportar se aplica sin error', format('select public.aplicar_propuesta(%L, %L)', :'prop2', :'ops'));
select pg_temp.igual('reimportar no crea movimientos', format($q$
  select (count(*) - %s)::text from public.transactions where user_id = %L$q$, :'antes', current_setting('prueba.a')), '0');
select pg_temp.igual('reimportar no duplica el MSI', $q$select count(*)::text from public.installments where clave like 'msi:%'$q$, '1');
select pg_temp.igual('reimportar no mueve el saldo', format('select balance::text from public.accounts where id = %L', :'tarjeta'), '20190.00');
select pg_temp.probar('deshacer la reimportación', format('select public.deshacer_propuesta(%L)', :'prop2'));
select pg_temp.igual('…deja todo como la primera importación', format($q$
  select balance::text || ' ' || (select count(*) from public.card_statements where account_id = a.id)::text from public.accounts a where a.id = %L$q$,
  :'tarjeta'), '20190.00 1');

-- 6. Deshacer la primera: todo vuelve como estaba.
select pg_temp.probar('deshacer la importación', format('select public.deshacer_propuesta(%L)', :'prop'));
select pg_temp.igual('saldos como antes', format($q$
  select string_agg(balance::text, ' ' order by name) from public.accounts where id in (%L, %L)$q$, :'tarjeta', :'debito'), '30000.00 20190.00');
select pg_temp.igual('sin movimientos importados', $q$select count(*)::text from public.transactions where external_id like 'edc:%'$q$, '0');
select pg_temp.igual('sin el MSI importado', $q$select count(*)::text from public.installments where clave is not null$q$, '0');
select pg_temp.igual('lo que tenías perdió la llave', format('select coalesce(external_id, ''sin llave'') from public.transactions where id = %L', :'legado'), 'sin llave');
select pg_temp.igual('la corrección a mano volvió a su corte', format($q$
  select cut_date::text || ' ' || origen || ' ' || no_interest_amount::text from public.card_statements where account_id = %L$q$, :'tarjeta'), '2026-12-07 manual 100.00');
select pg_temp.igual('la tarjeta volvió a su configuración', format($q$
  select cut_day || '/' || payment_due_day || '/' || track_statement from public.accounts where id = %L$q$, :'tarjeta'), '7/26/false');
select pg_temp.probar('no se deshace dos veces', format('select public.deshacer_propuesta(%L)', :'prop'), true);

-- 7. Vencida o descartada: no se aplica.
insert into public.mcp_propuestas (tipo, account_id, entrada, plan, vence_en) values ('estado_cuenta', :'tarjeta', '{}', '{}', now() - interval '1 minute') returning id as vencida \gset
select pg_temp.probar('una propuesta vencida no se aplica', format('select public.aplicar_propuesta(%L, %L)', :'vencida', :'ops'), true);
insert into public.mcp_propuestas (tipo, account_id, entrada, plan, estado) values ('estado_cuenta', :'tarjeta', '{}', '{}', 'descartada') returning id as descartada \gset
select pg_temp.probar('una propuesta descartada no se aplica', format('select public.aplicar_propuesta(%L, %L)', :'descartada', :'ops'), true);

-- 8. Sin saldo fijado después del corte, el ajuste sí mueve el saldo de hoy.
insert into public.mcp_propuestas (tipo, account_id, entrada, plan) values ('estado_cuenta', :'tarjeta2', '{}', '{}') returning id as prop3 \gset
select pg_temp.probar('aplicar en una tarjeta sin ajustes posteriores', format('select public.aplicar_propuesta(%L, %L)', :'prop3', format($j${
  "insertar": [{"cuenta": "%1$s", "monto": 100, "fecha": "2026-11-20", "descripcion": "COMPRA", "tipo": "transaction", "clave": "edc:t2:1"}],
  "ajuste": {"corte": "2026-11-30", "objetivo": 1050, "mantener_saldo_actual": true}}$j$, :'tarjeta2')));
select pg_temp.igual('…queda en lo que dice el banco', format('select balance::text from public.accounts where id = %L', :'tarjeta2'), '1050.00');

-- 9. Un plan capturado a mano se liga y se corrige; deshacer lo deja idéntico.
select pg_temp.como(current_setting('prueba.a'), null);
insert into public.installments (user_id, account_id, name, total_amount, monthly_amount, months_total, months_paid, start_date, month_status)
  values (current_setting('prueba.a')::uuid, :'tarjeta', 'Regalo primo', 9000, 750, 12, 10, '2026-11-13', '{"_v": 2, "1": {"s": "paid", "at": "2026-12-01"}}')
  returning id as plan \gset
select pg_temp.como(current_setting('prueba.a'), 'cw');
select to_jsonb(i) - 'updated_at' as plan_antes from public.installments i where id = :'plan' \gset
insert into public.mcp_propuestas (tipo, account_id, entrada, plan) values ('estado_cuenta', :'tarjeta', '{}', '{}') returning id as prop4 \gset
select format($j${
  "msi_ligar": [{"id": "%2$s", "clave": "msi:manual"}],
  "msi_corregir": [{"id": "%2$s", "total": 4200, "mensual": 500, "meses": 9, "inicio": "2026-11-15", "billing_offset": 0}],
  "insertar": [{"cuenta": "%1$s", "monto": 9000, "fecha": "2026-11-15", "descripcion": "TIENDA A 12 MSI", "tipo": "installment", "clave": "edc:m1", "msi": "msi:manual"}],
  "ajuste": {"corte": "2026-12-06", "objetivo": 5000, "mantener_saldo_actual": true}}$j$, :'tarjeta', :'plan') as ops4 \gset
select pg_temp.probar('corregir un plan de otra tarjeta falla y no deja nada', format('select public.aplicar_propuesta(%L, %L)', :'prop4',
  jsonb_set(:'ops4'::jsonb, '{msi_corregir,0,id}', to_jsonb(gen_random_uuid()::text))), true);
select pg_temp.probar('ligar y corregir un plan capturado a mano', format('select public.aplicar_propuesta(%L, %L)', :'prop4', :'ops4'));
select pg_temp.igual('el plan dice lo del banco y conserva tu nombre', format($q$
  select concat_ws('/', name, total_amount, monthly_amount, months_total, months_paid, start_date, month_status::text, clave) from public.installments where id = %L$q$, :'plan'),
  'Regalo primo/4200/500/9/9/2026-11-15/{"_v": 2}/msi:manual');
select pg_temp.igual('la compra de la lista quedó como su cargo', format($q$select type from public.transactions where external_id = 'edc:m1' and installment_id = %L$q$, :'plan'), 'installment');
select pg_temp.igual('no se creó otro plan', format($q$select count(*)::text from public.installments where account_id = %L$q$, :'tarjeta'), '1');
insert into public.mcp_propuestas (tipo, account_id, entrada, plan) values ('estado_cuenta', :'tarjeta', '{}', '{}') returning id as prop5 \gset
select pg_temp.probar('importar encima el mes siguiente', format('select public.aplicar_propuesta(%L, %L)', :'prop5', '{}'));
select pg_temp.probar('no se deshace una importación con otra encima', format('select public.deshacer_propuesta(%L)', :'prop4'), true);
select pg_temp.probar('se deshace primero la más reciente', format('select public.deshacer_propuesta(%L)', :'prop5'));
select pg_temp.probar('…y luego la anterior', format('select public.deshacer_propuesta(%L)', :'prop4'));
select pg_temp.igual('tu plan quedó idéntico, con tus marcas', format($q$select (to_jsonb(i) - 'updated_at' = %L::jsonb)::text from public.installments i where id = %L$q$, :'plan_antes', :'plan'), 'true');
select pg_temp.igual('y tu saldo también', format('select balance::text from public.accounts where id = %L', :'tarjeta'), '20190.00');

reset role;
