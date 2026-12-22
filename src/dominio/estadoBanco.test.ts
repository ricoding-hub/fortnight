import { describe, expect, it } from 'vitest'
import { correccionDelCorte, esCompensacion, pagoSegunBanco, pideElBanco, ventanaDelCorte } from './estadoBanco'

const fila = (cut_date: string, origen = 'manual', account_id = 'a') => ({ account_id, cut_date, origen })

describe('cifras del banco por corte', () => {
  it('encuentra el estado importado aunque el banco haya movido el corte', () => {
    expect(correccionDelCorte([fila('2026-12-03', 'estado_cuenta')], 'a', '2026-12-04')?.cut_date).toBe('2026-12-03')
    expect(correccionDelCorte([fila('2026-11-28', 'estado_cuenta')], 'a', '2026-12-04')).toBeUndefined()
  })

  it('gana la del día exacto, luego la del banco, luego la más cercana', () => {
    const filas = [fila('2026-12-02'), fila('2026-12-03', 'estado_cuenta'), fila('2026-12-04')]
    expect(correccionDelCorte(filas, 'a', '2026-12-04')?.cut_date).toBe('2026-12-04')
    expect(correccionDelCorte([fila('2026-12-02'), fila('2026-12-06', 'estado_cuenta')], 'a', '2026-12-04')?.cut_date).toBe('2026-12-06')
    expect(correccionDelCorte([fila('2026-12-02'), fila('2026-12-05')], 'a', '2026-12-04')?.cut_date).toBe('2026-12-05')
  })

  it('no mezcla cuentas y da la ventana para la consulta', () => {
    expect(correccionDelCorte([fila('2026-12-04', 'manual', 'b')], 'a', '2026-12-04')).toBeUndefined()
    expect(ventanaDelCorte('2026-12-01')).toEqual({ desde: '2026-11-28', hasta: '2026-12-04' })
  })
})

describe('el pago que toca según el banco', () => {
  const estado = (cut_date: string, due_date: string | null, no_interest_amount: number | string | null = 500) => ({ account_id: 'a', cut_date, due_date, no_interest_amount, origen: 'estado_cuenta' })

  it('su fecha límite gana sobre la calculada del mismo corte', () => {
    expect(pagoSegunBanco([estado('2026-12-02', '2027-01-05')], 'a', '2026-12-20', { corte: '2026-12-05', vence: '2027-01-03' })).toEqual({ corte: '2026-12-02', vence: '2027-01-05' })
  })

  it('con dos abiertos va primero el que vence antes; los vencidos y los que no han cortado no cuentan', () => {
    const filas = [estado('2026-12-02', '2027-02-01'), estado('2026-11-02', '2027-01-01'), estado('2026-10-02', '2026-12-01'), estado('2027-01-02', '2027-01-20')]
    expect(pagoSegunBanco(filas, 'a', '2026-12-20', null)).toEqual({ corte: '2026-11-02', vence: '2027-01-01' })
    expect(pagoSegunBanco([estado('2026-10-02', '2026-12-01')], 'a', '2026-12-20', null)).toBeNull()
  })

  it('si la app conoce otro corte que vence antes, ése va primero', () => {
    expect(pagoSegunBanco([estado('2026-12-02', '2027-01-30')], 'a', '2026-12-20', { corte: '2026-11-02', vence: '2026-12-28' })).toBeNull()
    // Sin corte calculado (tarjeta sin día de corte) manda el banco.
    expect(pagoSegunBanco([estado('2026-12-02', '2027-01-30')], 'a', '2026-12-20', { corte: null, vence: '2026-12-28' })).toEqual({ corte: '2026-12-02', vence: '2027-01-30' })
  })

  it('lo que pide el banco: 0 es una respuesta, null es que no se sabe', () => {
    expect(pideElBanco([estado('2026-12-02', null, 0)], 'a', '2026-12-04')).toBe(0)
    expect(pideElBanco([estado('2026-12-02', null, '812.40')], 'a', '2026-12-02')).toBe(812.4)
    expect(pideElBanco([estado('2026-12-02', null, null)], 'a', '2026-12-02')).toBeNull()
    expect(pideElBanco([], 'a', '2026-12-02')).toBeNull()
    expect(pideElBanco([estado('2026-12-02', null)], 'a', null)).toBeNull()
  })

  it('la compensación de una importación no es un pago', () => {
    expect(esCompensacion({ external_id: 'edc:compensa:x' })).toBe(true)
    expect(esCompensacion({ external_id: 'edc:ajuste:x' })).toBe(false)
    expect(esCompensacion({})).toBe(false)
  })
})
