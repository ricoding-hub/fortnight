import { explicarError, type ErrorExplicado } from '@/lib/dbErrors'

/**
 * El último error al guardar, para «Estado de la base» (Perfil → Acerca de).
 * Se guarda en el navegador: si la app se cierra después del aviso, el código
 * sigue ahí para mandarlo en una captura.
 */
export interface UltimoError extends ErrorExplicado {
  /** Qué se intentaba hacer («Error al guardar la cuenta»). */
  contexto: string
  cuando: string
}

const CLAVE = 'fortnight:ultimo-error'
let enMemoria: UltimoError | null = null

export function registrarError(contexto: string, err: unknown): ErrorExplicado {
  const x = explicarError(err)
  enMemoria = { ...x, contexto, cuando: new Date().toISOString() }
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify(enMemoria))
  } catch {
    // sin almacenamiento: queda en memoria
  }
  // Una sesión vencida se renueva en segundo plano: el siguiente intento ya va
  // con un token bueno. Si la renovación falla, Supabase cierra la sesión.
  // Import diferido: el aviso de errores no debe arrastrar el cliente de Supabase
  // a cada componente que muestra un toast.
  if (x.tipo === 'sesion') {
    void import('@/lib/supabase')
      .then(({ supabase }) => supabase.auth.refreshSession())
      .catch(() => {})
  }
  return x
}

export function leerUltimoError(): UltimoError | null {
  if (enMemoria) return enMemoria
  try {
    const crudo = window.localStorage.getItem(CLAVE)
    return crudo ? (JSON.parse(crudo) as UltimoError) : null
  } catch {
    return null
  }
}

/** Sólo para pruebas. */
export function olvidarUltimoError() {
  enMemoria = null
  try {
    window.localStorage.removeItem(CLAVE)
  } catch {
    /* nada */
  }
}
