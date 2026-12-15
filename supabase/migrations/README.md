# Migraciones

**Nunca se corren a mano.** Se aplican solas al publicar en `main`, con el
workflow `.github/workflows/migraciones.yml`:

1. **`probar`:** levanta un Postgres local y reproduce la base:
   - en orden;
   - en orden inverso, que es como se desordenó en diciembre de 2026;
   - con la reparación 040 y con el aplicador.

   Además corre las escrituras reales de la app (`supabase/pruebas/escrituras.sql`).
2. **`aplicar`:** si todo pasó, corre `scripts/aplicar-migraciones.sh` contra
   Supabase. Aplica sólo las que faltan, de menor a mayor y una sola vez. Cada una
   va en su propia transacción, junto con su fila en
   `supabase_migrations.schema_migrations`. Si una falla, no queda nada a medias y
   no sigue.

## Agregar una migración

- Nómbrala con el número siguiente: `042_lo_que_hace.sql`, `043_…`. El aplicador
  las ordena por ese número y se niega si dos comparten número.
- Escríbela para que se pueda repetir: `if not exists`, `drop … if exists`,
  `create or replace`.
- Si redefine algo que ya existe (una función, una regla, una política),
  agrégalo también a la reparación (`040_reparar_orden.sql`) o a una nueva.
- Antes de publicar, corre `npm run test:migraciones` (necesita PostgreSQL 16
  local). En CI corre de todos modos.

## Configuración (una sola vez)

- **El secreto `SUPABASE_DB_URL`:**
  - Se agrega en GitHub → Settings → Secrets and variables → Actions.
  - Es la cadena del **Session pooler**: Supabase → Connect → Session pooler,
    puerto 5432, con la contraseña de la base.
  - No sirve la conexión directa: los runners de GitHub no tienen IPv6.
- **Historial de una base que se armó a mano:** el aplicador se niega a correr
  hasta registrar una línea base. Se hace desde Actions → Migraciones → Run
  workflow, con `linea_base` = la última que la base ya tiene, o en local:

  ```
  LINEA_BASE=039 DATABASE_URL='…' scripts/aplicar-migraciones.sh
  ```

  Eso marca como aplicadas las que van hasta esa sin correrlas, y aplica las
  siguientes.
- **Qué pasa si una de esas nunca se corrió de verdad:** el paso «Verificar» lo
  detecta.
  - Así pasó en producción con la 019, que salió en ✗.
  - No se cambia el historial: se agrega una migración nueva que asegure lo que
    falta, sólo con `if not exists`. Así se hizo con la `041_asegurar_columnas.sql`.

## Si la base ya quedó en desorden

`040_reparar_orden.sql` reinstala la última versión de todo lo que se definió más
de una vez. En la app, Perfil → Acerca de → «Estado de la base» dice si falta
algo.
