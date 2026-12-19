import { describe, expect, it } from 'vitest'
import { correccionDelCorte, ventanaDelCorte } from './estadoBanco'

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
