# Changelog

All notable changes to Fortnight are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **`0.x.x`** — active development phase; features and data model may change between minor versions.
> **`1.0.0`** — will be tagged when all V1 acceptance criteria are met (PWA installable, full offline read, Lighthouse ≥ 90).

---

## [Unreleased]

### Planned
- Dark mode
- Multi-currency support

---

## [1.23.0] — 2026-12-16

Servidor MCP: escritura. Claude (o cualquier cliente conectado con «Leer y
registrar») ya registra movimientos y saldos, y la app los marca.

### Added
- Herramientas MCP `registrar_movimiento` (gasto o ingreso, con categoría por
  nombre), `actualizar_saldo` (saldo real → ajuste, como en la app) y
  `listar_categorias`. Escriben en `transactions` y el trigger mueve el saldo.
- Migración 045: `mcp_puede_escribir()` y tres políticas restrictivas por tabla
  con RLS. Una conexión de «Sólo lectura» no escribe nada, ni saltándose el
  servidor; bajar el permiso o revocar corta la escritura al instante.
- `transactions.source = 'mcp'`: un trigger lo pone en todo lo que registra una
  IA y la app no puede ponerlo ni quitarlo. Movimientos muestra la marca «IA» y
  el detalle dice «Registrado por un asistente de IA».

### Fixed
- `/api/mcp` terminaba cada minuto con `Task timed out after 60 seconds`: Claude
  abría un `subscriptions/listen` que un servidor sin estado nunca cerraba.
  Ahora se rechaza en el acto (`maxSubscriptions: 0`).

---

## [1.22.0] — 2026-12-15

Servidor MCP, fase 0: OAuth, consentimiento y la primera herramienta.

### Added
- `api/mcp.ts`: servidor MCP (Streamable HTTP sin estado, mcp-handler 2.5) en
  `https://fortnight-ricoding.vercel.app/api/mcp`, con la herramienta
  `listar_cuentas` (sólo lectura).
- Metadata RFC 9728 en `/.well-known/oauth-protected-resource` y
  `/.well-known/oauth-protected-resource/api/mcp`, servida por la misma función.
- Validación de tokens OAuth 2.1 de Supabase por JWKS: emisor, vencimiento,
  `client_id` obligatorio (los tokens de la PWA se rechazan), recurso
  (`aud` o `fortnight_recurso`) y conexión activa.
- Pantalla `/oauth/consent` en la PWA: cliente, dominio de regreso y permiso
  («Sólo lectura» o «Leer y registrar»). Sin sesión guarda la solicitud
  15 minutos y regresa después de iniciar sesión.
- Migración `044_mcp.sql`: `mcp_conexiones`, `mcp_ajustes`,
  `fortnight_access_token_hook`, `mcp_conexion_actual()` y políticas
  restrictivas que dejan fuera a los clientes OAuth de `syncfy_credentials`,
  `push_subscriptions`, `push_llaves` y de escribir en `profiles`.
- `src/dominio/`: lógica pura compartida entre la PWA y `api/`
  (`fechas`, `cicloTarjeta`).
- `docs/mcp.md`: arquitectura, decisiones y pasos en los paneles.

### Security
- El camino del MCP nunca usa la service role: cada petición usa el token del
  usuario y RLS. Una prueba lo verifica.

---

> Las versiones 0.2.0 a 1.21.0 están en la app (Perfil → Acerca de → Historial de versiones).

---

## [0.1.0] — 2026-05-23

### Added
- Initial working release of the Fortnight PWA
- Auth via Supabase magic link (email, no password)
- **Resumen** view: net balance hero, stats grid, credit utilization, payment alerts
- **Cuentas** view: debit and credit account cards, quick balance edit, credit cycle info (cut date, due date)
- **Movimientos** view: transaction log with category and account filters, add transaction modal
- **Plan** view with three sub-sections:
  - Presupuesto: budget tracking against income
  - Proyección: catorcena-aware debt payoff chart
  - Objetivos: savings goals with progress tracking
- **Préstamos** view: loans-to-friends tracker
- **Perfil** view: pay frequency and amount config, upcoming paydays, notification toggles, Richeto pet toggle, connected banks, data export (JSON)
- Financial score (1–10) based on credit utilization and liquidity ratios
- Hybrid balance model: quick balance snapshot + categorized transaction log
- DB triggers: balance auto-updates on transaction insert/update/delete
- Row-Level Security on all Supabase tables
- Catorcena (biweekly) pay cycle support with auto-detected upcoming paydays
- Richeto: floating companion pet with XP/level system
- Misiones diarias: streak-based daily finance habits
- Podium and ranking (gamification scaffold)
- PWA manifest and Workbox offline cache for read access
- Syncfy integration scaffold for connected bank accounts
- Vercel deployment with instant HTTPS
