# Servidor MCP de Fortnight

Fortnight expone un servidor [MCP](https://modelcontextprotocol.io) para que un
cliente de IA (Claude, como conector personalizado) consulte y, si el usuario lo
permite, registre información en su cuenta.

- **URL canónica:** `https://fortnight-ricoding.vercel.app/api/mcp`
- **Transporte:** Streamable HTTP sin estado (mcp-handler 2.5). Sin SSE ni Redis;
  `subscriptions/listen` se rechaza en el acto (`maxSubscriptions: 0`).
- **Autorización:** OAuth 2.1 de Supabase Auth (registro dinámico de clientes,
  PKCE). Supabase es el servidor de autorización; `api/mcp.ts` es el recurso
  protegido.

## Fases

| Fase | Contenido | Versión |
|---|---|---|
| 0 | OAuth, consentimiento, `mcp_conexiones`, `listar_cuentas` | 1.22.0 |
| 0.5 | Escritura: `registrar_movimiento`, `actualizar_saldo`, `listar_categorias`; permiso en la base (045) | 1.23.0 |
| 1c | Reporte: `resumen_de_gastos`, categoría de las compras a meses (050) | 1.27.0 |
| 1b | Identificar gastos: `listar_por_identificar`, `clasificar_movimientos`, importar movimientos sueltos, unir entre cuentas (048) | 1.25.0 |
| 1a | Estados de cuenta: importar (propuesta → confirmación → deshacer), MSI desde el estado, `buscar_movimientos`, `listar_msi`, idempotencia en `registrar_movimiento` (046) | 1.24.0 |
| 1b | Resto de lectura y capturas de pantalla | — |
| 2 | Captura automática | — |
| 3 | MSI, préstamos y compartidos | — |
| 4 | Recordatorios | — |

## Cómo fluye una conexión

```
Claude ──(1) POST /api/mcp sin token──────────────▶ 401 + WWW-Authenticate
                                                     resource_metadata=…/.well-known/oauth-protected-resource/api/mcp
Claude ──(2) GET metadata (RFC 9728)──────────────▶ { resource, authorization_servers: [SUPABASE/auth/v1] }
Claude ──(3) registro dinámico + /authorize───────▶ Supabase Auth
Supabase ─(4) redirige a la PWA───────────────────▶ /oauth/consent?authorization_id=…
Usuario ──(5) elige permiso y «Permitir»──────────▶ upsert mcp_conexiones → approveAuthorization
Supabase ─(6) code → token (hook agrega aud/claim)─▶ Claude
Claude ──(7) POST /api/mcp con Bearer─────────────▶ verificarToken → herramienta con el token del usuario (RLS)
```

## Piezas

| Pieza | Archivo |
|---|---|
| Endpoint (`GET ?metadata=1`, `POST`, `DELETE`, `OPTIONS`) | `api/mcp.ts` → `api/_lib/mcp/endpoint.ts` |
| Validación del token | `api/_lib/mcp/token.ts` |
| Cliente Supabase por petición (llave pública + Bearer) | `api/_lib/mcp/supabaseUsuario.ts` |
| Servidor, instrucciones y registro de herramientas | `api/_lib/mcp/servidor.ts` |
| Herramientas | `api/_lib/mcp/herramientas/*.ts` (`cuentas.ts`, `escritura.ts`) |
| Constantes (URL, versión, metadata) | `api/_lib/mcp/config.ts` |
| Pantalla de consentimiento | `src/views/auth/ConsentimientoOAuth.tsx` |
| Base: conexiones, hook, políticas | `supabase/migrations/044_mcp.sql` |
| Base: permiso de escritura, origen `mcp` | `supabase/migrations/045_mcp_escritura.sql` |
| Pruebas | `api/_lib/mcp/mcp.test.ts`, `supabase/pruebas/mcp.sql`, `src/views/auth/ConsentimientoOAuth.test.tsx`, `src/components/TransactionRow.test.tsx`, `e2e/consentimiento.mjs` |

## Reglas de seguridad

1. **Nunca service role** en `api/mcp.ts` ni en `api/_lib/mcp/**`. Cada petición
   usa el token del usuario y RLS. `mcp.test.ts` falla si algún archivo la
   menciona.
2. **Nunca tokens de la PWA.** El token debe traer `client_id` (sólo lo tienen
   los emitidos por el servidor OAuth) y estar dirigido a este recurso.
3. **Ninguna herramienta recibe `user_id`.** El usuario sale del token.
4. **Lo que un cliente de IA no ve ni toca**, aunque sea del mismo usuario:
   `syncfy_credentials`, `push_subscriptions`, `push_llaves` (políticas
   restrictivas «sin clientes de ia») y la escritura de `profiles`.
5. **Un cliente no puede subirse de permiso.** `mcp_conexiones` sólo se escribe
   sin `client_id` en el token, es decir, desde la PWA.
6. **Las herramientas eligen columnas.** Nunca `select('*')`: nada de
   `external_id`, `syncfy_credential_id` ni `user_id` en las respuestas.
7. `maxToolInputElements = 2000` corta argumentos abusivos antes de validar.
8. **El permiso de escritura lo hace cumplir la base, no sólo el servidor.**
   Un token OAuth sirve también contra PostgREST, así que el servidor no es la
   única puerta. Desde la 045 toda tabla con RLS tiene tres políticas
   restrictivas (`mcp: alta/cambios/bajas con permiso`): sin `client_id` pasa;
   con `client_id`, sólo si `mcp_puede_escribir()` (conexión activa con
   `escritura`). Bajar el permiso a lectura o revocar corta la escritura en la
   siguiente sentencia. **Una tabla nueva con RLS necesita esas tres políticas**;
   `supabase/pruebas/mcp.sql` falla si falta alguna.
9. **Todo lo que escribe una IA queda marcado.** El trigger
   `trg_transactions_origen_mcp` pone `source = 'mcp'` en cada movimiento con
   `client_id`, y la PWA no puede ni ponerlo ni quitarlo. Movimientos muestra la
   marca «IA».

### Validación del token (`verificarToken`)

1. Firma contra el JWKS de Supabase (`/auth/v1/.well-known/jwks.json`), ES256 o
   RS256, con 30 s de tolerancia de reloj.
2. `iss` = `SUPABASE_URL/auth/v1`; `exp` vigente; `sub` presente.
3. `client_id` presente.
4. Recurso: `aud` incluye `URL_MCP` **o** `fortnight_recurso === URL_MCP`.
5. `mcp_conexion_actual()` con el mismo token: devuelve el permiso de la conexión
   activa de ese cliente; si no hay o está revocada, 401.

El resultado va en `AuthInfo`: `scopes: [permiso]` y `extra: { userId, permiso,
cliente }`. Las herramientas de escritura revisan `scopes.includes('escritura')`
y, si la base lo niega de todos modos (42501), responden lo mismo: «sólo
lectura, vuelve a conectar y elige Leer y registrar».

## Herramientas

| Herramienta | Qué hace | Permiso |
|---|---|---|
| `listar_cuentas` | Cuentas, saldos, deuda, próximos corte y fecha límite | lectura |
| `listar_categorias` | Categorías por tipo (fijo, variable, ingreso) | lectura |
| `registrar_movimiento` | Gasto o ingreso en una cuenta; el trigger mueve el saldo | escritura |
| `actualizar_saldo` | Saldo real de una cuenta; guarda la diferencia como `adjustment` | escritura |
| `importar_estado_de_cuenta` | Concilia un estado de cuenta y guarda una **propuesta** (no escribe movimientos) | escritura |
| `confirmar_propuesta` | Aplica la propuesta en una transacción (RPC `aplicar_propuesta`) | escritura |
| `descartar_propuesta` | Descarta una propuesta pendiente | escritura |
| `deshacer_importacion` | Revierte todo lo que aplicó una propuesta (RPC `deshacer_propuesta`) | escritura |
| `ver_propuesta` | Estado y resumen de una propuesta | lectura |
| `listar_propuestas` | Importaciones recientes con su id y estado | lectura |
| `resumen_de_gastos` | El reporte de «Gastos»: total, por categoría, por comercio y por mes | lectura |
| `listar_por_identificar` | Movimientos sin categoría por comercio, con sugerencia, y pares entre cuentas propias | lectura |
| `clasificar_movimientos` | Pone categoría, recuerda comercios y une pares. No cambia montos ni saldos | escritura |
| `buscar_movimientos` | Movimientos por cuenta, fechas o texto, paginados (≤ 200) | lectura |
| `listar_msi` | Compras a meses con su avance | lectura |

Prompt: `importar-estado-de-cuenta` (la guía para el modelo; la skill
`skills/fortnight-estados-de-cuenta` dice lo mismo con detalle por banco).

Reglas de las de escritura:

- Escriben como la PWA: una fila en `transactions` y nada más. Nunca
  `accounts.balance` directo.
- Signo semántico: `tipo` = `gasto` | `ingreso` | `reembolso` y `monto` positivo.
  En tarjeta, `gasto` es una compra (sube la deuda), `ingreso` un abono y
  `reembolso` la devolución de una compra (baja la deuda y lleva la categoría del
  gasto).
- `llave_idempotencia` → `external_id = 'mcp:<llave>'`: repetir la llamada
  devuelve el mismo movimiento (`ya_existia: true`). Sin `forzar`, un movimiento
  con el mismo monto en la misma cuenta a ±2 días responde «posible duplicado».
- La categoría se da por nombre (sin importar mayúsculas ni acentos) o id, y debe
  ser del tipo correcto; si no, la respuesta trae las opciones.
- Se niegan: cuentas sincronizadas con el banco, fechas futuras, montos ≤ 0 o con
  más de 2 decimales.
- Pagar una tarjeta desde otra cuenta (dos movimientos con `transfer_id`) todavía
  no está: se hace en la app.

### `mcp_conexion_actual()`

`security definer` porque el token MCP no puede escribir `mcp_conexiones` (regla
5) pero sí debe actualizar `ultimo_uso_en`. Usa sólo `auth.uid()` y
`auth.jwt()->>'client_id'`: no recibe parámetros, así que no puede consultar la
conexión de otro usuario ni de otro cliente. Actualiza `ultimo_uso_en` como
mucho una vez por minuto.

## Importar estados de cuenta (v1.24)

Propuesta → confirmación → (deshacer). Nada se escribe hasta que el usuario dice
que sí.

1. **El modelo extrae** el PDF o la captura: resumen, renglones (monto positivo +
   `naturaleza`) y la tabla de MSI normalizada (`mensualidad_actual`,
   `saldo_tras_corte`). Cómo leer cada banco: `skills/fortnight-estados-de-cuenta`.
2. **`importar_estado_de_cuenta`** concilia en TypeScript (`src/dominio/conciliacion.ts`,
   `msiImport.ts`) contra las filas de la cuenta (±5 días) y guarda la propuesta en
   `mcp_propuestas` (vence en 24 h). Devuelve índices de nuevos y coincidentes,
   posibles duplicados, lo que sólo está en Fortnight, los MSI, el ajuste del corte,
   el saldo de hoy después y el ciclo sugerido.
3. **`confirmar_propuesta`** convierte el plan y las opciones del usuario en
   operaciones (`armarOperaciones`) y llama a `aplicar_propuesta`: **una sola
   transacción**, `security invoker` (RLS y las políticas «mcp: … con permiso»).
4. **`deshacer_importacion`** revierte todo con `deshacer_propuesta`, de la
   importación más reciente de la cuenta a la más vieja. `listar_propuestas` da el id.

Cómo se evita duplicar:

- **Llave por renglón** en `external_id`:
  `edc:<cuenta>:<fecha>:<centavos con signo>:<hash de la descripción>:<repetición>`.
  La repetición distingue renglones idénticos reales (dos «Bonificación» de $400 el
  mismo día). Reimportar el mismo estado da 0 nuevos.
- **Conciliación con lo legacy**, uno a uno, en tres pasadas:
  1. mismo monto y fecha (operación o cargo);
  2. mismo monto a ≤5 días con descripción parecida (a ≤3 días basta si la captura
     no tiene descripción);
  3. ±$1 a ≤5 días → posible duplicado (no se une solo: `incluir_dudosos`).

  Lo que coincide y no tenía llave recibe la del renglón; los ajustes nunca cuentan
  como coincidencia.
- **MSI una sola vez**:
  - las mensualidades nunca se registran;
  - el plan se crea con `installments.clave` (`msi:<cuenta>:<compra>:<centavos>:<meses>`),
    y su cargo es la compra de la lista (adoptada si ya estaba capturada) o lo que
    el banco dice que se debe;
  - un plan que ya existe se liga por llave; si no, con los mismos meses, por el
    mismo total (±$1, ≤45 días), por el monto del renglón de la compra (≤10 días)
    o por mensualidad y nombre. Uno a uno, y gana la pareja más cercana. Quien
    captura a mano pone su nombre, redondea y a veces pone otra fecha;
  - si el plan ligado no dice lo mismo que el banco, la propuesta trae la
    `correccion` y `corregir_msi` la aplica sin cambiarle el nombre. Con una
    bonificación al capital, el total es lo cobrado más lo que falta;
  - el desfase sale del «n de M» del banco.
- **Saldo**: el ajuste se calcula **dentro de la RPC** después de insertar y va
  **con fecha del corte**, para que el saldo al corte sea el «saldo deudor total»
  del banco. Con fecha de hoy, la app lo leería como pago. Si el usuario fijó su
  saldo a mano después del corte, una compensación en esa fecha deja el saldo de
  hoy como estaba (lo importado habla del pasado).
- **Cifras del banco** en `card_statements`: fecha límite real, periodo, saldo
  deudor total, MSI por facturar y límite (`origen = 'estado_cuenta'`). La app y el
  cron las buscan por el corte más cercano (±3 días,
  `src/dominio/estadoBanco.ts`), porque el banco mueve el corte. La fecha límite
  del banco gana sobre la calculada.
- **Opcional al confirmar**:
  - `activar_estado_de_cuenta` (`track_statement`);
  - `corregir_ciclo` (día de corte y de pago, o días de gracia si la fecha límite
    cae más de un mes después);
  - `cuenta_pagos` y `cuenta_transferencias` crean la transferencia completa.
    Si la otra mitad ya estaba capturada, se convierte en vez de duplicarla.

Privacidad: las pruebas usan estados **sintéticos** con la forma de cada banco;
ningún estado real se guarda en el repo.

## Identificar gastos (v1.25)

La lógica vive en `src/dominio/comercios.ts` y la comparten la bandeja
«Por identificar» de la PWA y el servidor:

- `claveComercio` reconoce el comercio detrás de la descripción del banco (quita
  pasarelas y sucursales, y junta las formas de una misma marca).
- `sugerirCategoria` propone, en este orden: la regla del usuario
  (`comercio_reglas`), lo que más le ha puesto a ese comercio y un diccionario.
  Si no existe una categoría que le quede, dice cuál crear en vez de adivinar.
- `emparejarPropios` encuentra el mismo dinero visto desde dos cuentas. Lo dudoso
  se marca y nunca se une solo.

**Al importar** sólo se aplican solas las reglas del usuario; el diccionario se
queda como sugerencia. Un pago de tarjeta en un estado de débito se une con su
otra mitad si ya está en la tarjeta y, si no, entra como transferencia: antes
contaba como gasto.

**Lo que es de otros** (v1.26). `movimiento_enlaces` (049) liga un movimiento con
un gasto dividido, préstamo, abono o liquidación. `parteReal`
(`src/dominio/sugerencias.ts`) calcula cuánto es del usuario con los montos de
hoy. Lo cubierto por completo no sale en `listar_por_identificar`. La tabla es
privada: el resto del grupo ve el gasto, no con qué movimiento se pagó.

**`parcial: true`** importa movimientos sueltos sin crear un `card_statements`,
sin ciclo y sin MSI. Sin saldo del banco se conserva el de Fortnight.

## Reporte de gastos (v1.27)

`src/dominio/reporteGastos.ts` hace las cuentas de la pestaña «Gastos» y de
`resumen_de_gastos`, para que no puedan decir cifras distintas:

- Cuentan las compras y salidas; los reembolsos restan. No cuentan los pagos de
  tarjeta, el dinero entre cuentas propias ni los ajustes. Un pago desde débito que
  aún no se une con su tarjeta tampoco, si el par es seguro.
- Una compra a meses cuenta por su plan, por mensualidad (en el corte) o completa.
  Su cargo nunca se suma aparte.
- «Me toca» usa `parteReal`: descuenta lo que otros deben, también en cada
  mensualidad.
- `sin_detalle` va por cuenta y fuera del total. Un ajuste puede esconder un pago de
  tarjeta o un depósito: sumarlo daría una cifra falsa.

## Decisión: `aud` y el hook (diferencia con la spec)

La spec pide un `aud` que incluya la URL del MCP. El esquema de salida del
Custom Access Token Hook de Supabase declara `aud` como string, aunque la
referencia de claims dice `string | string[]` y PostgREST acepta arreglos. Para
no depender de eso, `fortnight_access_token_hook` agrega **las dos cosas** cuando
el token trae `client_id`:

- `aud = ["authenticated", URL_MCP]` (lo que pide la spec), si la bandera
  `mcp_ajustes.aud_arreglo` está encendida (por omisión, sí);
- `fortnight_recurso = URL_MCP` (plan B), siempre.

El servidor acepta cualquiera de las dos. Si Supabase rechaza emitir el token
con `aud` en arreglo, o PostgREST lo rechaza, se apaga la bandera con una
migración:

```sql
update public.mcp_ajustes set valor = 'false' where clave = 'aud_arreglo';
```

Sin `client_id` el hook devuelve el evento intacto: las sesiones de la PWA no
cambian.

**Spike (15 de diciembre de 2026, primera conexión real con Claude):** Supabase
emite el token con `aud` en arreglo y PostgREST lo acepta. La bandera queda
encendida.

## Decisión: sin `subscriptions/listen`

Con herramientas registradas, el servidor anuncia `tools.listChanged` y Claude
abre un `subscriptions/listen` que se queda esperando avisos. Sin estado no hay
quién los mande (el bus vive en memoria de una invocación), así que el stream
sólo esperaba hasta que Vercel lo cortaba: un `Task timed out after 60 seconds`
por minuto en los logs, y un minuto de función gastado cada vez. Con
`maxSubscriptions: 0` el SDK responde `Subscription limit reached` dentro de la
misma respuesta y cierra. Las herramientas no cambian entre despliegues de una
misma conexión, así que no se pierde nada.

## Decisión: definiciones que envejecen bien

El cliente guarda la definición de cada herramienta al conectarse y una
conversación abierta no la vuelve a pedir. Por eso (`api/_lib/mcp/esquemas.ts`):

- toda salida se registra con `salidaAbierta(...)`, que publica el esquema sin
  `additionalProperties: false`. Agregar un campo es compatible; quitar uno o
  cambiarle el tipo, no;
- toda opción sí/no de entrada usa `siNo`, porque una opción que el cliente no
  conoce llega como texto.

Una prueba revisa las dos cosas en `tools/list`.

## Decisión: metadata servida por la misma función

`vercel.json` reescribe `/.well-known/oauth-protected-resource` y
`/.well-known/oauth-protected-resource/:ruta*` a `/api/mcp?metadata=1`. Así no se
gasta otra función del plan Hobby (límite 12; con el MCP van 9).

## Decisión: dominio compartido en `src/dominio/`

La lógica pura que necesitan la PWA y el servidor vive en `src/dominio/` y se
importa desde ambos lados, en vez de copiarla con pruebas de paridad.

Reglas de la carpeta:

- sin alias `@/` (el `tsconfig` de `api/` no los conoce), ni siquiera en tipos;
- imports relativos con `.js` al final, como en `api/`;
- sin DOM ni React.

Fase 0 movió `fechas` (antes `src/lib/localDate`) y `cicloTarjeta` (antes
`src/lib/cardCycle`). Los archivos viejos quedan como reexportes. La Fase 1 mueve
`api/_lib/recordatorios` y `estadoTarjeta`.

## Revocar una conexión

Hoy: `update mcp_conexiones set revocada_en = now()` desde la PWA. El servidor
deja de aceptar los tokens de ese cliente en la siguiente petición.

Pendiente para la Fase 1 (sección en Perfil): además llamar a
`supabase.auth.oauth.revokeGrant`. Sin eso, Supabase considera que el cliente ya
tiene consentimiento y en la siguiente autorización redirige sin pasar por la
pantalla, aunque el servidor lo siga rechazando hasta que se reactive.

## Pasos en los paneles (una vez)

1. **Supabase → Project Settings → JWT Keys:** «Migrate JWT secret», crear una
   llave standby **ES256** y «Rotate keys». No revocar la anterior.
2. **Supabase → Authentication → URL Configuration:** Site URL
   `https://fortnight-ricoding.vercel.app`.
3. **Supabase → Authentication → OAuth Server:** activar, Authorization Path
   `/oauth/consent`, «Allow dynamic client registration» encendido.
4. **Supabase → Authentication → Hooks → Custom Access Token:** Postgres,
   `public.fortnight_access_token_hook`.
5. **Vercel:** las variables que ya existen bastan (`SUPABASE_URL` o
   `VITE_SUPABASE_URL`, y la llave pública). No se agrega ninguna llave secreta.
6. **Claude → Settings → Connectors → Add custom connector:**
   `https://fortnight-ricoding.vercel.app/api/mcp`.

## Probar

```bash
npx vitest run api/_lib/mcp src/views/auth/ConsentimientoOAuth.test.tsx src/lib/pendingRedirect.test.ts
npm run test:migraciones          # incluye supabase/pruebas/mcp.sql
VITE_SUPABASE_URL=https://fake.supabase.co VITE_SUPABASE_KEY=x npm run build
node e2e/consentimiento.mjs
```
