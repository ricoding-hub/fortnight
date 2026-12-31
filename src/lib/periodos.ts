import { addDays, fromKey, toKey } from '@/dominio/fechas'
import { ultimosMeses, type Periodo } from '@/dominio/reporteGastos'
import { computePaydays, PAY_FREQS, type PayFreq } from '@/lib/paydays'

export type Granularidad = 'mes' | 'pago'
/** Cuánto abarca la gráfica, en meses. */
export type Rango = 3 | 6 | 12
export const RANGOS: readonly Rango[] = [3, 6, 12]

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'] as const

/** «Catorcena», «Quincena»…: el nombre de tu periodo de pago. */
export const NOMBRE_PERIODO: Record<PayFreq, string> = { semanal: 'Semana', catorcenal: 'Catorcena', quincenal: 'Quincena', mensual: 'Mes de pago' }

/**
 * De un día de pago al anterior del siguiente. El que está en curso va al final.
 * Sin una fecha de cobro de referencia no se sabe cuándo empieza ninguno.
 */
export function ultimosPagos(referencia: string | null | undefined, freq: PayFreq, hoy: string, n: number): Periodo[] {
  if (!referencia || !/^\d{4}-\d{2}-\d{2}/.test(referencia)) return []
  const paso = PAY_FREQS[freq].stepDays
  const inicio = addDays(fromKey(hoy), -paso * (n + 1))
  // computePaydays sólo avanza desde la referencia: se regresa por pasos enteros.
  let ref = fromKey(referencia.slice(0, 10))
  if (freq !== 'quincenal') while (ref > inicio) ref = addDays(ref, -paso)
  const dias = computePaydays(ref, freq, n + 4, inicio).map(toKey)
  return dias
    .slice(0, -1)
    .map((d, i) => ({ clave: d, desde: d, hasta: toKey(addDays(fromKey(dias[i + 1]), -1)) }))
    .filter((p) => p.desde <= hoy)
    .slice(-n)
}

/** Cuántos periodos de pago caben en ese rango. */
export function periodosDe(gran: Granularidad, rango: Rango, freq: PayFreq, referencia: string | null | undefined, hoy: string): Periodo[] {
  if (gran === 'mes') return ultimosMeses(hoy, rango)
  return ultimosPagos(referencia, freq, hoy, Math.round((PAY_FREQS[freq].cyclesPerYear * rango) / 12))
}

/** «Diciembre», «Diciembre 2025», «10 – 23 dic». */
export function nombrePeriodo(p: Periodo, hoy: string): string {
  if (/^\d{4}-\d{2}$/.test(p.clave)) {
    const [y, m] = p.clave.split('-').map(Number)
    const mes = MESES[m - 1]
    return `${mes.charAt(0).toUpperCase()}${mes.slice(1)}${p.clave.slice(0, 4) === hoy.slice(0, 4) ? '' : ` ${y}`}`
  }
  const a = fromKey(p.desde)
  const b = fromKey(p.hasta)
  const corto = (d: Date) => MESES[d.getMonth()].slice(0, 3)
  return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${b.getDate()} ${corto(b)}` : `${a.getDate()} ${corto(a)} – ${b.getDate()} ${corto(b)}`
}

/** Bajo la barra: «dic», o el día en que empezó. */
export function etiquetaEje(p: Periodo): string {
  if (/^\d{4}-\d{2}$/.test(p.clave)) return MESES[Number(p.clave.slice(5)) - 1].slice(0, 3)
  const d = fromKey(p.desde)
  return `${d.getDate()} ${MESES[d.getMonth()].slice(0, 3)}`
}
