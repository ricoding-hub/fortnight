# Migraciones

Se corren en el SQL Editor de Supabase, **una por una y de menor a mayor**, y
sólo las que todavía no se han corrido.

**Nunca en orden inverso.** Muchas redefinen funciones y reglas que una migración
posterior cambió. Corridas de la más nueva a la más vieja, gana la versión vieja:
- pagar una tarjeta falla (la 031 o la 006 quitan `transfer` de los tipos);
- editar un movimiento no ajusta el saldo (vuelve el trigger de la 002);
- crear un grupo falla (vuelven la política y las funciones de la 022).

Si eso ya pasó, corre `040_reparar_orden.sql`. Reinstala la última versión de
todo y se puede correr las veces que sea. En la app, Perfil → Acerca de →
«Estado de la base» dice qué falta y copia el SQL de cada archivo.

Antes de agregar una migración nueva, corre `npm run test:migraciones` (necesita
PostgreSQL 16 local). Hace tres cosas:
- reproduce la base en orden y en orden inverso;
- prueba las escrituras reales de la app;
- comprueba que la 040 deja todo igual a una base correcta.

Si la migración nueva redefine algo que ya existe, agrégalo también a la 040.
