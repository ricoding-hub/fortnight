import { describe, expect, it } from 'vitest'
import { etiquetaEje, nombrePeriodo, periodosDe, ultimosPagos } from './periodos'

describe('periodos de pago', () => {
  it('catorcenas seguidas, sin huecos ni días repetidos, con la actual al final', () => {
    const p = ultimosPagos('2026-05-14', 'catorcenal', '2026-12-30', 3)
    expect(p).toEqual([
      { clave: '2026-11-26', desde: '2026-11-26', hasta: '2026-12-09' },
      { clave: '2026-12-10', desde: '2026-12-10', hasta: '2026-12-23' },
      { clave: '2026-12-24', desde: '2026-12-24', hasta: '2027-01-06' },
    ])
  })
  it('funciona con una referencia futura y el mismo día de pago', () => {
    const p = ultimosPagos('2027-01-07', 'catorcenal', '2026-12-24', 2)
    expect(p.map((x) => x.desde)).toEqual(['2026-12-10', '2026-12-24'])
  })
  it('quincenas por día del mes', () => {
    const p = ultimosPagos('2026-10-15', 'quincenal', '2026-12-20', 3)
    expect(p.map((x) => [x.desde, x.hasta])).toEqual([['2026-11-15', '2026-11-29'], ['2026-11-30', '2026-12-14'], ['2026-12-15', '2026-12-29']])
  })
  it('sin fecha de cobro no inventa periodos', () => {
    expect(ultimosPagos(null, 'catorcenal', '2026-12-24', 3)).toEqual([])
    expect(periodosDe('mes', 3, 'catorcenal', null, '2026-12-24')).toHaveLength(3)
    expect(periodosDe('pago', 6, 'catorcenal', '2026-05-14', '2026-12-24')).toHaveLength(13)
  })
  it('nombres cortos y claros', () => {
    expect(nombrePeriodo({ clave: '2026-11', desde: '2026-11-01', hasta: '2026-11-30' }, '2026-12-01')).toBe('Noviembre')
    expect(nombrePeriodo({ clave: '2025-12', desde: '2025-12-01', hasta: '2025-12-31' }, '2026-12-01')).toBe('Diciembre 2025')
    expect(nombrePeriodo({ clave: '2026-12-10', desde: '2026-12-10', hasta: '2026-12-23' }, '2026-12-24')).toBe('10 – 23 dic')
    expect(nombrePeriodo({ clave: '2026-11-26', desde: '2026-11-26', hasta: '2026-12-09' }, '2026-12-24')).toBe('26 nov – 9 dic')
    expect(etiquetaEje({ clave: '2026-11', desde: '2026-11-01', hasta: '2026-11-30' })).toBe('nov')
  })
})
