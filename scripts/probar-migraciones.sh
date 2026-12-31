#!/usr/bin/env bash
# Reproduce la base en un Postgres local y prueba las migraciones.
#
#   A  = 001→039 en orden (la base correcta)
#   C  = 001→033 en orden, y luego 039→001 al revés, cada archivo en su propia
#        transacción (como el SQL Editor de Supabase). Es lo que hizo Richy.
#   C' = igual, pero un archivo que falla deja aplicado lo que corrió antes del error.
#
# A cada escenario se le corren las escrituras reales de la app
# (supabase/pruebas/escrituras.sql) y, si existe, la migración de reparación;
# al final las definiciones deben quedar iguales a las de A.
#
# Uso: scripts/probar-migraciones.sh            (necesita PostgreSQL 16 local)
set -uo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
MIG="$RAIZ/supabase/migrations"
PRU="$RAIZ/supabase/pruebas"
# El Postgres instalado más nuevo (16 aquí y en los runners de GitHub).
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
TMP="$(mktemp -d)"
DATOS="$TMP/datos"
PUERTO="${PUERTO:-55432}"
# Las reparaciones (040 en adelante): se aplican en orden sobre cualquier base.
REPARACIONES="$(ls "$MIG"/0[4-9][0-9]_*.sql 2>/dev/null | sort | tr '\n' ' ')"
FALLOS=0

como_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
chmod 777 "$TMP"
como_pg "'$PGBIN/initdb' -D '$DATOS' -U postgres -A trust >/dev/null"
como_pg "'$PGBIN/pg_ctl' -D '$DATOS' -o '-p $PUERTO -k $TMP -c listen_addresses=' -l '$TMP/pg.log' -w start >/dev/null"
trap 'como_pg "\"$PGBIN/pg_ctl\" -D \"$DATOS\" -m immediate stop >/dev/null 2>&1"; rm -rf "$TMP"' EXIT

PSQL=("$PGBIN/psql" -h "$TMP" -p "$PUERTO" -U postgres -X -q -v ON_ERROR_STOP=1)
nueva() { "${PSQL[@]}" -d postgres -c "create database $1" && "${PSQL[@]}" -d "$1" -f "$PRU/stubs.sql" >/dev/null 2>&1; }
correr() { # base archivo [atomico]
  local args=("${PSQL[@]}" -d "$1")
  [ "${3:-1}" = 1 ] && args+=(-1)
  "${args[@]}" -f "$2" >/dev/null 2>"$TMP/err" && echo ok || { echo "falla: $(grep -m1 ERROR "$TMP/err" | cut -c1-110)"; }
}
foto() { "${PSQL[@]}" -d "$1" -At -f "$PRU/foto.sql" > "$TMP/foto-$1.txt"; }

archivos() { ls "$MIG"/0[0-3][0-9]_*.sql | sort; }
reparar() { local r=ok x; for f in $REPARACIONES; do x=$(correr "$1" "$f"); [ "$x" = ok ] || r="$(basename "$f"): $x"; done; echo "$r"; }

echo "== A: 001→039 en orden"
nueva a
for f in $(archivos); do r=$(correr a "$f"); [ "$r" = ok ] || { echo "  $(basename "$f"): $r"; FALLOS=$((FALLOS+1)); }; done
"${PSQL[@]}" -d a -f "$PRU/datos.sql" >/dev/null
foto a

for esc in c cp; do
  atom=1; [ "$esc" = cp ] && atom=0
  echo; echo "== $( [ $esc = c ] && echo C || echo "C'" ): 001→033 en orden, luego 039→001 al revés $( [ $atom = 1 ] && echo '(cada archivo atómico)' || echo '(sin transacción)')"
  nueva $esc
  for f in $(archivos | awk -F/ '{print $NF}' | awk '$0 <= "033_~"'); do correr $esc "$MIG/$f" >/dev/null; done
  "${PSQL[@]}" -d $esc -f "$PRU/datos.sql" >/dev/null
  for f in $(archivos | sort -r); do echo "  $(basename "$f" .sql): $(correr $esc "$f" $atom)"; done | grep -v ': ok$' | sed 's/^/  falla al revés → /' | head -40
  foto $esc
  echo "  diferencias con A (lo que el orden inverso dejó distinto):"
  diff <(sort "$TMP/foto-a.txt") <(sort "$TMP/foto-$esc.txt") | grep '^[<>]' | cut -c1-160 | sed 's/^/    /' | head -60
