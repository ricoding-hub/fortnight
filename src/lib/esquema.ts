import type { PostgrestError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { columnaDelError } from '@/lib/dbErrors'

/**
 * ¿Ya se corrieron las migraciones que cambian cómo se escribe?
 *
 * Sin ellas la app funciona igual al leer; algunas escrituras usan el camino
 * viejo, que también es correcto. Se pregunta una vez por sesión. Un error que
 * no sea «columna inexistente» (la red, un permiso) no es una respuesta: no se
 * recuerda y se lanza. Antes se tomaba como «no hay migración», y un pago de
 * tarjeta con la 038 ya corrida se guardaba como dos ajustes sueltos.
 */
const respuestas = new Map<string, Promise<boolean>>()

/** «Esa columna no existe»: la migración no se ha corrido. */
export function esColumnaFaltante(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}

/** «Esa tabla no existe»: la migración no se ha corrido. */
export function esTablaFaltante(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

function sondear(clave: string, tabla: string, columna: string): Promise<boolean> {
  const previa = respuestas.get(clave)
  if (previa) return previa
  const intento = (async () => {
    const { error } = await supabase.from(tabla).select(columna).limit(0)
    if (!error) return true
    if (esColumnaFaltante(error) || esTablaFaltante(error)) return false
    respuestas.delete(clave)
    throw new Error('No se pudo conectar. Revisa tu conexión e inténtalo de nuevo.')
  })()
  respuestas.set(clave, intento)
  return intento
}

/** Migración 036: MSI por fechas y editar movimientos. */
export function tieneEsquemaMsi(): Promise<boolean> {
  return sondear('msi', 'installments', 'month_status')
}

/** Migración 038: pagos de tarjeta (`transfer`) y correcciones del estado de cuenta. */
export function tieneEsquemaPagos(): Promise<boolean> {
  return sondear('pagos', 'transactions', 'transfer_id')
}

/**
 * Escribe y, si la base dice que una columna OPCIONAL no existe (PGRST204 o
 * 42703: falta su migración), la quita y vuelve a intentar.
 *
 * Antes cada escritura tenía su respaldo hecho a mano para una sola columna
 * (`track_statement`, `loan_date`…) y cualquier otra columna nueva tumbaba el
 * guardado entero: una cuenta de débito no se creaba porque a la base le faltaba
 * una columna que ni siquiera usa. Las columnas que no están en `opcionales`
 * nunca se quitan: si faltan, el error sale tal cual.
 */
export async function sinColumnasFaltantes<T extends object>(
  intento: (fila: Partial<T>) => PromiseLike<{ error: PostgrestError | null }>,
  fila: T,
  opcionales: readonly string[],
): Promise<{ error: PostgrestError | null; omitidas: string[] }> {
  let actual: Record<string, unknown> = { ...(fila as Record<string, unknown>) }
  const omitidas: string[] = []
  for (;;) {
    const { error } = await intento(actual as Partial<T>)
    if (!error || !esColumnaFaltante(error)) return { error, omitidas }
    const col = columnaDelError(error.message ?? '')?.columna
    if (!col || !opcionales.includes(col) || !(col in actual)) return { error, omitidas }
    const { [col]: _quitada, ...resto } = actual
    void _quitada
    actual = resto
    omitidas.push(col)
  }
}

/** Sólo para pruebas. */
export function olvidarEsquema() {
  respuestas.clear()
}
