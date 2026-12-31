import { describe, expect, it } from 'vitest'
import {
  cuentasSinDetalle,
  enPeriodo,
  filtrarPartidas,
  partidasDeGasto,
  porCategoria,
  porComercio,
  promedio,
  SIN_CATEGORIA,
  totalDe,
  ultimosMeses,
  type CuentaReporte,
  type DatosReporte,
  type MovReporte,
  type PlanReporte,
} from './reporteGastos'
import type { Enlace } from './sugerencias'

const HOY = '2026-11-20'
const CUENTAS: CuentaReporte[] = [
  { id: 'deb', name: 'Débito', type: 'debit', cut_day: null, payment_due_day: null, payment_grace_days: null },
  { id: 'tar', name: 'Tarjeta azul', type: 'credit', cut_day: 5, payment_due_day: 25, payment_grace_days: null },
]
const CATS = new Map([
  { id: 'com', name: 'Comida', kind: 'variable', padre_id: null }, { id: 'res', name: 'Restaurantes', kind: 'variable', padre_id: 'com' }, { id: 'tec', name: 'Compras', kind: 'variable', padre_id: null },
  { id: 'suel', name: 'Salario', kind: 'income', padre_id: null },
].map((c) => [c.id, c]))
let n = 0
const mov = (account_id: string, amount: number, date: string, description: string | null, extra: Partial<MovReporte> = {}): MovReporte => ({
  id: `m${++n}`, account_id, amount, date, description, type: 'transaction', category_id: null, installment_id: null, external_id: null, ...extra,
})
const plan = (o: Partial<PlanReporte> = {}): PlanReporte => ({
  id: 'p1', name: 'Tele', account_id: 'tar', total_amount: 3000, monthly_amount: 1000, months_total: 3, months_paid: 0, start_date: '2026-09-10',
  created_at: '2026-09-10T18:00:00Z', month_status: { _v: 2 }, billing_offset: 0, category_id: null, ...o,
})
const enlace = (transaction_id: string, monto: number, o: Partial<Enlace> = {}): Enlace => ({ id: `e${++n}`, transaction_id, tipo: 'gasto', ref: `r${n}`, monto, nombre: 'Cena', grupo_id: 'g1', ...o })
const datos = (o: Partial<DatosReporte> = {}): DatosReporte => ({ movs: [], planes: [], cuentas: CUENTAS, categorias: CATS, enlaces: [], hoy: HOY, ...o })

describe('qué cuenta como gasto', () => {
  it('compras y salidas sí; pagos de tarjeta, transferencias, ajustes e ingresos no', () => {
    const p = partidasDeGasto(
      datos({
        movs: [
          mov('tar', 200, '2026-11-01', 'TACOS'), mov('deb', -50, '2026-11-02', 'OXXO'),
          mov('tar', -5000, '2026-11-03', 'SU PAGO'), mov('deb', -5000, '2026-11-03', 'Pago', { type: 'transfer' }), mov('tar', -5000, '2026-11-03', 'Pago', { type: 'transfer' }),
          mov('deb', -900, '2026-11-04', null, { type: 'adjustment' }), mov('deb', 8000, '2026-11-05', 'NOMINA'), mov('tar', 99, '2026-12-01', 'FUTURO'),
        ],
      }),
      'mensualidad',
    )
    expect(p.map((x) => x.pague)).toEqual([50, 200])
  })
  it('un pago desde débito que aún no se une con su tarjeta no es un gasto; una compra que coincide con un depósito, sí', () => {
    const pago = [mov('deb', -1200, '2026-11-01', 'PAGO TDC'), mov('tar', -1200, '2026-11-02', 'SU PAGO')]
    expect(partidasDeGasto(datos({ movs: pago }), 'mensualidad')).toEqual([])
    // Con dos candidatos no es seguro: se cuenta hasta que alguien decida.
    expect(partidasDeGasto(datos({ movs: [...pago, mov('deb', -1200, '2026-11-02', 'RENTA')] }), 'mensualidad')).toHaveLength(2)
    expect(partidasDeGasto(datos({ movs: [mov('tar', 500, '2026-11-01', 'TIENDA'), mov('deb', 500, '2026-11-01', 'SPEI RECIBIDO')] }), 'mensualidad')).toHaveLength(1)
  })
  it('un pago viejo de tarjeta guardado como «Salario» no es un reembolso', () => {
    expect(partidasDeGasto(datos({ movs: [mov('tar', -5000, '2026-11-01', 'Pago', { category_id: 'suel' })] }), 'mensualidad')).toEqual([])
  })
  it('un reembolso resta', () => {
    const p = partidasDeGasto(datos({ movs: [mov('tar', 500, '2026-11-01', 'TIENDA', { category_id: 'tec' }), mov('tar', -200, '2026-11-08', 'TIENDA', { category_id: 'tec' })] }), 'mensualidad')
    expect(totalDe(p, 'pague')).toBe(300)
    expect(porCategoria(p, 'pague', CATS)).toEqual([expect.objectContaining({ clave: 'tec', total: 300, partidas: 2, parte: 1 })])
  })
})

