# Servidor MCP de Fortnight

Fortnight expone un servidor [MCP](https://modelcontextprotocol.io) para que un
cliente de IA (Claude, como conector personalizado) consulte y, si el usuario lo
permite, registre información en su cuenta.

- **URL canónica:** `https://fortnight-ricoding.vercel.app/api/mcp`
- **Transporte:** Streamable HTTP sin estado (mcp-handler 2.5). Sin SSE ni Redis.
- **Autorización:** OAuth 2.1 de Supabase Auth (registro dinámico de clientes,
  PKCE). Supabase es el servidor de autorización; `api/mcp.ts` es el recurso
  protegido.

## Fases

| Fase | Contenido | Versión |
|---|---|---|
| 0 | OAuth, consentimiento, `mcp_conexiones`, `listar_cuentas` | 1.22.0 |
| 1 | Lectura, estados de cuenta y capturas de pantalla | — |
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
| Herramientas | `api/_lib/mcp/herramientas/*.ts` |
| Constantes (URL, versión, metadata) | `api/_lib/mcp/config.ts` |
| Pantalla de consentimiento | `src/views/auth/ConsentimientoOAuth.tsx` |
| Base: conexiones, hook, políticas | `supabase/migrations/044_mcp.sql` |
| Pruebas | `api/_lib/mcp/mcp.test.ts`, `supabase/pruebas/mcp.sql`, `src/views/auth/ConsentimientoOAuth.test.tsx`, `e2e/consentimiento.mjs` |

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

### Validación del token (`verificarToken`)

1. Firma contra el JWKS de Supabase (`/auth/v1/.well-known/jwks.json`), ES256 o
   RS256, con 30 s de tolerancia de reloj.
2. `iss` = `SUPABASE_URL/auth/v1`; `exp` vigente; `sub` presente.
3. `client_id` presente.
4. Recurso: `aud` incluye `URL_MCP` **o** `fortnight_recurso === URL_MCP`.
5. `mcp_conexion_actual()` con el mismo token: devuelve el permiso de la conexión
   activa de ese cliente; si no hay o está revocada, 401.

El resultado va en `AuthInfo`: `scopes: [permiso]` y `extra: { userId, permiso,
cliente }`. Las herramientas de escritura (Fase 2 en adelante) revisan
`permiso === 'escritura'`.

### `mcp_conexion_actual()`

`security definer` porque el token MCP no puede escribir `mcp_conexiones` (regla
5) pero sí debe actualizar `ultimo_uso_en`. Usa sólo `auth.uid()` y
`auth.jwt()->>'client_id'`: no recibe parámetros, así que no puede consultar la
conexión de otro usuario ni de otro cliente. Actualiza `ultimo_uso_en` como
mucho una vez por minuto.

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

**Spike pendiente** (primera conexión real): ¿se emite el token con `aud` en
arreglo? ¿PostgREST lo acepta? El resultado se anota aquí.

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
