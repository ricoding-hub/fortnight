/**
 * Fechas de los recordatorios del cron diario: gastos fijos y suscripciones que
 * vencen mañana, y si hoy es día de cobro.
 *
 * Copias de `subscriptionDates` (src/lib/calendar.ts) y de `computePaydays`
 * (src/lib/paydays.ts): las funciones de api/ no importan de src/. Una prueba
 * (recordatorios.test.ts) compara las dos con las originales para que no se
 * separen.
 *
 * Las fechas van como 'YYYY-MM-DD' y se trabajan a mediodía UTC: el servidor
 * corre en UTC y así ningún cambio de día mueve la fecha.
 */

export interface RecurrenteFila {
  id: string
  name: string
  amount: number | string
  kind?: string | null
  frequency: string
  charge_day: number | string
  active: boolean
  created_at: string | null
}

export type FrecuenciaPago = 'semanal' | 'catorcenal' | 'quincenal' | 'mensual'
const PASO_DIAS: Record<FrecuenciaPago, number> = { semanal: 7, catorcenal: 14, quincenal: 15, mensual: 30 }

function aFecha(k: string): Date {
  const [y, m, d] = k.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d, 12))
}
function aClave(d: Date): string {
  return d.toISOString().slice(0, 10)
}
function diaDelMes(y: number, m: number, dia: number): Date {
  const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m, Math.min(dia, ultimo), 12))
}

export function sumarDias(k: string, n: number): string {
  const d = aFecha(k)
  d.setUTCDate(d.getUTCDate() + n)
  return aClave(d)
}

/** ¿El cargo recurrente vence exactamente en `fecha`? */
export function vencePor(sub: RecurrenteFila, fecha: string): boolean {
  if (!sub.active) return false
  const dia = Number(sub.charge_day)
  if (!Number.isFinite(dia) || dia < 1) return false
  const f = aFecha(fecha)
  const y = f.getUTCFullYear()
  const m = f.getUTCMonth()
  const paso = sub.frequency === 'anual' ? 12 : sub.frequency === 'trimestral' ? 3 : 1
  if (paso > 1) {
    const ancla = sub.created_at ? aFecha(sub.created_at) : f
    const dif = y * 12 + m - (ancla.getUTCFullYear() * 12 + ancla.getUTCMonth())
    if (((dif % paso) + paso) % paso !== 0) return false
  }
  return aClave(diaDelMes(y, m, dia)) === fecha
}

/** Los cargos recurrentes activos que vencen mañana. */
export function vencenManana(subs: RecurrenteFila[], hoy: string): RecurrenteFila[] {
  const manana = sumarDias(hoy, 1)
  return subs.filter((s) => vencePor(s, manana))
}

export function frecuenciaDe(v: unknown): FrecuenciaPago {
  return typeof v === 'string' && v in PASO_DIAS ? (v as FrecuenciaPago) : 'catorcenal'
}

/** Los próximos `n` días de cobro desde `hoy` (inclusive). Copia de computePaydays. */
export function diasDeCobro(referencia: string, frecuencia: FrecuenciaPago, n: number, hoy: string): string[] {
  const ref = aFecha(referencia)
  const t = aFecha(hoy)
  if (isNaN(ref.getTime())) return []
  const out: string[] = []
  if (frecuencia === 'quincenal') {
    const inicio = ref.getUTCDate()
    const otro = inicio <= 15 ? Math.min(inicio + 15, 31) : Math.max(inicio - 15, 1)
    const dias = Array.from(new Set([inicio, otro])).sort((a, b) => a - b)
    let y = t.getUTCFullYear()
    let m = t.getUTCMonth()
    while (out.length < n) {
      for (const d of dias) {
        const fecha = diaDelMes(y, m, d)
        if (fecha >= t) out.push(aClave(fecha))
        if (out.length >= n) break
      }
      m++
      if (m > 11) {
        m = 0
        y++
      }
    }
    return out.slice(0, n)
  }
  const paso = PASO_DIAS[frecuencia]
  const cur = new Date(ref)
  while (cur < t) cur.setUTCDate(cur.getUTCDate() + paso)
  for (let i = 0; i < n; i++) {
    const d = new Date(cur)
    d.setUTCDate(d.getUTCDate() + i * paso)
    out.push(aClave(d))
  }
  return out
}

/** ¿Hoy es día de cobro? */
export function esDiaDeCobro(referencia: string | null | undefined, frecuencia: unknown, hoy: string): boolean {
  if (!referencia) return false
  return diasDeCobro(referencia.slice(0, 10), frecuenciaDe(frecuencia), 1, hoy)[0] === hoy
}

/** Qué tipos de aviso quiere cada usuario (migración 043). */
export interface Preferencias {
  tarjetaPago: boolean
  tarjetaCorte: boolean
  gastosFijos: boolean
  suscripciones: boolean
  cobro: boolean
  correo: boolean
}

/**
 * Las preferencias de una fila de `user_config`. Sin la migración 043 sólo
 * existe «Pago próximo» (notif_due_card), que cubría tarjetas, gastos fijos y
 * suscripciones; el corte, que es nuevo, va apagado.
 */
export function preferenciasDe(cfg: Record<string, unknown>): Preferencias {
  const si = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def)
  const viejo = si(cfg.notif_due_card, true)
  return {
    tarjetaPago: si(cfg.notif_tarjeta_pago, viejo),
    tarjetaCorte: si(cfg.notif_tarjeta_corte, false),
    gastosFijos: si(cfg.notif_gastos_fijos, viejo),
    suscripciones: si(cfg.notif_suscripciones, viejo),
    cobro: si(cfg.notif_payday, true),
    correo: si(cfg.notif_email, true),
  }
}

/** Un gasto fijo (renta, luz…) o una suscripción (Netflix…): cada uno con su tipo de aviso. */
export function tipoDeRecurrente(kind: unknown): 'bill_due' | 'subscription_due' {
  return kind === 'fijo' ? 'bill_due' : 'subscription_due'
}

/** ¿Hoy corta la tarjeta? (día recortado al largo del mes: el 31 corta el 30 o el 28). */
export function cortaHoy(cutDay: unknown, hoy: string): boolean {
  const dia = Number(cutDay)
  if (!Number.isFinite(dia) || dia < 1 || dia > 31) return false
  const f = aFecha(hoy)
  return aClave(diaDelMes(f.getUTCFullYear(), f.getUTCMonth(), dia)) === hoy
}