done

echo; echo "== Repetir 019 y 030→039 (lo que la app puede copiar) sobre la base correcta no cambia nada"
"${PSQL[@]}" -d postgres -c "create database rep template a" >/dev/null 2>&1 || { nueva rep; for f in $(archivos); do correr rep "$f" >/dev/null; done; }
for f in $(archivos | awk -F/ '{print $NF}' | grep -E '^(019|03[0-9]|0[4-9][0-9])_'); do r=$(correr rep "$MIG/$f"); [ "$r" = ok ] || { echo "  $f: $r"; FALLOS=$((FALLOS+1)); }; done
foto rep
n=$(diff <(sort "$TMP/foto-a.txt") <(sort "$TMP/foto-rep.txt") | grep -c '^[<>]')
echo "  diferencias: $n"; diff <(sort "$TMP/foto-a.txt") <(sort "$TMP/foto-rep.txt") | grep '^[<>]' | cut -c1-160 | sed 's/^/    /' | head -10
[ "$n" = 0 ] || FALLOS=$((FALLOS+1))

echo; echo "== Escrituras de la app"
for b in a c cp; do
  echo "  [$b]"
  "${PSQL[@]}" -d "$b" -f "$PRU/escrituras.sql" 2>&1 | grep -E 'OK|FALLA' | sed 's/^.*NOTICE:  /    /'
done

if [ -n "$REPARACIONES" ]; then
  echo; echo "== Con las reparaciones: $(for f in $REPARACIONES; do basename "$f" .sql; done | tr '\n' ' ')"
  for b in a c cp; do
    r1=$(reparar $b); r2=$(reparar $b)
    foto $b
    d=$(diff <(sort "$TMP/foto-a.txt") <(sort "$TMP/foto-$b.txt") | grep -c '^[<>]')
    echo "  [$b] primera vez: $r1 · segunda vez: $r2 · diferencias con A+040: (se compara abajo)"
    cp "$TMP/foto-$b.txt" "$TMP/rep-$b.txt"
    [ "$r1" = ok ] && [ "$r2" = ok ] || FALLOS=$((FALLOS+1))
  done
  for b in c cp; do
    n=$(diff <(sort "$TMP/rep-a.txt") <(sort "$TMP/rep-$b.txt") | grep -c '^[<>]')
    echo "  [$b] tras reparar, diferencias con A reparada: $n"
    diff <(sort "$TMP/rep-a.txt") <(sort "$TMP/rep-$b.txt") | grep '^[<>]' | cut -c1-160 | sed 's/^/    /' | head -20
    [ "$n" = 0 ] || FALLOS=$((FALLOS+1))
  done
  for b in a c cp; do
    echo "  [$b] escrituras tras reparar:"
    salida=$( { "${PSQL[@]}" -d "$b" -f "$PRU/escrituras.sql"; [ -f "$PRU/push.sql" ] && "${PSQL[@]}" -d "$b" -f "$PRU/push.sql"; [ -f "$PRU/mcp.sql" ] && "${PSQL[@]}" -d "$b" -f "$PRU/mcp.sql"; [ -f "$PRU/estados_cuenta.sql" ] && "${PSQL[@]}" -d "$b" -f "$PRU/estados_cuenta.sql"; [ -f "$PRU/identificar.sql" ] && "${PSQL[@]}" -d "$b" -f "$PRU/identificar.sql"; [ -f "$PRU/enlaces.sql" ] && "${PSQL[@]}" -d "$b" -f "$PRU/enlaces.sql"; } 2>&1 | grep -E 'OK|FALLA' | sed 's/^.*NOTICE:  /    /')
    echo "$salida"
    echo "$salida" | grep -q FALLA && FALLOS=$((FALLOS+1))
  done

  echo; echo "== Diagnóstico de la app (fortnight_estado_esquema)"
  estado() { "${PSQL[@]}" -d c -At -c "set role authenticated; select public.fortnight_estado_esquema() - 'migraciones' - 'version' = '$1'::jsonb and not exists (select 1 from jsonb_each(public.fortnight_estado_esquema()->'migraciones') e(k, v) where v = 'false'), public.fortnight_estado_esquema() - 'migraciones';"; }
  bien='{"crear_grupos": true, "saldo_al_editar": true, "tipos_de_movimiento": true}'
  mal='{"crear_grupos": false, "saldo_al_editar": false, "tipos_de_movimiento": false}'
  r=$(estado "$bien"); echo "  reparada: ${r#*|}"; [ "${r%%|*}" = t ] || FALLOS=$((FALLOS+1))
  # Volver a dañarla: la 002 y la 022 otra vez, y sin regla de tipos (lo que deja la 006 a medias).
  # (La 022 ya no se puede volver a correr: su regla de tipos de aviso choca con
  #  los avisos de gastos fijos de la 042. Su daño se simula directo.)
  correr c "$(ls "$MIG"/002_*.sql)" >/dev/null
  "${PSQL[@]}" -d c -c "alter table public.transactions drop constraint transactions_type_check;
    drop policy \"member select groups\" on public.split_groups;
    create policy \"member select groups\" on public.split_groups for select using (public.is_group_member(id));" >/dev/null
  r=$(estado "$mal"); echo "  dañada otra vez (002, política de grupos vieja, sin regla de tipos): ${r#*|}"; [ "${r%%|*}" = t ] || FALLOS=$((FALLOS+1))
  reparar c >/dev/null
  r=$(estado "$bien"); echo "  y otra vez la 040: ${r#*|}"; [ "${r%%|*}" = t ] || FALLOS=$((FALLOS+1))
