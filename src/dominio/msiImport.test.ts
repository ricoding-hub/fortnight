import { describe, expect, it } from 'vitest'
import type { CicloTarjeta } from './cicloTarjeta'
import { conciliar, type LineaEstado } from './conciliacion'
import { cicloSugerido, claveMsi, mensualidadEnCorte, nombrePlan, planearMsi, type PlanEstado, type PlanExistente } from './msiImport'

const CUENTA = '22222222-2222-2222-2222-222222222222'
const ciclo = (cut: number, due: number | null, grace: number | null = null): CicloTarjeta => ({
  type: 'credit',
  cut_day: cut,
  payment_due_day: due,
  payment_grace_days: grace,
})

function planear(planes: PlanEstado[], lineas: LineaEstado[], existentes: PlanExistente[], c: CicloTarjeta, corte: string, filas: Parameters<typeof conciliar>[3] = []) {
  const conc = conciliar(CUENTA, 'credit', lineas, filas)
  return planearMsi({
    cuentaId: CUENTA,
    ciclo: c,
    corte,
    planes,
    existentes,
    lineas: conc.lineas,
    fechaDeLinea: (i) => lineas[i]?.fecha ?? null,
    filas: new Map(filas.map((f) => [f.id, { type: f.type, installment_id: f.installment_id ?? null }])),
  })
}

describe('número de mensualidad por corte', () => {
  it('cuenta cortes desde la compra, con ±3 días de tolerancia', () => {
    // Compra el 5 de junio, corte día 6: la mensualidad 1 cae el 6 de junio y la 7 el 6 de diciembre.
    expect(mensualidadEnCorte(ciclo(6, 26), '2026-06-05', '2026-12-06')).toBe(7)
    // Con el día de corte mal configurado (7 en vez de 6) sigue encontrando el corte.
    expect(mensualidadEnCorte(ciclo(7, 26), '2026-06-05', '2026-12-06')).toBe(7)
    expect(mensualidadEnCorte(ciclo(6, 26), '2026-06-05', '2026-12-06', 1)).toBe(6)
  })
})

describe('MSI que no está en Fortnight', () => {
  it('compra que sólo aparece en la tabla (estilo Santander): se carga lo que el banco dice que se debe', () => {
    const [r] = planear(
      [{ descripcion: 'TIENDA EN LINEA 12M S/INT', fecha_compra: '2026-06-05', monto_original: 12000, meses: 12, mensualidad: 1000, mensualidad_actual: 7, saldo_tras_corte: 5000 }],
      [],
      [],
      ciclo(6, 26),
      '2026-12-06',
    )
    expect(r).toMatchObject({ accion: 'crear', billing_offset: 0, nombre: 'TIENDA EN LINEA', banco_debe: 6000 })
    expect(r.cargo).toMatchObject({ origen: 'calculado', monto: 6000, fecha: '2026-06-05' })
    expect(r.avisos).toEqual([])
    expect(r.clave).toBe(claveMsi(CUENTA, { fecha_compra: '2026-06-05', monto_original: 12000, meses: 12 }))
  })

  it('compra nueva en la lista (estilo Plata, «0 de 3» = primera mensualidad ahora): el renglón es el cargo', () => {
    const lineas: LineaEstado[] = [{ fecha: '2026-11-22', descripcion: 'HOSPEDAJE * ABC', monto: 3000, naturaleza: 'compra_msi' }]
    const [r] = planear(
      [{ descripcion: 'HOSPEDAJE * ABC', fecha_compra: '2026-11-21', monto_original: 3000, meses: 3, mensualidad: 1000, mensualidad_actual: 1, saldo_tras_corte: 2000, linea_compra: 0 }],
      lineas,
      [],
      ciclo(2, null, 34),
      '2026-12-02',
    )
    expect(r).toMatchObject({ accion: 'crear', billing_offset: 0 })
    expect(r.cargo).toMatchObject({ origen: 'linea', linea: 0, monto: 3000, fecha: '2026-11-22' })
  })

  it('compra en la lista con otro monto que el plan (estilo BBVA): avisa', () => {
    const lineas: LineaEstado[] = [{ fecha: '2026-11-15', descripcion: 'PAYPAL *TIENDA A 12 MSI', monto: 9000, naturaleza: 'compra_msi' }]
    const [r] = planear(
      [{ descripcion: 'PAYPAL *TIENDA', fecha_compra: '2026-11-15', monto_original: 6000, meses: 12, mensualidad: 500, mensualidad_actual: 1, saldo_tras_corte: 4000, linea_compra: 0 }],
      lineas,
      [],
      ciclo(18, 10),
      '2026-11-18',
    )
    expect(r.cargo).toMatchObject({ origen: 'linea', monto: 9000 })
    expect(r.avisos.join(' ')).toMatch(/no es el monto del plan/)
  })

  it('la compra ya estaba capturada como gasto: se adopta esa fila, no se crea otra', () => {
    const lineas: LineaEstado[] = [{ fecha: '2026-11-22', descripcion: 'HOSPEDAJE', monto: 3000, naturaleza: 'compra_msi' }]
    const [r] = planear(
      [{ descripcion: 'HOSPEDAJE', fecha_compra: '2026-11-21', monto_original: 3000, meses: 3, mensualidad: 1000, mensualidad_actual: 1, saldo_tras_corte: 2000, linea_compra: 0 }],
      lineas,
      [],
      ciclo(2, null, 34),
      '2026-12-02',
      [{ id: 'gasto', date: '2026-11-22', amount: 3000, description: 'Hospedaje', type: 'transaction', external_id: null }],
    )
    expect(r.cargo).toMatchObject({ origen: 'fila', fila_id: 'gasto' })
  })

  it('un plan que el banco ya no cobra (saldo 0 y sin mensualidad) no se crea', () => {
    const [r] = planear(
      [{ descripcion: 'VIEJO', fecha_compra: '2025-12-19', monto_original: 1200, meses: 12, mensualidad: 100, mensualidad_actual: 0, saldo_tras_corte: 0 }],
      [],
      [],
      ciclo(6, 26),
      '2026-12-06',
    )
    expect(r.accion).toBe('terminado')
  })

  it('promoción que empieza a cobrar después: el desfase sale de las fechas', () => {
    const [r] = planear(
      [{ descripcion: 'PROMO', fecha_compra: '2026-09-10', monto_original: 600, meses: 6, mensualidad: 100, mensualidad_actual: 1, saldo_tras_corte: 500 }],
      [],
      [],
      ciclo(6, 26),
      '2026-12-06',
    )
    // Por fecha sería la 3 (cortes 6-oct, 6-nov, 6-dic); el banco cobra la 1 → se recorre 2.
    expect(r.billing_offset).toBe(2)
  })
})

