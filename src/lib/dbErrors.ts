/**
 * Errores de datos en español, con su causa y su código.
 *
 * Hasta v1.19 casi toda escritura atrapaba el error y decía «Hubo un problema
 * al guardar». Desde el iPhone no había forma de saber por qué: si era la red,
 * la sesión, una migración que faltaba o una regla de la base. Esto lo dice, y
 * deja el código a la vista para que una captura baste para diagnosticar.
 *
 * Es el equivalente de `authErrors.ts` para la base: nunca se muestra el texto
 * crudo de Supabase (viene en inglés), pero sí su código.
 */

export type TipoDeError =
  | 'red'
  | 'sesion'
  | 'permiso'
  | 'esquema'
  | 'regla'
  | 'duplicado'
  | 'referencia'
  | 'solo-lectura'
  | 'proyecto'
  | 'propio'
  | 'otro'

export interface ErrorExplicado {
  tipo: TipoDeError
  /** Lo que se le dice a la persona. */
  detalle: string
  /** Código de Postgres/PostgREST o estado HTTP; null si no hay. */
  codigo: string | null
  /** Migración que falta, cuando la causa es una columna o tabla inexistente. */
  migracion?: string
  /** El texto original, para el diagnóstico (no se muestra en el aviso). */
  original: string
}

/** Columnas y tablas que agregó cada migración (tabla.columna, o la tabla sola). */
const MIGRACION_DE: Record<string, string> = {
  'accounts.logo_domain': '015',
  'accounts.sort_order': '015',
  'accounts.min_payment_pct': '019',
  'accounts.cost_type': '019',
  'accounts.apr': '019',
  'accounts.prepay_buffer': '019',
  'installments.is_zero_interest': '019',
  'split_groups.image_url': '026',
  'user_config.loan_order': '026',
  'split_expenses.category_id': '030',
  'transactions.installment_id': '031',
  'subscriptions.kind': '032',
  'split_settlements.expense_id': '033',
  'loans.loan_date': '034',
  'user_config.accounts_first': '035',
  'installments.month_status': '036',
  'installments.billing_offset': '036',
  'transactions.transfer_id': '038',
  card_statements: '038',
  'accounts.track_statement': '039',
  fortnight_estado_esquema: '040',
}

const RED = /load failed|failed to fetch|networkerror|network request failed|internet connection appears to be offline|timed out|timeout|aborterror|the operation was aborted/i

function campo(e: unknown, k: string): string {
  if (e == null || typeof e !== 'object') return ''
  const v = (e as Record<string, unknown>)[k]
  return typeof v === 'string' || typeof v === 'number' ? String(v) : ''
}

/** La columna (y su tabla) que nombra un error de «columna inexistente». */
export function columnaDelError(mensaje: string): { tabla: string | null; columna: string } | null {
  // PostgREST: Could not find the 'track_statement' column of 'accounts' in the schema cache
  let m = /could not find the '([\w]+)' column of '([\w]+)'/i.exec(mensaje)
  if (m) return { columna: m[1], tabla: m[2] }
  // Postgres: column "kind" of relation "subscriptions" does not exist
  m = /column "?([\w]+)"? of relation "?([\w]+)"?/i.exec(mensaje)
  if (m) return { columna: m[1], tabla: m[2] }
  // Postgres: column subscriptions.kind does not exist
  m = /column "?([\w]+)\.([\w]+)"? does not exist/i.exec(mensaje)
  if (m) return { tabla: m[1], columna: m[2] }
  m = /column "?([\w]+)"? does not exist/i.exec(mensaje)
  if (m) return { tabla: null, columna: m[1] }
  return null
}

function migracionDe(mensaje: string): string | undefined {
  const col = columnaDelError(mensaje)
  if (col) {
    if (col.tabla) return MIGRACION_DE[`${col.tabla}.${col.columna}`]
    const hit = Object.entries(MIGRACION_DE).find(([k]) => k.endsWith(`.${col.columna}`))
    return hit?.[1]
  }
  const tabla = /relation "?(?:public\.)?([\w]+)"? does not exist|could not find the table '(?:public\.)?([\w]+)'/i.exec(mensaje)
  const nombre = tabla?.[1] ?? tabla?.[2]
  if (nombre && MIGRACION_DE[nombre]) return MIGRACION_DE[nombre]
  const fn = /function (?:public\.)?([\w]+)/i.exec(mensaje)
  if (fn && MIGRACION_DE[fn[1]]) return MIGRACION_DE[fn[1]]
  return undefined
}