fi

echo; echo "== El aplicador (scripts/aplicar-migraciones.sh)"
APLICAR="$RAIZ/scripts/aplicar-migraciones.sh"
url() { echo "postgresql://postgres@/$1?host=$TMP&port=$PUERTO"; }
espera() { # descripción, condición
  if eval "$2"; then echo "  OK    $1"; else echo "  FALLA $1"; FALLOS=$((FALLOS+1)); fi
}
nueva ap1
salida=$(DATABASE_URL=$(url ap1) bash "$APLICAR" 2>&1); r=$?
n=$("${PSQL[@]}" -d ap1 -At -c "select count(*) from supabase_migrations.schema_migrations")
total=$(ls "$MIG" | grep -cE '^[0-9]+_.*\.sql$')
espera "base vacía: aplica todo ($n de $total) en orden" '[ $r = 0 ] && [ "$n" = "$total" ]'
if [ -n "$REPARACIONES" ] && [ -f "$TMP/rep-a.txt" ]; then
  foto ap1
  d=$(diff <(sort "$TMP/rep-a.txt") <(sort "$TMP/foto-ap1.txt") | grep -c '^[<>]')
  espera "y queda igual a la base correcta reparada (diferencias: $d)" '[ "$d" = 0 ]'
fi
# La misma consulta que el paso «Verificar» del workflow.
malos=$("${PSQL[@]}" -d ap1 -At -c "
  with e as (select public.fortnight_estado_esquema() as j)
  select string_agg(k, ', ') from (
    select key as k from e, jsonb_each(e.j) where value = 'false'
    union all
    select 'migración ' || key from e, jsonb_each(e.j->'migraciones') where value = 'false'
  ) x")
espera "la verificación del workflow no encuentra nada en ✗" '[ -z "$malos" ]'
"${PSQL[@]}" -d ap1 -c "alter table public.transactions drop constraint transactions_type_check" >/dev/null
malos=$("${PSQL[@]}" -d ap1 -At -c "with e as (select public.fortnight_estado_esquema() as j) select string_agg(key, ', ') from e, jsonb_each(e.j) where value = 'false'")
espera "y sí detecta una regla dañada ($malos)" '[ "$malos" = tipos_de_movimiento ]'
for f in $REPARACIONES; do "${PSQL[@]}" -d ap1 -f "$f" >/dev/null 2>&1; done
salida=$(DATABASE_URL=$(url ap1) bash "$APLICAR" 2>&1); r=$?
espera "una segunda corrida no aplica nada" '[ $r = 0 ] && echo "$salida" | grep -q "ya estaba al día"'

nueva ap2
for f in $(archivos | grep -v '/040_'); do correr ap2 "$f" >/dev/null; done
salida=$(DATABASE_URL=$(url ap2) bash "$APLICAR" 2>&1); r=$?
espera "con esquema y sin historial, se niega" '[ $r = 1 ] && echo "$salida" | grep -q "línea base"'
salida=$(LINEA_BASE=039 DATABASE_URL=$(url ap2) bash "$APLICAR" 2>&1); r=$?
nrep=$(echo $REPARACIONES | wc -w | tr -d ' ')
espera "con línea base 039, aplica sólo las reparaciones ($nrep)" '[ $r = 0 ] && ! echo "$salida" | grep -q "^→ 0[0-3]" && [ "$(echo "$salida" | grep -c "^→")" = "$nrep" ]'
r=$("${PSQL[@]}" -d ap2 -At -c "set role authenticated; select (public.fortnight_estado_esquema()->>'tipos_de_movimiento')::bool")
espera "y la base queda reparada" '[ "$r" = t ]'

MIGTMP="$TMP/mig-falla"; mkdir -p "$MIGTMP"; cp "$MIG"/*.sql "$MIGTMP"/
printf "create table public.prueba_099 (x int);\nselect 1/0;\n" > "$MIGTMP/099_falla.sql"
salida=$(MIG_DIR="$MIGTMP" DATABASE_URL=$(url ap2) bash "$APLICAR" 2>&1); r=$?
t=$("${PSQL[@]}" -d ap2 -At -c "select to_regclass('public.prueba_099') is null and not exists (select 1 from supabase_migrations.schema_migrations where version = '099')")
espera "una migración que falla no deja nada a medias ni fila en el historial" '[ $r = 1 ] && [ "$t" = t ] && echo "$salida" | grep -q "099_falla.sql falló"'
cp "$MIG/040_reparar_orden.sql" "$MIGTMP/040_otra.sql"
salida=$(MIG_DIR="$MIGTMP" DATABASE_URL=$(url ap2) bash "$APLICAR" 2>&1); r=$?
espera "dos archivos con el mismo número: se niega" '[ $r = 1 ] && echo "$salida" | grep -q "mismo número"'

echo; echo "== Tu caso: base armada a mano sin la 019, línea base 039 y el aplicador"
nueva d
for f in $(archivos | grep -v '/019_'); do correr d "$f" >/dev/null; done
"${PSQL[@]}" -d d -f "$PRU/datos.sql" >/dev/null 2>&1
espera "a la base le falta min_payment_pct (como en producción)" '[ "$("${PSQL[@]}" -d d -At -c "select count(*) from information_schema.columns where table_name = '"'"'accounts'"'"' and column_name = '"'"'min_payment_pct'"'"'")" = 0 ]'
# Richy había apagado «Pago próximo»: los interruptores nuevos deben heredarlo.
"${PSQL[@]}" -d d -c "update public.user_config set notif_due_card = false where user_id = '00000000-0000-0000-0000-0000000000aa'" >/dev/null
salida=$(LINEA_BASE=039 DATABASE_URL=$(url d) bash "$APLICAR" 2>&1); r=$?
heredo=$("${PSQL[@]}" -d d -At -c "select not notif_tarjeta_pago and not notif_gastos_fijos and not notif_suscripciones and not notif_tarjeta_corte from public.user_config where user_id = '00000000-0000-0000-0000-0000000000aa'")
espera "los avisos por tipo heredan «Pago próximo» apagado" '[ "$heredo" = t ]'
espera "el aplicador corre sólo las reparaciones" '[ $r = 0 ] && [ "$(echo "$salida" | grep -c "^→")" = "$nrep" ]'
malos=$("${PSQL[@]}" -d d -At -c "
  with e as (select public.fortnight_estado_esquema() as j)
  select string_agg(k, ', ') from (
    select key as k from e, jsonb_each(e.j) where value = 'false'
    union all
    select 'migración ' || key from e, jsonb_each(e.j->'migraciones') where value = 'false'
  ) x")
espera "y la verificación queda limpia${malos:+ (falla: $malos)}" '[ -z "$malos" ]'
salida=$( { "${PSQL[@]}" -d d -f "$PRU/escrituras.sql"; "${PSQL[@]}" -d d -f "$PRU/push.sql"; "${PSQL[@]}" -d d -f "$PRU/mcp.sql"; "${PSQL[@]}" -d d -f "$PRU/estados_cuenta.sql"; } 2>&1 | grep -E 'OK|FALLA' | sed 's/^.*NOTICE:  /    /')
echo "$salida" | grep FALLA
espera "todas las escrituras de la app pasan" '! echo "$salida" | grep -q FALLA'

echo
[ "$FALLOS" = 0 ] && echo "✓ migraciones: sin fallas" || echo "✗ migraciones: $FALLOS falla(s)"
exit $([ "$FALLOS" = 0 ] && echo 0 || echo 1)
