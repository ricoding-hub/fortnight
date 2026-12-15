/**
 * Adónde llevar a alguien que abrió un enlace (invitación a un grupo o a la
 * app) antes de tener sesión.
 *
 * Antes sólo `AuthCallback` lo leía, y ese camino es el de enlace mágico y
 * Google. Quien entraba con correo y contraseña caía en Inicio y la invitación
 * se perdía sin aviso. Ahora lo leen los dos caminos.
 */

const CLAVE_GRUPO = 'fortnight_pending_join'
const CLAVE_APP = 'fortnight_pending_invite'
const CLAVE_OAUTH = 'fortnight_pending_oauth'
/** Un enlace que se abrió hace más de un día ya no es la intención de ahora. */
const VIGENCIA_MS = 24 * 60 * 60 * 1000
/** Una solicitud de conexión de un cliente de IA vence pronto en Supabase. */
const VIGENCIA_OAUTH_MS = 15 * 60 * 1000

/**
 * El authorization_id que manda Supabase a /oauth/consent. Sólo letras, números
 * y guiones: lo que se guarda aquí se vuelve una ruta, y no puede ser otra.
 */
export function esIdDeAutorizacion(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(id)
}

function leer(clave: string, ahora: number, vigencia = VIGENCIA_MS): string | null {
  try {
    const crudo = localStorage.getItem(clave)
    if (!crudo) return null
    // Formato viejo: el código tal cual.
    if (!crudo.startsWith('{')) return crudo
    const v = JSON.parse(crudo) as { code?: unknown; at?: unknown }
    if (typeof v.code !== 'string' || !v.code) return null
    if (typeof v.at === 'number' && ahora - v.at > vigencia) {
      localStorage.removeItem(clave)
      return null
    }
    return v.code
  } catch {
    return null
  }
}

function guardar(clave: string, code: string, ahora: number) {
  try {
    localStorage.setItem(clave, JSON.stringify({ code, at: ahora }))
  } catch {
    // Sin almacenamiento (modo privado): el usuario tendrá que volver a abrir el enlace.
  }
}

export function guardarGrupoPendiente(code: string, ahora = Date.now()) {
  guardar(CLAVE_GRUPO, code, ahora)
}

export function guardarInvitacionPendiente(token: string, ahora = Date.now()) {
  guardar(CLAVE_APP, token, ahora)
}

/** Un cliente de IA pidió conectarse y la persona aún no inicia sesión. */
export function guardarConsentimientoPendiente(authorizationId: string, ahora = Date.now()) {
  if (esIdDeAutorizacion(authorizationId)) guardar(CLAVE_OAUTH, authorizationId, ahora)
}

export function olvidarConsentimientoPendiente() {
  try {
    localStorage.removeItem(CLAVE_OAUTH)
  } catch {
    // nada que limpiar
  }
}

export function olvidarGrupoPendiente() {
  try {
    localStorage.removeItem(CLAVE_GRUPO)
  } catch {
    // nada que limpiar
  }
}

export function olvidarInvitacionPendiente() {
  try {
    localStorage.removeItem(CLAVE_APP)
  } catch {
    // nada que limpiar
  }
}

/**
 * La ruta pendiente, o `null`. No la borra: la borra la pantalla de destino
 * cuando de verdad la procesa, así un fallo de red no la pierde.
 */
export function destinoPendiente(ahora = Date.now()): string | null {
  // Primero la conexión de un cliente de IA: es lo que la persona está haciendo
  // en este momento, y la solicitud vence en minutos.
  const oauth = leer(CLAVE_OAUTH, ahora, VIGENCIA_OAUTH_MS)
  if (oauth && esIdDeAutorizacion(oauth)) return `/oauth/consent?authorization_id=${encodeURIComponent(oauth)}`
  const grupo = leer(CLAVE_GRUPO, ahora)
  if (grupo) return `/join/${encodeURIComponent(grupo)}`
  const app = leer(CLAVE_APP, ahora)
  if (app) return `/invite/${encodeURIComponent(app)}`
  return null
}