describe('compras a meses', () => {
  const cargo = mov('tar', 3000, '2026-09-10', 'TELE (MSI 3 meses)', { type: 'installment', installment_id: 'p1', category_id: 'tec' })
  it('por mensualidad: sólo las que ya entraron a un corte, y nunca también el cargo', () => {
    const p = partidasDeGasto(datos({ planes: [plan()], movs: [cargo] }), 'mensualidad')
    expect(p.map((x) => [x.fecha, x.pague, x.numero])).toEqual([['2026-11-05', 1000, '2 de 3'], ['2026-10-05', 1000, '1 de 3']])
    expect(p.every((x) => x.categoria_id === 'tec')).toBe(true)
  })
  it('completa: el total el día de la compra, una sola vez', () => {
    const p = partidasDeGasto(datos({ planes: [plan()], movs: [cargo] }), 'completa')
    expect(p.map((x) => [x.fecha, x.pague, x.origen])).toEqual([['2026-09-10', 3000, 'compra-msi']])
  })
  it('un plan sin cargo también cuenta, con su propia categoría', () => {
    const p = partidasDeGasto(datos({ planes: [plan({ category_id: 'com' })] }), 'mensualidad')
    expect(p).toHaveLength(2)
    expect(p[0]).toMatchObject({ categoria_id: 'com', mov_id: null, plan_id: 'p1' })
  })
  it('un plan sin nombre no rompe el reporte', () => {
    expect(partidasDeGasto(datos({ planes: [plan({ name: undefined as unknown as string })] }), 'completa')[0].nombre).toBe('Compra a meses')
  })
  it('la categoría del plan gana sobre la de su cargo', () => {
    expect(partidasDeGasto(datos({ planes: [plan({ category_id: 'com' })], movs: [cargo] }), 'completa')[0].categoria_id).toBe('com')
  })
  it('un cargo cuyo plan ya no existe no se pierde', () => {
    expect(partidasDeGasto(datos({ movs: [cargo] }), 'mensualidad').map((x) => x.pague)).toEqual([3000])
  })
})

describe('lo que te toca', () => {
  it('descuenta lo que otros te deben, una vez por gasto; «pagué» no cambia', () => {
    const m = mov('tar', 900, '2026-11-01', 'CENA')
    const p = partidasDeGasto(datos({ movs: [m], enlaces: [enlace(m.id, 300), enlace(m.id, 200, { grupo_id: 'g2' })] }), 'mensualidad')
    expect(p[0]).toMatchObject({ pague: 900, toca: 400, personas: ['g1', 'g2'] })
  })
  it('una compra a meses dividida se divide en cada mensualidad', () => {
    const c = mov('tar', 3000, '2026-09-10', 'TELE', { type: 'installment', installment_id: 'p1' })
    const p = partidasDeGasto(datos({ planes: [plan()], movs: [c], enlaces: [enlace(c.id, 1500)] }), 'mensualidad')
    expect(p.map((x) => [x.pague, x.toca])).toEqual([[1000, 500], [1000, 500]])
  })
  it('lo que fue todo de otra persona no ocupa renglón en «me toca»', () => {
    const m = mov('deb', -700, '2026-11-01', 'SPEI ENVIADO')
    const p = partidasDeGasto(datos({ movs: [m], enlaces: [enlace(m.id, 700, { tipo: 'prestamo', grupo_id: null, nombre: 'Ana' })] }), 'mensualidad')
    expect(porComercio(p, 'toca')).toEqual([])
    expect(porComercio(p, 'pague')).toHaveLength(1)
    expect(p[0].personas).toEqual(['Ana'])
  })
})

