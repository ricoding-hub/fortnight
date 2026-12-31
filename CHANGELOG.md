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

## [1.27.0] — 2026-12-31

Saber en qué se va el dinero, fase 3: el reporte.

### Added
- **Gastos**, la primera pestaña de Plan: barras por mes apiladas por categoría, el
  total contra tu promedio, y listas por categoría, comercio y movimiento. Todo se
  toca y filtra lo demás; los filtros viven en la dirección.
- «Me toca» (descuenta lo que otros te deben) o «Pagué».
- Filtros por cuenta, categoría, persona y texto. Preferencias que se recuerdan:
  mes o periodo de pago, 3, 6 o 12 meses, compras a meses por mensualidad o
  completas, y juntar cada categoría con la que la contiene.
- **Dinero sin detalle**: qué cuentas cambiaron sólo con ajustes. Aparte del total.
- Resumen del mes en Inicio.
- MCP: `resumen_de_gastos`, con las mismas cuentas que la app
  (`src/dominio/reporteGastos.ts`).
- Migración 050: `installments.category_id`, para las compras a meses sin cargo.
  Diagnóstico v50.

### Changed
- Los colores de categoría son otros: los anteriores no se distinguían con
  daltonismo. Una categoría que ya tiene color lo conserva.
- `clasificar_movimientos` crea las categorías sugeridas con su color, su ícono y de
  cuál son parte.
- Plan abre en Gastos.

---

## [1.26.0] — 2026-12-30

Saber en qué se va el dinero, fase 2: dividir y prestar desde el movimiento.

### Added
- **Dividir o prestar** un cargo que ya existe, desde su detalle o desde «Por
  identificar»: persona o grupo y «Mitad», «Todo» u «Otro monto». No crea otro
  movimiento ni cambia saldos, y se puede deshacer.
- **¿Los pagaste por varios?** en «Por identificar»: restaurantes, viajes y Uber
  desde un monto que se elige ($250 por omisión), y los comercios que ya se
  dividieron. «Sólo mío» deja de preguntar.
- Si el gasto ya estaba en Préstamos, la bandeja lo señala primero y ofrece ligarlo
  en vez de repetirlo.
- **Alguien me pagó** y **Le pagué**: un depósito o una transferencia abona la
  deuda entre personas y deja de contar como ingreso o gasto.
- El detalle de un movimiento dice cuál es tu parte, y el de un gasto dividido
  lleva al cargo con el que se pagó.
- Migración 049: `movimiento_enlaces`, privada por usuario. Diagnóstico v49.

### Changed
- Lo que fue todo de otra persona ya no pide categoría, tampoco en el MCP.
- El movimiento que crea un gasto compartido lleva su categoría y queda ligado a él.

### Fixed
- Al elegir a una persona, el lector de pantalla leía la inicial de su avatar.

---

## [1.25.0] — 2026-12-24

Saber en qué se va el dinero, fase 1: identificar.

### Added
- **Por identificar** (`/cuentas/identificar`): los movimientos sin categoría
  agrupados por comercio. Aceptar la sugerencia la aplica a todos sus cargos y la
  recuerda para los que lleguen. Todo se puede deshacer.
- **Entre tus cuentas**: el pago que salió de débito y entró a la tarjeta se une y
  deja de contar como gasto. Los saldos no cambian.
- **Categorías propias**: crear, renombrar, color, ícono y de cuál es parte.
  Sugeridas: Restaurantes, Viajes, Compras, Intereses y comisiones.
- Movimientos: búsqueda por comercio, monto o cuenta, y filtro «Sin categoría».
- MCP: `listar_por_identificar` y `clasificar_movimientos`. Importar movimientos
  sueltos con `parcial: true`, sin inventar un estado de cuenta.
- Migración 048: `categories.padre_id`, `comercio_reglas`, `unir_transferencia` y
  `separar_transferencia`, diagnóstico v48.

### Changed
- Al importar, la categoría que el usuario ya eligió para un comercio gana sobre
  la que supone la IA.
- El presupuesto suma una categoría a la de la que es parte, si no tiene su propia
  partida.
- Una transferencia que no es el pago de una tarjeta dice «Entre tus cuentas».

### Fixed
- Un pago de tarjeta importado desde el estado de débito contaba como gasto si no
  se indicaba la tarjeta. Con dos tarjetas pagadas sólo se podía indicar una.

---

## [1.24.2] — 2026-12-23