describe('MSI que ya existe en Fortnight', () => {
  const existente: PlanExistente = {
    id: 'plan-1',
    name: 'Tienda en línea',
    total_amount: 12000,
    monthly_amount: 1000,
    months_total: 12,
    start_date: '2026-06-05',
    billing_offset: 0,
    clave: null,
  }

  it('se liga por parecido y no se vuelve a cargar', () => {
    const [r] = planear(
      [{ descripcion: 'TIENDA EN LINEA 12M S/INT', fecha_compra: '2026-06-05', monto_original: 12000, meses: 12, mensualidad: 1000, mensualidad_actual: 7, saldo_tras_corte: 5000 }],
      [],
      [existente],
      ciclo(6, 26),
      '2026-12-06',
    )
    expect(r).toMatchObject({ accion: 'ligar', installment_id: 'plan-1' })
    expect(r.cargo).toBeUndefined()
    expect(r.avisos).toEqual([])
  })

  it('reimportar: se liga por la llave', () => {
    const plan: PlanEstado = { descripcion: 'X', fecha_compra: '2026-06-05', monto_original: 12000, meses: 12, mensualidad: 1000, mensualidad_actual: 7, saldo_tras_corte: 5000 }
    const [r] = planear([plan], [], [{ ...existente, name: 'otro nombre', clave: claveMsi(CUENTA, plan) }], ciclo(6, 26), '2026-12-06')
    expect(r).toMatchObject({ accion: 'ligar', installment_id: 'plan-1' })
  })

  it('avisa si el banco cobra otra mensualidad que la que la app calcula', () => {
    const [r] = planear(
      [{ descripcion: 'TIENDA EN LINEA', fecha_compra: '2026-06-05', monto_original: 12000, meses: 12, mensualidad: 1000, mensualidad_actual: 6, saldo_tras_corte: 6000 }],
      [],
      [existente],
      ciclo(6, 26),
      '2026-12-06',
    )
    expect(r.avisos.join(' ')).toMatch(/mensualidad 6 de 12.*sería la 7/)
  })
})

describe('nombre del plan y ciclo sugerido', () => {
  it('limpia el ruido del banco', () => {
    expect(nombrePlan('MERCADO PAGO 12M S/INT')).toBe('MERCADO PAGO')
    expect(nombrePlan('PAYPAL *TIENDA A 12 MSI ; TD ***9999')).toBe('PAYPAL *TIENDA')
  })

  it('reproduce la fecha límite real: con día de pago o, si no alcanza, con días de gracia', () => {
    expect(cicloSugerido('2026-12-06', '2026-12-26')).toEqual({ cut_day: 6, payment_due_day: 26, payment_grace_days: null })
    expect(cicloSugerido('2026-11-18', '2026-12-10')).toEqual({ cut_day: 18, payment_due_day: 10, payment_grace_days: null })
    // Corte el 2 y límite 34 días después: con «día 5» caería el 5 de diciembre, no el 5 de enero.
    expect(cicloSugerido('2026-12-02', '2027-01-05')).toEqual({ cut_day: 2, payment_due_day: null, payment_grace_days: 34 })
  })
})
