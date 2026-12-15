import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import type { AuthInfo } from '@modelcontextprotocol/server'
import { emisor, entornoFaltante, URL_MCP } from './config.js'
import { supabaseDelUsuario } from './supabaseUsuario.js'

export type Permiso = 'lectura' | 'escritura'

export interface Conexion {
  permiso: Permiso
  client_nombre?: string | null
}

export interface DependenciasToken {
  /** Llaves para verificar la firma (en pruebas, un JWKS local). */
  llaves?: JWTVerifyGetKey
  emisor?: string
  /** La conexión del token (por omisión, la RPC mcp_conexion_actual con ese token). */
  conexion?: (token: string) => Promise<Conexion | null>
  /** Variables de entorno que faltan (por omisión, las de config.ts). */
  entorno?: () => string[]
}

let jwksRemoto: JWTVerifyGetKey | null = null
function llavesDeSupabase(): JWTVerifyGetKey {
  // jose guarda el JWKS en caché y lo renueva cuando aparece una llave nueva.
  jwksRemoto ??= createRemoteJWKSet(new URL(`${emisor()}/.well-known/jwks.json`))
  return jwksRemoto
}

async function conexionActual(token: string): Promise<Conexion | null> {
  const { data, error } = await supabaseDelUsuario(token).rpc('mcp_conexion_actual')
  if (error || !Array.isArray(data) || data.length === 0) return null
  const fila = data[0] as { permiso?: string; client_nombre?: string | null }
  return fila.permiso === 'escritura' || fila.permiso === 'lectura' ? { permiso: fila.permiso, client_nombre: fila.client_nombre } : null
}

/**
 * Verifica el token de un cliente MCP. Devuelve `undefined` (→ 401) si:
 *   · la firma no es de Supabase (JWKS, ES256/RS256), el emisor no es este
 *     proyecto o ya venció;
 *   · no trae `client_id`: es una sesión de la PWA, que nunca se acepta aquí;
 *   · no es para este servidor: ni `aud` incluye la URL del MCP ni trae el
 *     claim `fortnight_recurso` (el hook de la migración 044 pone ambos);
 *   · su conexión no existe o está revocada (mcp_conexiones);
 *   · falta la URL de Supabase o la llave pública en el entorno (lo avisa en
 *     los logs).
 */
export function crearVerificador(dep: DependenciasToken = {}) {
  return async (_req: Request, bearer?: string): Promise<AuthInfo | undefined> => {
    if (!bearer) return undefined
    // Sin URL o sin llave pública nada puede funcionar: que quede en los logs
    // en vez de un 401 mudo. Sólo nombres de variables, nunca valores.
    const faltan = (dep.entorno ?? entornoFaltante)()
    if (faltan.length > 0) {
      console.error(`MCP: falta configurar ${faltan.join(' y ')} en Vercel; toda petición recibe 401.`)
      return undefined
    }
    let payload: Record<string, unknown>
    try {
      const r = await jwtVerify(bearer, dep.llaves ?? llavesDeSupabase(), {
        issuer: dep.emisor ?? emisor(),
        algorithms: ['ES256', 'RS256'],
        clockTolerance: 30,
      })
      payload = r.payload as Record<string, unknown>
    } catch {
      return undefined
    }
    const clientId = typeof payload.client_id === 'string' && payload.client_id ? payload.client_id : null
    const userId = typeof payload.sub === 'string' && payload.sub ? payload.sub : null
    if (!clientId || !userId) return undefined
    const auds = Array.isArray(payload.aud) ? payload.aud : payload.aud != null ? [payload.aud] : []
    if (!auds.includes(URL_MCP) && payload.fortnight_recurso !== URL_MCP) return undefined
    const conexion = await (dep.conexion ?? conexionActual)(bearer)
    if (!conexion) return undefined
    return {
      token: bearer,
      clientId,
      scopes: [conexion.permiso],
      expiresAt: typeof payload.exp === 'number' ? payload.exp : undefined,
      resource: new URL(URL_MCP),
      extra: { userId, permiso: conexion.permiso, cliente: conexion.client_nombre ?? null },
    }
  }
}

export const verificarToken = crearVerificador()