const REPARAR = 'Abre Perfil → Acerca de → Estado de la base para repararla.'

export function explicarError(e: unknown): ErrorExplicado {
  const codigo = campo(e, 'code') || campo(e, 'status') || null
  const mensaje = [campo(e, 'message'), e instanceof Error ? e.message : '', campo(e, 'details'), campo(e, 'hint')]
    .filter(Boolean)
    .join(' · ') || (typeof e === 'string' ? e : '')
  const original = codigo ? `${codigo}: ${mensaje}` : mensaje
  const base = { codigo, original }

  if (RED.test(mensaje) && (!codigo || codigo === '' || codigo === '20')) {
    return {
      ...base,
      tipo: 'red',
      detalle:
        'Sin conexión con el servidor. Revisa tu señal e inténtalo de nuevo; lo que ves en pantalla puede ser de antes.',
    }
  }
  if (codigo === 'PGRST301' || codigo === 'PGRST302' || codigo === '401' || /jwt (expired|is expired)|invalid jwt|not authenticated/i.test(mensaje)) {
    return { ...base, tipo: 'sesion', detalle: 'Tu sesión venció. Inténtalo otra vez; si sigue, sal y vuelve a entrar.' }
  }
  if (codigo === '42501') {
    return /account_not_owned/.test(mensaje)
      ? { ...base, tipo: 'permiso', detalle: 'Esa cuenta ya no existe o no es tuya. Recarga la app.' }
      : { ...base, tipo: 'permiso', detalle: 'La base no te dejó guardar esto (permiso). Recarga la app; si sigue, sal y vuelve a entrar.' }
  }
  if (codigo === '42703' || codigo === 'PGRST204' || codigo === '42P01' || codigo === 'PGRST205' || codigo === '42883' || codigo === 'PGRST202') {
    const migracion = migracionDe(mensaje)
    return {
      ...base,
      tipo: 'esquema',
      migracion,
      detalle: migracion
        ? `A tu base le falta una actualización (migración ${migracion}). ${REPARAR}`
        : `A tu base le falta una actualización. ${REPARAR}`,
    }
  }
  if (codigo === '23514') {
    return /transactions_type_check|transactions_transfer_chk/.test(mensaje)
      ? { ...base, tipo: 'regla', migracion: '040', detalle: `Tu base no acepta este tipo de movimiento: quedó desactualizada. ${REPARAR}` }
      : { ...base, tipo: 'regla', detalle: 'Un dato no cumple una regla de la base. Revisa los valores e inténtalo de nuevo.' }
  }
  if (codigo === '23505') return { ...base, tipo: 'duplicado', detalle: 'Eso ya estaba guardado.' }
  if (codigo === '23503') return { ...base, tipo: 'referencia', detalle: 'Algo a lo que esto apunta ya no existe. Recarga la app.' }
  if (codigo === '25006') {
    return { ...base, tipo: 'solo-lectura', detalle: 'Tu base de Supabase está en modo de sólo lectura (suele ser por espacio lleno).' }
  }
  if (codigo === '402' || codigo === '503' || codigo === '540' || /restricted|paused/i.test(mensaje)) {
    return { ...base, tipo: 'proyecto', detalle: 'Supabase pausó o restringió tu proyecto. Revisa su panel.' }
  }
  // Errores propios (ya en español), como «corre la migración 039».
  if (e instanceof Error && !codigo && e.message && !/^[A-Z][a-z]+Error\b/.test(e.message)) {
    return { ...base, tipo: 'propio', detalle: e.message }
  }
  return { ...base, tipo: 'otro', detalle: 'No se pudo guardar. Inténtalo de nuevo.' }
}

/** El texto del aviso: la causa y, en pequeño, el código. */
export function textoDeAviso(x: ErrorExplicado): string {
  return x.codigo ? `${x.detalle} (código ${x.codigo})` : x.detalle
}