describe('sumas y filtros', () => {
  const p = partidasDeGasto(
    datos({
      movs: [
        mov('tar', 100.1, '2026-11-01', 'OXXO SUR', { category_id: 'com' }), mov('tar', 200.2, '2026-11-02', 'OXXO NORTE', { category_id: 'com' }),
        mov('tar', 300.3, '2026-11-03', 'TAQUERIA EL PASO', { category_id: 'res' }), mov('deb', -400.4, '2026-10-04', null), mov('tar', 50, '2026-10-05', 'RARO', { category_id: 'borrada' }),
      ],
    }),
    'mensualidad',
  )
  it('la suma de las categorías es el total, agrupadas o no', () => {
    for (const agrupadas of [false, true]) {
      const c = porCategoria(p, 'toca', CATS, agrupadas)
      expect(Math.round(c.reduce((s, x) => s + x.total, 0) * 100)).toBe(Math.round(totalDe(p, 'toca') * 100))
      expect(c.reduce((s, x) => s + x.parte, 0)).toBeCloseTo(1)
    }
    expect(porCategoria(p, 'toca', CATS).map((x) => x.clave)).toEqual([SIN_CATEGORIA, 'com', 'res'])
    expect(porCategoria(p, 'toca', CATS, true).find((x) => x.clave === 'com')?.total).toBe(600.6)
  })
  it('una categoría borrada cuenta como sin categoría', () => {
    expect(filtrarPartidas(p, { categoria: SIN_CATEGORIA }, CATS)).toHaveLength(2)
  })
  it('filtrar por Comida incluye a Restaurantes; por Restaurantes, sólo ella', () => {
    expect(filtrarPartidas(p, { categoria: 'com' }, CATS)).toHaveLength(3)
    expect(filtrarPartidas(p, { categoria: 'res' }, CATS)).toHaveLength(1)
  })
  it('junta el mismo comercio y se puede filtrar por él, por cuenta, fechas y texto', () => {
    expect(porComercio(p, 'toca').find((x) => x.clave === 'oxxo')).toMatchObject({ nombre: 'Oxxo', partidas: 2, total: 300.3 })
    expect(filtrarPartidas(p, { comercio: 'oxxo' }, CATS)).toHaveLength(2)
    expect(filtrarPartidas(p, { cuenta: 'deb' }, CATS)).toHaveLength(1)
    expect(filtrarPartidas(p, { desde: '2026-11-02', hasta: '2026-11-02' }, CATS)).toHaveLength(1)
    const nombre = (id: string | null) => CUENTAS.find((c) => c.id === id)?.name ?? ''
    expect(filtrarPartidas(p, { texto: 'taqu azul' }, CATS, nombre)).toHaveLength(1)
    expect(filtrarPartidas(p, { texto: 'comida' }, CATS, nombre)).toHaveLength(2)
  })
})

describe('periodos', () => {
  it('los últimos meses, con su último día', () => {
    expect(ultimosMeses('2026-03-31', 3)).toEqual([
      { clave: '2026-01', desde: '2026-01-01', hasta: '2026-01-31' }, { clave: '2026-02', desde: '2026-02-01', hasta: '2026-02-28' }, { clave: '2026-03', desde: '2026-03-01', hasta: '2026-03-31' },
    ])
  })
  it('el promedio no cuenta el mes elegido, el que está en curso ni los de antes de tu primer gasto', () => {
    const p = partidasDeGasto(datos({ movs: [mov('tar', 100, '2026-08-10', 'A'), mov('tar', 300, '2026-09-10', 'A'), mov('tar', 900, '2026-10-10', 'A'), mov('tar', 5, '2026-11-10', 'A')] }), 'mensualidad')
    const meses = ultimosMeses(HOY, 6)
    expect(promedio(p, meses, '2026-10', 'toca', HOY)).toBe(200)
    expect(promedio(p, meses, '2026-11', 'toca', HOY)).toBe(433.33)
    expect(totalDe(enPeriodo(p, meses[4]), 'toca')).toBe(900)
    expect(promedio(p.slice(0, 1), meses, '2026-11', 'toca', HOY)).toBeNull()
  })
})

describe('sin detalle', () => {
  it('dice qué cuenta cambió sólo con ajustes, sin contar los de una importación', () => {
    const movs = [
      mov('deb', -4000, '2026-11-02', null, { type: 'adjustment' }), mov('deb', 1000, '2026-11-09', null, { type: 'adjustment' }), mov('deb', -10, '2026-11-09', 'OXXO'),
      mov('tar', 600, '2026-11-03', null, { type: 'adjustment' }), mov('tar', 9999, '2026-11-05', 'Ajuste', { type: 'adjustment', external_id: 'edc:ajuste:x' }), mov('tar', 70, '2026-10-05', null, { type: 'adjustment' }),
    ]
    expect(cuentasSinDetalle(movs, CUENTAS, { desde: '2026-11-01', hasta: '2026-11-30' })).toEqual([
      { cuenta_id: 'deb', nombre: 'Débito', tipo: 'debit', monto: 3000, conDetalle: 1 },
      { cuenta_id: 'tar', nombre: 'Tarjeta azul', tipo: 'credit', monto: 600, conDetalle: 0 },
    ])
  })
  it('si el saldo mejoró, no hay nada que explicar', () => {
    expect(cuentasSinDetalle([mov('deb', 500, '2026-11-02', null, { type: 'adjustment' }), mov('tar', -500, '2026-11-02', null, { type: 'adjustment' })], CUENTAS, { desde: '2026-11-01', hasta: '2026-11-30' })).toEqual([])
  })
})
