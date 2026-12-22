import { describe, expect, it } from 'vitest'
import type { CicloTarjeta } from './cicloTarjeta'
import { conciliar, type LineaEstado } from './conciliacion'
import { cicloSugerido, cifrasDelBanco, claveMsi, mensualidadEnCorte, nombrePlan, planearMsi, type PlanEstado, type PlanExistente } from './msiImport'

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
    expect(r.avisos.join(' ')).toMatch(/en este corte iría en la 7; el banco cobra la 6/)
    // Un corte menos: la primera mensualidad se recorre uno.
    expect(r.correccion).toEqual({ total: 12000, mensual: 1000, meses: 12, inicio: '2026-06-05', billing_offset: 1 })
  })
})

describe('nombre del plan y ciclo sugerido', () => {
  it('limpia el ruido del banco', () => {
    expect(nombrePlan('MERCADO PAGO 12M S/INT')).toBe('MERCADO PAGO')
    expect(nombrePlan('PAYPAL *TIENDA A 12 MSI ; TD ***9999')).toBe('PAYPAL *TIENDA')
    expect(nombrePlan('PAYPAL *TIENDA ; Tarjeta Digital')).toBe('PAYPAL *TIENDA')
  })

  it('reproduce la fecha límite real: con día de pago o, si no alcanza, con días de gracia', () => {
    expect(cicloSugerido('2026-12-06', '2026-12-26')).toEqual({ cut_day: 6, payment_due_day: 26, payment_grace_days: null })
    expect(cicloSugerido('2026-11-18', '2026-12-10')).toEqual({ cut_day: 18, payment_due_day: 10, payment_grace_days: null })
    // Corte el 2 y límite 34 días después: con «día 5» caería el 5 de diciembre, no el 5 de enero.
    expect(cicloSugerido('2026-12-02', '2027-01-05')).toEqual({ cut_day: 2, payment_due_day: null, payment_grace_days: 34 })
  })
})

describe('planes capturados a mano con otro nombre, fecha o monto', () => {
  const manual = (o: Partial<PlanExistente> & Pick<PlanExistente, 'id' | 'name'>): PlanExistente => ({
    total_amount: 4800,
    monthly_amount: 400,
    months_total: 12,
    start_date: '2026-06-24',
    billing_offset: 0,
    clave: null,
    tiene_cargo: false,
    ...o,
  })
  const delBanco: PlanEstado = { descripcion: 'MERCADO PAGO 12M S/INT', fecha_compra: '2026-06-05', monto_original: 4800.36, meses: 12, mensualidad: 400.03, mensualidad_actual: 7, saldo_tras_corte: 2000.15 }

  it('mismo total y meses, fecha capturada 19 días después: es el mismo plan', () => {
    const [r] = planear([delBanco], [], [manual({ id: 'mio', name: 'MP - Primo' })], ciclo(6, 26), '2026-12-06')
    expect(r).toMatchObject({ accion: 'ligar', installment_id: 'mio', nombre: 'MP - Primo' })
    expect(r.cargo).toBeUndefined()
    // Con su fecha iría en la 6; el banco va en la 7.
    expect(r.correccion).toMatchObject({ inicio: '2026-06-05', meses: 12, billing_offset: 0 })
  })

  it('a más de 45 días es otra compra', () => {
    const [r] = planear([delBanco], [], [manual({ id: 'mio', name: 'MP - Primo', start_date: '2026-08-01' })], ciclo(6, 26), '2026-12-06')
    expect(r.accion).toBe('crear')
  })

  it('el banco lista el plan ya bonificado y el usuario capturó lo que pagó: se compara con el renglón', () => {
    const lineas: LineaEstado[] = [{ fecha: '2026-11-15', descripcion: 'PAYPAL *TIENDA A 12 MSI', monto: 9000, naturaleza: 'compra_msi' }]
    const plan: PlanEstado = { descripcion: 'PAYPAL *TIENDA', fecha_compra: '2026-11-15', monto_original: 6000, meses: 12, mensualidad: 500, mensualidad_actual: 1, saldo_tras_corte: 3700, linea_compra: 0 }
    const mio = manual({ id: 'mio', name: 'Regalo primo', total_amount: 9000, monthly_amount: 750, start_date: '2026-11-13' })
    const [r] = planear([plan], lineas, [mio], ciclo(18, 10), '2026-11-18')
    expect(r).toMatchObject({ accion: 'ligar', installment_id: 'mio', nombre: 'Regalo primo' })
    // 500 cobrados + 3700 que faltan; 3700 / 500 = 7.4 → 8 mensualidades más.
    expect(r.correccion).toEqual({ total: 4200, mensual: 500, meses: 9, inicio: '2026-11-15', billing_offset: 0 })
    // El plan no tenía cargo: la compra de la lista lo es.
    expect(r.cargo).toMatchObject({ origen: 'linea', linea: 0, monto: 9000 })
    // Si ya lo tuviera, la compra contaría dos veces.
    expect(planear([plan], lineas, [{ ...mio, tiene_cargo: true }], ciclo(18, 10), '2026-11-18')[0].cargo).toBeUndefined()
  })

  it('la compra estaba capturada como gasto Y como plan: el gasto se vuelve el cargo', () => {
    const lineas: LineaEstado[] = [{ fecha: '2026-11-22', descripcion: 'HOSPEDAJE', monto: 3000, naturaleza: 'compra_msi' }]
    const plan: PlanEstado = { descripcion: 'HOSPEDAJE', fecha_compra: '2026-11-21', monto_original: 3000, meses: 3, mensualidad: 1000, mensualidad_actual: 1, saldo_tras_corte: 2000, linea_compra: 0 }
    const [r] = planear([plan], lineas, [manual({ id: 'mio', name: 'Viaje', total_amount: 3000, monthly_amount: 1000, months_total: 3, start_date: '2026-11-21' })], ciclo(2, null, 34), '2026-12-02', [
      { id: 'gasto', date: '2026-11-22', amount: 3000, description: 'Hospedaje', type: 'transaction', external_id: null },
    ])
    expect(r).toMatchObject({ accion: 'ligar', cargo: { origen: 'fila', fila_id: 'gasto' } })
  })

  it('dos compras del mismo monto no se mezclan: cada una con la de su fecha', () => {
    const otra = { ...delBanco, fecha_compra: '2026-07-08', mensualidad_actual: 6, saldo_tras_corte: 2400.18 }
    const mios = [manual({ id: 'jul', name: 'Julio', start_date: '2026-07-10' }), manual({ id: 'jun', name: 'Junio', start_date: '2026-06-06' })]
    expect(planear([delBanco, otra], [], mios, ciclo(6, 26), '2026-12-06').map((r) => r.installment_id)).toEqual(['jun', 'jul'])
    // Con un solo plan capturado, la otra compra se crea.
    expect(planear([delBanco, otra], [], [mios[0]], ciclo(6, 26), '2026-12-06').map((r) => r.accion)).toEqual(['crear', 'ligar'])
  })

  it('dos compras idénticas el mismo día tienen llaves distintas', () => {
    const [a, b] = planear([delBanco, delBanco], [], [], ciclo(6, 26), '2026-12-06')
    expect(b.clave).toBe(`${a.clave}:1`)
    expect(planear([delBanco, delBanco], [], [manual({ id: 'uno', name: 'x', clave: a.clave })], ciclo(6, 26), '2026-12-06').map((r) => r.accion)).toEqual(['ligar', 'crear'])
  })

  it('un plan ya importado de otra compra no se confunde con una nueva parecida', () => {
    const [r] = planear([{ ...delBanco, fecha_compra: '2026-06-20', mensualidad_actual: 6, saldo_tras_corte: 2400.18 }], [], [manual({ id: 'otro', name: 'MERCADO PAGO', total_amount: 4800.36, monthly_amount: 400.03, start_date: '2026-06-05', clave: 'msi:otra' })], ciclo(6, 26), '2026-12-06')
    expect(r.accion).toBe('crear')
  })
})

