/**
 * Los recordatorios del cron (api/_lib/recordatorios.ts) son copias de la
 * lógica de la app: esto comprueba, día por día, que digan lo mismo.
 */
import { describe, expect, it } from 'vitest'
import { cortaHoy, diasDeCobro, esDiaDeCobro, preferenciasDe, sumarDias, tipoDeRecurrente, vencePor, vencenManana, type RecurrenteFila } from '../../api/_lib/recordatorios'
import { computePaydays, type PayFreq } from '@/lib/paydays'
import { subscriptionDates } from '@/lib/calendar'
import type { Subscription } from '@/types'

const sub = (o: Partial<RecurrenteFila>): RecurrenteFila => ({
  id: 's', name: 'Renta', amount: 8500, kind: 'fijo', frequency: 'mensual', charge_day: 5, active: true,
  created_at: '2026-01-10T18:00:00Z', ...o,
})
const clave = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const local = (k: string) => {
  const [y, m, d] = k.split('-').map(Number)
  return new Date(y, m - 1, d, 12)
}

describe('gastos fijos y suscripciones que vencen mañana', () => {
  it('mensual por su día; el 31 cae el último día en febrero', () => {
    expect(vencenManana([sub({})], '2026-12-04').map((s) => s.id)).toEqual(['s'])
    expect(vencenManana([sub({})], '2026-12-05')).toEqual([])
    expect(vencePor(sub({ charge_day: 31 }), '2027-02-28')).toBe(true)
    expect(vencePor(sub({ charge_day: 31 }), '2027-03-31')).toBe(true)
    expect(vencePor(sub({ active: false }), '2026-12-05')).toBe(false)
  })

  it('trimestral y anual, anclados al mes en que se dieron de alta', () => {
    const trim = sub({ frequency: 'trimestral', created_at: '2026-01-10T18:00:00Z' })
    expect(vencePor(trim, '2026-04-05')).toBe(true)
    expect(vencePor(trim, '2026-05-05')).toBe(false)
    const anual = sub({ frequency: 'anual', created_at: '2026-03-02T18:00:00Z' })
    expect(vencePor(anual, '2027-03-05')).toBe(true)
    expect(vencePor(anual, '2027-04-05')).toBe(false)
  })

  it('dice lo mismo que el calendario de la app, día por día', () => {
    const subs = [
      sub({ charge_day: 31 }),
      sub({ charge_day: 1, frequency: 'trimestral', created_at: '2026-02-20T18:00:00Z' }),
      sub({ charge_day: 15, frequency: 'anual', created_at: '2026-07-01T18:00:00Z' }),
      sub({ charge_day: 29 }),
    ]
    for (let k = '2026-01-01'; k <= '2027-12-31'; k = sumarDias(k, 1)) {
      for (const s of subs) {
        const app = subscriptionDates({ ...s, amount: 1, charge_day: Number(s.charge_day) } as unknown as Subscription, local(k), local(k)).length > 0
        expect(vencePor(s, k), `${s.frequency} día ${s.charge_day} en ${k}`).toBe(app)
      }
    }
  })
})

describe('día de cobro', () => {
  it('catorcenal, quincenal y mensual', () => {
    expect(esDiaDeCobro('2026-12-04', 'catorcenal', '2026-12-18')).toBe(true)
    expect(esDiaDeCobro('2026-12-04', 'catorcenal', '2026-12-17')).toBe(false)
    expect(esDiaDeCobro('2026-01-15', 'quincenal', '2026-12-30')).toBe(true)
    expect(esDiaDeCobro(null, 'catorcenal', '2026-12-18')).toBe(false)
  })

  it('dice lo mismo que la app para cada frecuencia y cada día', () => {
    const casos: [string, PayFreq][] = [['2026-01-02', 'catorcenal'], ['2026-01-15', 'quincenal'], ['2026-01-31', 'quincenal'], ['2026-01-07', 'semanal'], ['2026-01-30', 'mensual']]
    for (const [ref, freq] of casos) {
      for (let k = '2026-02-01'; k <= '2027-03-31'; k = sumarDias(k, 1)) {
        const app = computePaydays(local(ref), freq, 3, local(k)).map(clave)
        expect(diasDeCobro(ref, freq, 3, k), `${freq} desde ${ref} en ${k}`).toEqual(app)
      }
    }
  })
})

describe('avisos por tipo', () => {
  it('cada interruptor manda en su tipo; el corte viene apagado', () => {
    expect(preferenciasDe({ notif_tarjeta_pago: true, notif_tarjeta_corte: false, notif_gastos_fijos: true, notif_suscripciones: false, notif_payday: true }))
      .toMatchObject({ tarjetaPago: true, tarjetaCorte: false, gastosFijos: true, suscripciones: false, cobro: true })
  })

  it('sin la migración 043, «Pago próximo» decide por tarjetas, gastos fijos y suscripciones', () => {
    expect(preferenciasDe({ notif_due_card: false, notif_payday: true })).toMatchObject({
      tarjetaPago: false, gastosFijos: false, suscripciones: false, tarjetaCorte: false, cobro: true,
    })
    expect(preferenciasDe({ notif_due_card: true })).toMatchObject({ tarjetaPago: true, gastosFijos: true, suscripciones: true })
  })

  it('la renta y la luz son gastos fijos; Netflix es suscripción', () => {
    expect(tipoDeRecurrente('fijo')).toBe('bill_due')
    expect(tipoDeRecurrente('suscripcion')).toBe('subscription_due')
    expect(tipoDeRecurrente(null)).toBe('subscription_due')
  })

  it('el corte cae en su día, recortado al largo del mes', () => {
    expect(cortaHoy(15, '2026-12-15')).toBe(true)
    expect(cortaHoy(15, '2026-12-16')).toBe(false)
    expect(cortaHoy(31, '2027-02-28')).toBe(true)
    expect(cortaHoy(30, '2027-02-28')).toBe(true)
    expect(cortaHoy(null, '2026-12-15')).toBe(false)
  })
})
