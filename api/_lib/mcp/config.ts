/**
 * Servidor MCP de Fortnight — constantes y entorno.
 *
 * La URL canónica es la que el hook de Supabase pone en los tokens
 * (`aud` y `fortnight_recurso`, migración 044): un token que no la trae no es
 * para este servidor.
 */
export const URL_MCP = 'https://fortnight-ricoding.vercel.app/api/mcp'

/** La ruta de la metadata RFC 9728 (vercel.json la reescribe a /api/mcp?metadata=1). */
export const RUTA_METADATA = '/.well-known/oauth-protected-resource/api/mcp'

/** Versión que se anuncia a los clientes. Una prueba la compara con package.json. */
export const VERSION = '1.25.0'

export function supabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
}

/** La llave pública (publishable o anon): nunca la de service role. */
export function llavePublica(): string {
  return process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_KEY || ''
}

/**
 * Qué falta en el entorno para atender peticiones. Sólo nombres de variables,
 * nunca valores: el resultado va a los logs de Vercel.
 */
export function entornoFaltante(): string[] {
  const faltan: string[] = []
  if (!supabaseUrl()) faltan.push('SUPABASE_URL (o VITE_SUPABASE_URL)')
  if (!llavePublica()) faltan.push('SUPABASE_PUBLISHABLE_KEY (o SUPABASE_ANON_KEY o VITE_SUPABASE_KEY)')
  return faltan
}

/** El emisor de los tokens: Supabase Auth hace de servidor de autorización. */
export function emisor(): string {
  return `${supabaseUrl()}/auth/v1`
}

/** Metadata de recurso protegido (RFC 9728). */
export function metadataRecurso() {
  return {
    resource: URL_MCP,
    authorization_servers: [emisor()],
    bearer_methods_supported: ['header'],
    resource_name: 'Fortnight',
  }
}

/** Hoy en México, como 'YYYY-MM-DD' (el servidor corre en UTC). */
export function hoyEnMexico(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(ahora)
}