describe('cifras del banco', () => {
  const p = (o: Partial<PlanEstado>): PlanEstado => ({ descripcion: 'X', fecha_compra: '2026-11-15', monto_original: 6000, meses: 12, mensualidad: 500, mensualidad_actual: 1, saldo_tras_corte: 5500, ...o })

  it('sin bonificación, el plan es el que imprime el banco', () => {
    expect(cifrasDelBanco(p({}))).toEqual({ total: 6000, meses: 12, bonificado: 0, de_mas: 0 })
    // La última mensualidad absorbe el redondeo.
    expect(cifrasDelBanco(p({ monto_original: 100, meses: 3, mensualidad: 33.34, mensualidad_actual: 3, saldo_tras_corte: 0 }))).toMatchObject({ total: 100, meses: 3, bonificado: 0 })
  })

  it('con bonificación al capital, el total es lo cobrado más lo que falta', () => {
    expect(cifrasDelBanco(p({ saldo_tras_corte: 3700 }))).toEqual({ total: 4200, meses: 9, bonificado: 1800, de_mas: 0 })
    // Exacto en mensualidades: no agrega una de más.
    expect(cifrasDelBanco(p({ saldo_tras_corte: 3500 }))).toMatchObject({ total: 4000, meses: 8 })
    // Liquidado antes de tiempo.
    expect(cifrasDelBanco(p({ mensualidad_actual: 4, saldo_tras_corte: 0 }))).toMatchObject({ total: 2000, meses: 4 })
  })

  it('si falta más de lo esperado no se inventa nada: se avisa', () => {
    expect(cifrasDelBanco(p({ mensualidad_actual: 3 }))).toEqual({ total: 6000, meses: 12, bonificado: 0, de_mas: 1000 })
    const [r] = planear([p({ mensualidad_actual: 3 })], [], [], ciclo(18, 10), '2026-11-18')
    expect(r.avisos.join(' ')).toMatch(/revisa mensualidad_actual/)
  })
})
