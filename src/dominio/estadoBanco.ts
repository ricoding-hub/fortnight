import { addDays, fromKey, toKey } from './fechas.js'

/**
 * Las cifras del banco para un corte (`card_statements`).
 *
 * El banco mueve el corte por fines de semana y festivos (Plata cortó el 3 de
 * noviembre y el 1 de diciembre), y la app calcula el corte con el día
 * configurado. Buscar la fila por fecha EXACTA ignoraba en silencio el estado
 * importado. Aquí vale cualquier fila a ±3 días; si hay varias, gana la del día
 * exacto (una corrección hecha a mano sobre ese corte), luego la importada del
 * banco y luego la más cercana.
 */

export const TOLERANCIA_CORTE_DIAS = 3

export interface FilaEstadoBanco {
  account_id: string
  cut_date: string
  origen?: string | null
}

const dias = (a: string, b: string) => Math.round(Math.abs(fromKey(a).getTime() - fromKey(b).getTime()) / 86_400_000)

/** Menor es mejor: [no es el día exacto, no es del banco, días de distancia]. */
function rango(d: number, origen: string | null | undefined): [number, number, number] {
  return [d === 0 ? 0 : 1, origen === 'estado_cuenta' ? 0 : 1, d]
}

function antes(a: [number, number, number], b: [number, number, number]): boolean {
  for (let k = 0; k < 3; k++) if (a[k] !== b[k]) return a[k] < b[k]
  return false
}

export function correccionDelCorte<T extends FilaEstadoBanco>(filas: readonly T[], accountId: string, corte: string): T | undefined {
  let mejor: { f: T; r: [number, number, number] } | undefined
  for (const f of filas) {
    if (f.account_id !== accountId) continue
    const d = dias(String(f.cut_date).slice(0, 10), corte)
    if (d > TOLERANCIA_CORTE_DIAS) continue
    const r = rango(d, f.origen)
    if (!mejor || antes(r, mejor.r)) mejor = { f, r }
  }
  return mejor?.f
}

export interface EstadoImportado extends FilaEstadoBanco {
  due_date?: string | null
  no_interest_amount?: number | string | null
}

/**
 * El pago que toca según el banco: el estado importado que sigue abierto (ya
 * cortó y no ha vencido). Su fecha límite gana sobre la calculada con el día
 * configurado, que puede estar mal o moverse. null si no hay ninguno abierto, o
 * si la app conoce uno de OTRO corte que vence antes.
 */
export function pagoSegunBanco(
  filas: readonly EstadoImportado[],
  accountId: string,
  hoy: string,
  calculado: { corte: string | null; vence: string } | null,
): { corte: string; vence: string } | null {
  let toca: { corte: string; vence: string } | null = null
  for (const f of filas) {
    if (f.account_id !== accountId || !f.due_date) continue
    const corte = String(f.cut_date).slice(0, 10)
    const vence = String(f.due_date).slice(0, 10)
    if (corte > hoy || vence < hoy) continue
    if (!toca || vence < toca.vence) toca = { corte, vence }
  }
  if (!toca || !calculado) return toca
  const mismoCorte = calculado.corte != null && dias(calculado.corte, toca.corte) <= TOLERANCIA_CORTE_DIAS
  return !mismoCorte && calculado.corte != null && calculado.vence < toca.vence ? null : toca
}

/** Lo que el banco pide para no generar intereses en ese corte; null si no se sabe. */
export function pideElBanco(filas: readonly EstadoImportado[], accountId: string, corte: string | null): number | null {
  const v = corte ? correccionDelCorte(filas, accountId, corte)?.no_interest_amount : null
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * ¿Es la compensación que deja una importación para conservar el saldo de hoy?
 * Es contabilidad, no dinero: si sale negativa no es un pago a la tarjeta.
 */
export function esCompensacion(m: { external_id?: string | null }): boolean {
  return String(m.external_id ?? '').startsWith('edc:compensa:')
}

/** La ventana de fechas para pedir a la base las filas de un corte. */
export function ventanaDelCorte(corte: string): { desde: string; hasta: string } {
  const c = fromKey(corte)
  return { desde: toKey(addDays(c, -TOLERANCIA_CORTE_DIAS)), hasta: toKey(addDays(c, TOLERANCIA_CORTE_DIAS)) }
}