### Fixed
- Publicar una versión rompía las conversaciones abiertas con Claude. El cliente
  guarda la definición de cada herramienta al conectarse: rechazaba las respuestas
  con un campo nuevo, aunque la acción sí se hubiera hecho, y mandaba las opciones
  nuevas como texto. Ahora las salidas se publican sin prohibir campos de más y las
  opciones sí/no entienden `"true"` y `"false"`.

---

## [1.24.1] — 2026-12-22

Correcciones después de importar los primeros estados reales.

### Added
- `confirmar_propuesta`: opción `corregir_msi`, que pone a un plan ya registrado
  el total, los meses y la fecha del banco y conserva el nombre del usuario.
- `listar_propuestas`: las importaciones recientes con su id, para deshacer una
  desde otra conversación.
- La propuesta dice cómo se llama cada MSI en Fortnight y en el banco, y cuánto
  falta según el banco.
- Migración 047: `aplicar_propuesta` acepta `msi_corregir`, `deshacer_propuesta`
  restaura el plan idéntico, diagnóstico v47.

### Fixed
- Un MSI capturado a mano con otro nombre quedaba repetido si su fecha difería
  más de 10 días o si el banco ya había restado una bonificación al plan. Ahora
  se acepta el mismo total a ≤45 días y se compara también contra el renglón de
  la compra. El emparejamiento es global: gana la pareja más cercana.
- Un plan con bonificación al capital decía que faltaba más de lo que dice el
  banco.
- Un plan ligado que no tenía cargo recibe la compra de la lista como su cargo.
- Dos compras a meses idénticas del mismo día compartían llave y la segunda no se
  creaba.
- El aviso de pago (cron y modo ligero) ignoraba la cifra y la fecha límite del
  estado importado: avisaba aunque el banco pidiera $0.
- La compensación que conserva el saldo de hoy, si salía negativa, se contaba como
  un pago a la tarjeta.

### Changed
- Las importaciones de una cuenta se deshacen en orden, de la más reciente a la
  más vieja.

---

## [1.24.0] — 2026-12-19

Estados de cuenta por MCP: Claude importa movimientos, MSI y las cifras del corte
sin duplicar nada, con propuesta → confirmación → deshacer.

### Added
- Herramientas MCP `importar_estado_de_cuenta` (concilia y guarda una propuesta;
  no escribe movimientos), `confirmar_propuesta`, `descartar_propuesta`,
  `deshacer_importacion`, `ver_propuesta`, `buscar_movimientos` y `listar_msi`.
  Prompt `importar-estado-de-cuenta`.
- Migración 046:
  - `card_statements` guarda el estado completo del banco (fecha límite real,
    periodo, saldo deudor total, MSI por facturar, límite, `origen`);
  - `installments.clave` (llave natural de un MSI importado);
  - `mcp_propuestas`;
  - RPCs atómicas `aplicar_propuesta` y `deshacer_propuesta`;
  - diagnóstico v46.
- `src/dominio/conciliacion.ts`: llave estable por renglón (con repetición para
  renglones idénticos reales) y conciliación en tres pasadas contra lo que ya
  había.
- `src/dominio/msiImport.ts`: el MSI de cada banco normalizado a «mensualidad de
  este corte» y «saldo tras el corte»; cargo único del plan; desfase calculado;
  ciclo sugerido (día de pago o días de gracia).
- `src/dominio/estadoBanco.ts`; `msi.ts` y el tipo `Installment` pasan a `src/dominio`.
- Skill `skills/fortnight-estados-de-cuenta` (SKILL.md + reglas por banco:
  Santander, BBVA, Plata y débito).
- `registrar_movimiento`: `llave_idempotencia` (no duplica al repetir),
  detección de posible duplicado (±2 días, `forzar`) y tipo `reembolso`.

### Fixed
- El ajuste para cuadrar un estado iba con fecha de hoy y la app lo leía como un
  pago. Ahora va con fecha del corte y conserva el saldo que fijaste después.
- Las cifras del banco se ignoraban si el banco movió la fecha de corte (la app y
  el cron buscaban la fecha exacta). Ahora valen a ±3 días, y la fecha límite
  impresa gana sobre la calculada.
- Corregir o quitar una corrección del estado ya no crea una segunda fila junto a
  la del banco.
- Syncfy: la fecha de cada movimiento iba en UTC (lo de la noche caía al día
  siguiente) y se importaban cargos pendientes que luego llegaban duplicados.
- «Estado de la base» no conocía las migraciones 044–046.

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
