-- Push (migración 042): permisos y que un aviso se pueda insertar aunque no
-- haya pg_net. Como el usuario autenticado, con RLS.
\set QUIET on
select gen_random_uuid() as uid, gen_random_uuid() as otro \gset
insert into auth.users (id, email) values (:'uid', 'push-' || left(:'uid', 8) || '@fortnight.test'), (:'otro', 'otro-' || left(:'otro', 8) || '@fortnight.test');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (:'otro', 'https://push.example/' || :'otro', 'p', 'a');
select set_config('prueba.uid', :'uid', false), set_config('prueba.otro', :'otro', false),
       set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, false) \gset
set role authenticated;

create or replace function pg_temp.probar(nombre text, sentencia text, debe_fallar boolean default false) returns void language plpgsql as $$
begin
  execute sentencia;
  if debe_fallar then raise notice 'FALLA %: debía fallar y pasó', nombre; else raise notice 'OK    %', nombre; end if;
exception when others then
  if debe_fallar then raise notice 'OK    % (%)', nombre, sqlstate; else raise notice 'FALLA %: % %', nombre, sqlstate, left(sqlerrm, 140); end if;
end $$;

select pg_temp.probar('un aviso de gasto fijo se guarda (sin pg_net no truena)', format($q$
  insert into public.notifications (user_id, type, title, body, dedup_key, link) values (%L, 'bill_due', 'Mañana vence Renta', '$8,500', 'bill:prueba', '/cuentas/recurrentes')
$q$, current_setting('prueba.uid')));
select pg_temp.probar('las llaves VAPID no se pueden leer', 'select * from public.push_llaves', true);
select pg_temp.probar('un usuario no da de alta suscripciones directo', format($q$
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values (%L, 'https://push.example/x', 'p', 'a')
$q$, current_setting('prueba.uid')), true);
select pg_temp.probar('no ve las suscripciones de otro', $q$
  do $d$ begin if (select count(*) from public.push_subscriptions) <> 0 then raise exception 've %', (select count(*) from public.push_subscriptions); end if; end $d$
$q$);
select pg_temp.probar('el interruptor de préstamos existe y vale true', format($q$
  do $d$ begin if not (select notif_prestamos from public.user_config where user_id = %L) then raise exception 'apagado'; end if; end $d$
$q$, current_setting('prueba.uid')));
select pg_temp.probar('los avisos por tipo vienen con sus valores de entrada (corte apagado)', format($q$
  do $d$ begin
    if not exists (select 1 from public.user_config where user_id = %L
                     and notif_tarjeta_pago and not notif_tarjeta_corte and notif_gastos_fijos and notif_suscripciones)
    then raise exception 'valores de entrada'; end if;
  end $d$
$q$, current_setting('prueba.uid')));
select pg_temp.probar('un aviso de suscripción y uno de corte se guardan', format($q$
  insert into public.notifications (user_id, type, title, body, dedup_key) values
    (%L, 'subscription_due', 'Mañana vence Netflix', '$219', 'sub:prueba'),
    (%L, 'card_cut', 'Hoy corta Nu', 'x', 'corte:prueba')
$q$, current_setting('prueba.uid'), current_setting('prueba.uid')));
reset role;
