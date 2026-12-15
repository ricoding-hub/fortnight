#!/usr/bin/env bash
# Aplica las migraciones que le faltan a una base, en orden y una sola vez.
#
#   DATABASE_URL=postgres://… scripts/aplicar-migraciones.sh
#
# Lleva el historial en supabase_migrations.schema_migrations (el mismo formato
# de la CLI de Supabase). Cada archivo que falta se corre en SU PROPIA
# transacción junto con su fila del historial: si falla, no queda nada a medias
# y se detiene ahí. Nunca se corren en orden inverso ni dos veces.
#
# Seguro: si la base ya tiene esquema pero no historial (todo se corrió a mano),
# se niega a correr. Hay que registrar primero la línea base:
#   LINEA_BASE=039 DATABASE_URL=… scripts/aplicar-migraciones.sh
# marca como aplicadas las migraciones hasta la 039 sin correrlas, y luego
# aplica las siguientes.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
MIG="${MIG_DIR:-$RAIZ/supabase/migrations}"
: "${DATABASE_URL:?Falta DATABASE_URL (cadena del Session pooler de Supabase)}"
PSQL=(psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -At)

"${PSQL[@]}" -c "
  create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.schema_migrations (
    version text primary key, statements text[], name text
  );" >/dev/null

version() { basename "$1" | sed -E 's/^([0-9]+)_.*/\1/'; }
nombre() { basename "$1" .sql | sed -E 's/^[0-9]+_//'; }
archivos() { ls "$MIG" | grep -E '^[0-9]+_.*\.sql$' | sort | sed "s|^|$MIG/|"; }
literal() { printf "%s" "$1" | sed "s/'/''/g"; }

# Dos archivos con el mismo número harían que uno nunca se aplique.
repetidas=$(archivos | xargs -n1 basename | sed -E 's/^([0-9]+)_.*/\1/' | sort | uniq -d | tr '\n' ' ')
if [ -n "$repetidas" ]; then
  echo "✗ Hay migraciones con el mismo número: $repetidas. Renombra una antes de seguir."
  exit 1
fi

registradas=$("${PSQL[@]}" -c "select count(*) from supabase_migrations.schema_migrations")

if [ -n "${LINEA_BASE:-}" ]; then
  echo "Línea base: se marcan como aplicadas (sin correrlas) las migraciones hasta la $LINEA_BASE."
  for f in $(archivos); do
    v=$(version "$f")
    [ "$v" \> "$LINEA_BASE" ] && break
    "${PSQL[@]}" -c "insert into supabase_migrations.schema_migrations (version, name)
                     values ('$(literal "$v")', '$(literal "$(nombre "$f")")') on conflict (version) do nothing" >/dev/null
  done
elif [ "$registradas" = 0 ]; then
  tiene_esquema=$("${PSQL[@]}" -c "select to_regclass('public.accounts') is not null")
  if [ "$tiene_esquema" = t ]; then
    echo "✗ La base ya tiene tablas pero no historial de migraciones."
    echo "  No se corre nada: volver a correr las viejas es justo lo que la desordenó."
    echo "  Registra primero la línea base con LINEA_BASE=<última migración que ya tiene>."
    exit 1
  fi
fi

aplicadas=0
for f in $(archivos); do
  v=$(version "$f")
  ya=$("${PSQL[@]}" -c "select 1 from supabase_migrations.schema_migrations where version = '$(literal "$v")'")
  [ "$ya" = 1 ] && continue
  echo "→ $(basename "$f")"
  if ! "${PSQL[@]}" -1 -f "$f" \
       -c "insert into supabase_migrations.schema_migrations (version, name) values ('$(literal "$v")', '$(literal "$(nombre "$f")")')" >/dev/null; then
    echo "✗ $(basename "$f") falló: no se aplicó nada de ese archivo y no se siguió con los demás."
    exit 1
  fi
  aplicadas=$((aplicadas + 1))
done

if [ "$aplicadas" = 0 ]; then echo "✓ La base ya estaba al día."; else echo "✓ $aplicadas migración(es) aplicada(s)."; fi
