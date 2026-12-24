import { describe, expect, it } from 'vitest'
import type { FilaExistente } from '../../../src/dominio/conciliacion'
import type { PlanExistente } from '../../../src/dominio/msiImport'
import {
  armarOperaciones,
  armarPropuesta,
  entradaImportar,
  validarEntrada,
  type ContextoPropuesta,
  type CuentaImportar,
  type EntradaImportar,
  type Operaciones,
  type PlanImportacion,
  listarPropuestas,
} from './herramientas/estadoCuenta'
import { ErrorHerramienta } from './herramientas/escritura'

// Estados sintéticos con la FORMA de tres bancos reales (montos y comercios inventados).
const TARJETA = '0a0a0a0a-0000-4000-8000-000000000001'
const DEBITO = '0b0b0b0b-0000-4000-8000-000000000002'
const CATS: ContextoPropuesta['categorias'] = [
  { id: 'cat-comida', nombre: 'Comida', tipo: 'variable' },
  { id: 'cat-salario', nombre: 'Salario', tipo: 'ingreso' },
]
const tarjeta = (o: Partial<CuentaImportar> = {}): CuentaImportar => ({
  id: TARJETA,
  name: 'Tarjeta',
  type: 'credit',
  balance: 20000,
  cut_day: 4,
  payment_due_day: 23,
  payment_grace_days: null,
  ...o,
})
const fila = (id: string, date: string, amount: number, description: string | null, extra: Partial<FilaExistente> = {}): FilaExistente => ({
  id,
  date,
  amount,
  description,
  type: 'transaction',
  external_id: null,
  installment_id: null,
  transfer_id: null,
  ...extra,
})
const entrada = (o: Partial<EntradaImportar> & Pick<EntradaImportar, 'movimientos'>): EntradaImportar =>
  entradaImportar.parse({ cuenta_id: TARJETA, resumen: { fecha_corte: '2026-12-06', fecha_limite: '2026-12-26', saldo_total: 0 }, msi: [], ...o })

function contexto(o: Partial<ContextoPropuesta> = {}): ContextoPropuesta {
  return { cuenta: tarjeta(), existentes: [], despuesDelCorte: 0, observacion: null, planes: [], categorias: CATS, ...o }
}

/** Aplica las operaciones como lo haría la RPC (sólo lo que importa para reimportar). */
function aplicar(plan: PlanImportacion, ops: Operaciones, ctx: ContextoPropuesta): ContextoPropuesta {
  const filas = ctx.existentes.map((f) => {
    const l = ops.ligar.find((x) => x.id === f.id)
    return l && !f.external_id ? { ...f, external_id: l.clave } : f
  })
  const nuevas: FilaExistente[] = ops.insertar
    .filter((r) => r.cuenta === plan.cuenta.id)
    .map((r, k) => fila(`n${k}`, String(r.fecha), Number(r.monto), String(r.descripcion), { type: String(r.tipo), external_id: String(r.clave) }))
  const planes: PlanExistente[] = [
    ...ctx.planes.map((p) => {
      const l = ops.msi_ligar.find((x) => x.id === p.id)
      return l && !p.clave ? { ...p, clave: l.clave } : p
    }),
    ...ops.msi_crear.map((p, k) => ({
      id: `msi${k}`,
      name: String(p.nombre),
      total_amount: Number(p.total),
      monthly_amount: Number(p.mensual),
      months_total: Number(p.meses),
      start_date: String(p.inicio),
      billing_offset: Number(p.billing_offset),
      clave: String(p.clave),
    })),
  ]
  const insertado = nuevas.reduce((s, f) => s + f.amount, 0)
  const ajuste = plan.resumen!.saldo.ajuste
  let balance = ctx.cuenta.balance + insertado + ajuste
  let despues = ctx.despuesDelCorte
  if (ops.ajuste?.mantener_saldo_actual && ctx.observacion) {
    const comp = ctx.cuenta.balance - balance
    balance += comp
    despues += comp
  }
  return { ...ctx, cuenta: { ...ctx.cuenta, balance: Math.round(balance * 100) / 100 }, existentes: [...filas, ...nuevas], planes, despuesDelCorte: despues }
}

describe('estilo Santander: MSI sólo en la tabla, mensualidades en la lista, saldo fijado después del corte', () => {
  const e = entrada({
    resumen: { fecha_corte: '2026-12-06', fecha_limite: '2026-12-26', periodo_inicio: '2026-11-07', saldo_total: 14000, cargos_msi: 2000, saldo_msi: 14000 },
    movimientos: [
      { fecha: '2026-11-08', fecha_cargo: '2026-11-09', descripcion: 'CAFE CENTRAL ABC010203XY1', monto: 165, naturaleza: 'compra', categoria: 'comida' },
      { fecha: '2026-11-10', descripcion: 'TIENDA EN LINEA', monto: 389.4, naturaleza: 'compra' },
      { fecha: '2026-11-16', descripcion: 'PAGO POR TRANSFERENCIA', monto: 5000, naturaleza: 'pago' },
      { fecha: '2026-12-06', descripcion: 'SUPER EN LINEA', monto: 1000, naturaleza: 'msi_mensualidad' },
      { fecha: '2026-12-06', descripcion: 'MERCADO PAGO', monto: 1000, naturaleza: 'msi_mensualidad' },
    ],
    msi: [
      { descripcion: 'SUPER EN LINEA 12M S/INT', fecha_compra: '2026-06-05', monto_original: 12000, meses: 12, mensualidad: 1000, mensualidad_actual: 7, saldo_tras_corte: 5000 },
      { descripcion: 'MERCADO PAGO 12M S/INT', fecha_compra: '2026-11-20', monto_original: 12000, meses: 12, mensualidad: 1000, mensualidad_actual: 1, saldo_tras_corte: 11000 },
    ],
  })
  const ctx = contexto({
    existentes: [fila('cafe', '2026-11-08', 165, 'Café')],
    despuesDelCorte: 25,
    observacion: '2026-12-12',
  })
  const plan = armarPropuesta(e, ctx, 'p1', '2026-12-20T00:00:00Z')
  const s = plan.resumen!

  it('separa nuevos, lo que ya estaba y las mensualidades', () => {
    expect(s.conteo).toMatchObject({ renglones: 5, nuevos: 2, coinciden: 1, mensualidades_msi: 2, posibles_duplicados: 0 })
    expect(s.nuevos).toEqual([1, 2])
    expect(plan.renglones[0]).toMatchObject({ estado: 'coincide', fila_id: 'cafe', reclamar: true, categoria_id: 'cat-comida' })
  })

  it('crea los dos MSI con lo que el banco dice que se debe', () => {
    expect(s.msi.map((m) => [m.accion, m.cargo])).toEqual([
      ['crear', 6000],
      ['crear', 12000],
    ])
    expect(s.msi.flatMap((m) => m.avisos)).toEqual([])
  })

  it('el ajuste cuadra el corte y tu saldo de hoy no cambia (lo fijaste después del corte)', () => {
    // Al corte hoy: 20000 − 25 = 19975. Se agregan 389.40 − 5000 + 6000 + 12000.
    expect(s.saldo).toMatchObject({ actual: 20000, al_corte_en_fortnight: 19975, al_corte_banco: 14000, conserva_saldo_fijado: '2026-12-12', hoy_despues: 20000 })
    expect(s.saldo.ajuste).toBe(-19364.4)
  })

  it('sugiere el ciclo real del banco', () => {
    expect(s.ciclo_sugerido).toEqual({ cut_day: 6, payment_due_day: 26, payment_grace_days: null })
  })

  it('las operaciones: renglones, cargos de MSI, llave para lo que ya tenías, ajuste al corte', () => {
    const ops = armarOperaciones(plan, { propuesta_id: 'p1', corregir_ciclo: true, activar_estado_de_cuenta: true }, { filasContraparte: [] })
    expect(ops.insertar.map((r) => [r.tipo, r.monto])).toEqual([
      ['transaction', 389.4],
      ['transaction', -5000],
      ['installment', 6000],
      ['installment', 12000],
    ])
    expect(ops.ligar).toEqual([{ id: 'cafe', clave: plan.renglones[0].clave }])
    expect(ops.msi_crear).toHaveLength(2)
    expect(ops.estado).toMatchObject({ cut_date: '2026-12-06', due_date: '2026-12-26', statement_balance: 14000, msi_pending: 16000 })
    expect(ops.cuenta).toEqual({ track_statement: true, cut_day: 6, payment_due_day: 26, payment_grace_days: null })
    expect(ops.ajuste).toEqual({ corte: '2026-12-06', objetivo: 14000, mantener_saldo_actual: true })
  })

  it('reimportar el mismo estado: 0 nuevos, MSI ligados y sin ajuste', () => {
    const ops = armarOperaciones(plan, { propuesta_id: 'p1' }, { filasContraparte: [] })
    const despues = aplicar(plan, ops, ctx)
    const otra = armarPropuesta(e, despues, 'p2', '2026-12-21T00:00:00Z').resumen!
    expect(otra.conteo.nuevos).toBe(0)
    expect(otra.conteo.ya_importados + otra.conteo.coinciden).toBe(3)
    expect(otra.msi.map((m) => m.accion)).toEqual(['ligar', 'ligar'])
    expect(otra.saldo.ajuste).toBe(0)
    expect(otra.saldo.hoy_despues).toBe(20000)
  })
})

describe('estilo BBVA: compra a meses con otro monto, interés del resumen, pagos ya registrados', () => {
  const e = entrada({
    resumen: { fecha_corte: '2026-11-18', fecha_limite: '2026-12-10', saldo_total: 7000 },
    movimientos: [
      { fecha: '2026-10-27', descripcion: 'TIENDA DE JUEGOS', monto: 999, naturaleza: 'compra' },
      { fecha: '2026-11-11', descripcion: 'BMOVIL.PAGO TDC', monto: 3500, naturaleza: 'pago' },
      { fecha: '2026-11-13', descripcion: 'PAYPAL *TIENDA 1/2 ; TD ***9999', monto: 700, naturaleza: 'abono' },
      { fecha: '2026-11-15', descripcion: 'PAYPAL *TIENDA A 12 MSI ; TD ***9999', monto: 9000, naturaleza: 'compra_msi' },
      { fecha: '2026-11-17', descripcion: 'PENALIZACION POR PAGO TARDIO', monto: 450, naturaleza: 'comision' },
      { fecha: '2026-11-18', descripcion: '01 DE 12 PAYPAL *TIENDA ; TD ***9999', monto: 500, naturaleza: 'msi_mensualidad' },
      { fecha: '2026-11-18', descripcion: 'Intereses del periodo', monto: 612.35, naturaleza: 'interes' },
      { fecha: '2026-11-18', descripcion: 'IVA de intereses', monto: 97.98, naturaleza: 'iva' },
    ],
    msi: [
      { descripcion: 'PAYPAL *TIENDA ; TD ***9999', fecha_compra: '2026-11-15', monto_original: 6000, meses: 12, mensualidad: 500, mensualidad_actual: 1, saldo_tras_corte: 5500, linea_compra: 3 },
    ],
  })
  const ctx = contexto({
    cuenta: tarjeta({ cut_day: 9, payment_due_day: 20, balance: 9000 }),
    existentes: [fila('pago', '2026-11-11', -3500, 'Pago desde Débito', { type: 'transfer', transfer_id: 'x' })],
  })
  const plan = armarPropuesta(e, ctx, 'p1', 'v')
  const s = plan.resumen!

  it('el pago ya registrado como transferencia coincide; interés, IVA y comisión son nuevos', () => {
    expect(plan.renglones[1]).toMatchObject({ estado: 'coincide', fila_id: 'pago' })
    expect(plan.renglones.filter((r) => r.estado === 'nuevo').map((r) => r.naturaleza)).toEqual(['compra', 'abono', 'compra_msi', 'comision', 'interes', 'iva'])
  })

  it('la compra a meses se vuelve el cargo del plan y avisa que el monto es distinto', () => {
    expect(s.msi[0]).toMatchObject({ accion: 'crear', cargo: 9000 })
    expect(s.msi[0].avisos.join(' ')).toMatch(/no es el monto del plan/)
    const ops = armarOperaciones(plan, { propuesta_id: 'p1' }, { filasContraparte: [] })
    const compra = ops.insertar.find((r) => r.monto === 9000)!
    expect(compra).toMatchObject({ tipo: 'installment', msi: s.msi.length ? plan.msi[0].clave : '' })
    // No hay cargo calculado aparte: el renglón ES el cargo.
    expect(ops.insertar.filter((r) => r.tipo === 'installment')).toHaveLength(1)
  })

  it('sugiere corte 18 y pago 10 (la tarjeta tenía 9 y 20)', () => {
    expect(s.ciclo_sugerido).toEqual({ cut_day: 18, payment_due_day: 10, payment_grace_days: null })
  })

  it('excluir la compra a meses también deja fuera su plan', () => {
    const ops = armarOperaciones(plan, { propuesta_id: 'p1', excluir: [3] }, { filasContraparte: [] })
    expect(ops.msi_crear).toHaveLength(0)
    expect(ops.insertar.some((r) => r.monto === 9000)).toBe(false)
  })
})

describe('estilo Plata: renglones idénticos reales, transferencias propias y tarjetas adicionales', () => {
  const e = entrada({
    resumen: { fecha_corte: '2026-12-02', fecha_limite: '2027-01-05', saldo_total: 3000 },
    movimientos: [
      { fecha: '2026-11-06', descripcion: 'Transferencia entre cuentas propias', monto: 1950.75, naturaleza: 'transferencia_propia' },
      { fecha: '2026-11-24', descripcion: 'Bonificación', monto: 250, naturaleza: 'abono' },
      { fecha: '2026-11-24', descripcion: 'Bonificación', monto: 250, naturaleza: 'abono' },
      { fecha: '2026-11-27', descripcion: 'Transferencia internacional (26.00 USD)', monto: 512.8, naturaleza: 'cargo' },
      { fecha: '2026-11-22', descripcion: 'HOSPEDAJE * ABC', monto: 3000, naturaleza: 'compra_msi' },
    ],
    msi: [{ descripcion: 'HOSPEDAJE * ABC', fecha_compra: '2026-11-21', monto_original: 3000, meses: 3, mensualidad: 1000, mensualidad_actual: 1, saldo_tras_corte: 2000, linea_compra: 4 }],
  })
  const ctx = contexto({ cuenta: tarjeta({ cut_day: 5, payment_due_day: 3, balance: 5000 }) })
  const plan = armarPropuesta(e, ctx, 'p1', 'v')

  it('las dos bonificaciones iguales son dos renglones con llaves distintas', () => {
    const [a, b] = [plan.renglones[1], plan.renglones[2]]
    expect([a.estado, b.estado]).toEqual(['nuevo', 'nuevo'])
    expect(a.clave).not.toBe(b.clave)
  })

  it('pide la cuenta destino de las transferencias propias antes de aplicar', () => {
    expect(plan.resumen!.requiere.cuenta_transferencias).toBe(true)
    expect(() => armarOperaciones(plan, { propuesta_id: 'p1' }, { filasContraparte: [] })).toThrow(ErrorHerramienta)
  })

  it('con la cuenta destino: transferencia completa; si el depósito ya estaba capturado, se liga', () => {
    const destino = { id: DEBITO, name: 'Ahorro', type: 'debit' as const }
    const ops = armarOperaciones(plan, { propuesta_id: 'p1', cuenta_transferencias: DEBITO }, { cuentaTransferencias: destino, filasContraparte: [] })
    const par = ops.insertar.filter((r) => r.transfer === 't0')
    expect(par.map((r) => [r.cuenta, r.monto])).toEqual([
      [TARJETA, 1950.75],
      [DEBITO, 1950.75],
    ])
    const yaEstaba = { ...fila('dep', '2026-11-07', 1950.75, 'Traspaso'), account_id: DEBITO } as FilaExistente
    const ops2 = armarOperaciones(plan, { propuesta_id: 'p1', cuenta_transferencias: DEBITO }, { cuentaTransferencias: destino, filasContraparte: [yaEstaba] })
    expect(ops2.transferir).toEqual([{ id: 'dep', transfer: 't0' }])
    expect(ops2.insertar.filter((r) => r.transfer === 't0')).toHaveLength(1)
  })

  it('el corte el 2 con límite 34 días después se representa con días de gracia', () => {
    expect(plan.resumen!.ciclo_sugerido).toEqual({ cut_day: 2, payment_due_day: null, payment_grace_days: 34 })
  })
})

describe('validaciones y opciones', () => {
  it('rechaza MSI en débito, fechas futuras y linea_compra que no apunta a una compra a meses', () => {
    const base = entrada({ movimientos: [{ fecha: '2026-11-05', descripcion: 'X', monto: 10, naturaleza: 'compra' }] })
    expect(() => validarEntrada({ ...base, movimientos: [{ ...base.movimientos[0], naturaleza: 'msi_mensualidad' }] }, 'debit', '2026-12-19')).toThrow(/sólo existe en tarjetas/)
    expect(() => validarEntrada({ ...base, resumen: { ...base.resumen, fecha_corte: '2027-01-01' } }, 'credit', '2026-12-19')).toThrow(/futura/)
    expect(() =>
      validarEntrada(
        { ...base, msi: [{ descripcion: 'X', fecha_compra: '2026-11-01', monto_original: 10, meses: 3, mensualidad: 3.34, mensualidad_actual: 1, saldo_tras_corte: 6.66, linea_compra: 0 }] },
        'credit',
        '2026-12-19',
      ),
    ).toThrow(/compra_msi/)
  })

  it('un posible duplicado sólo se importa si el usuario lo pide', () => {
    const e = entrada({ resumen: { fecha_corte: '2026-12-06', saldo_total: 0 }, movimientos: [{ fecha: '2026-11-08', descripcion: 'RESTAURANTE', monto: 318.4, naturaleza: 'compra' }] })
    const plan = armarPropuesta(e, contexto({ existentes: [fila('r', '2026-11-09', 318, null)] }), 'p', 'v')
    expect(plan.resumen!.posibles_duplicados[0]).toMatchObject({ i: 0, parecido_a: { fecha: '2026-11-09', monto: 318 } })
    expect(armarOperaciones(plan, { propuesta_id: 'p', ajustar_saldo: false }, { filasContraparte: [] }).insertar).toHaveLength(0)
    expect(armarOperaciones(plan, { propuesta_id: 'p', ajustar_saldo: false, incluir_dudosos: [0] }, { filasContraparte: [] }).insertar).toHaveLength(1)
  })

  it('sin ajuste, no se manda ajuste; sin conservar, la RPC no compensa', () => {
    const e = entrada({ movimientos: [{ fecha: '2026-11-05', descripcion: 'X', monto: 10, naturaleza: 'compra' }] })
    const plan = armarPropuesta(e, contexto(), 'p', 'v')
    expect(armarOperaciones(plan, { propuesta_id: 'p', ajustar_saldo: false }, { filasContraparte: [] }).ajuste).toBeUndefined()
    expect(armarOperaciones(plan, { propuesta_id: 'p', conservar_saldo_actual: false }, { filasContraparte: [] }).ajuste?.mantener_saldo_actual).toBe(false)
  })

  it('un estado de débito no guarda cifras de tarjeta ni toca el ciclo', () => {
    const e = entradaImportar.parse({
      cuenta_id: DEBITO,
      resumen: { fecha_corte: '2026-11-30', saldo_total: 900 },
      movimientos: [{ fecha: '2026-11-10', descripcion: 'NOMINA', monto: 1000, naturaleza: 'deposito', categoria: 'Salario' }],
    })
    const plan = armarPropuesta(e, contexto({ cuenta: { id: DEBITO, name: 'Débito', type: 'debit', balance: 0 } }), 'p', 'v')
    expect(plan.renglones[0]).toMatchObject({ monto: 1000, categoria_id: 'cat-salario' })
    const ops = armarOperaciones(plan, { propuesta_id: 'p', activar_estado_de_cuenta: true, corregir_ciclo: true }, { filasContraparte: [] })
    expect(ops.estado).toBeUndefined()
    expect(ops.cuenta).toBeUndefined()
    expect(ops.ajuste).toMatchObject({ objetivo: 900 })
  })
})

describe('MSI que el usuario ya tenía capturado a mano', () => {
  // La compra se pagó en 9000; el banco la bonificó y lista el plan en 6000.
  const e = entrada({
    resumen: { fecha_corte: '2026-11-18', fecha_limite: '2026-12-10', saldo_total: 7000 },
    movimientos: [{ fecha: '2026-11-15', descripcion: 'PAYPAL *TIENDA A 12 MSI', monto: 9000, naturaleza: 'compra_msi' }],
    msi: [{ descripcion: 'PAYPAL *TIENDA', fecha_compra: '2026-11-15', monto_original: 6000, meses: 12, mensualidad: 500, mensualidad_actual: 1, saldo_tras_corte: 3700, linea_compra: 0 }],
  })
  const mio: PlanExistente = { id: 'mio', name: 'Regalo primo', total_amount: 9000, monthly_amount: 750, months_total: 12, start_date: '2026-11-13', clave: null, tiene_cargo: false }
  const ctx = contexto({ cuenta: tarjeta({ balance: 9000 }), planes: [mio] })
  const plan = armarPropuesta(e, ctx, 'p1', 'v')
  const s = plan.resumen!

  it('se liga, no se repite, y la propuesta dice los dos nombres', () => {
    expect(s.msi[0]).toMatchObject({ accion: 'ligar', nombre: 'Regalo primo', en_el_banco: 'PAYPAL *TIENDA', falta_tras_corte: 3700, correccion: { total: 4200, mensual: 500, meses: 9, inicio: '2026-11-15' } })
    expect(s.requiere.corregir_msi_sugerido).toBe(true)
  })

  it('la compra de la lista entra como cargo de TU plan', () => {
    expect(s.conteo.nuevos).toBe(1)
    const ops = armarOperaciones(plan, { propuesta_id: 'p1' }, { filasContraparte: [] })
    expect(ops.msi_crear).toEqual([])
    expect(ops.msi_ligar).toEqual([{ id: 'mio', clave: plan.msi[0].clave }])
    expect(ops.insertar).toEqual([expect.objectContaining({ monto: 9000, tipo: 'installment', msi: plan.msi[0].clave })])
    // Sin pedirlo, tus números no se tocan.
    expect(ops.msi_corregir).toEqual([])
  })

  it('con corregir_msi, el plan toma los números del banco', () => {
    const ops = armarOperaciones(plan, { propuesta_id: 'p1', corregir_msi: true }, { filasContraparte: [] })
    expect(ops.msi_corregir).toEqual([{ id: 'mio', total: 4200, mensual: 500, meses: 9, inicio: '2026-11-15', billing_offset: 0 }])
  })

  it('si tu plan ya tenía cargo, la compra no entra otra vez', () => {
    const p = armarPropuesta(e, { ...ctx, planes: [{ ...mio, tiene_cargo: true }] }, 'p1', 'v')
    expect(p.resumen!.conteo).toMatchObject({ nuevos: 0, coinciden: 1 })
    expect(armarOperaciones(p, { propuesta_id: 'p1' }, { filasContraparte: [] }).insertar).toEqual([])
  })

  it('reimportar después de corregir: 0 nuevos y nada que corregir', () => {
    const ops = armarOperaciones(plan, { propuesta_id: 'p1', corregir_msi: true }, { filasContraparte: [] })
    const despues = aplicar(plan, ops, ctx)
    const c = ops.msi_corregir[0]
    const corregido = { ...despues.planes[0], total_amount: c.total, monthly_amount: c.mensual, months_total: c.meses, start_date: c.inicio, tiene_cargo: true }
    const otra = armarPropuesta(e, { ...despues, planes: [corregido] }, 'p2', 'v').resumen!
    expect(otra.conteo.nuevos).toBe(0)
    expect(otra.msi[0]).toMatchObject({ accion: 'ligar', correccion: null })
    expect(otra.saldo.ajuste).toBe(0)
  })
})

describe('listar propuestas', () => {
  it('da el id para deshacer y marca las vencidas', async () => {
    const filas = [
      { id: 'a', estado: 'aplicada', creada_en: '2026-12-19', aplicada_en: '2026-12-19', vence_en: '2026-12-20', corte: '2026-12-06', nuevos: 16, accounts: { name: 'Tarjeta' } },
      { id: 'b', estado: 'pendiente', creada_en: '2026-12-01', aplicada_en: null, vence_en: '2026-12-02', corte: '2026-11-18', nuevos: null, accounts: null },
    ]
    const vistos: unknown[] = []
    const q = { select: () => q, order: () => q, eq: (...a: unknown[]) => (vistos.push(a), q), limit: async () => ({ data: filas, error: null }) }
    const r = await listarPropuestas({ from: () => q } as never, { cuenta_id: TARJETA }, new Date('2026-12-22'))
    expect(vistos).toEqual([['account_id', TARJETA]])
    expect(r.propuestas).toEqual([
      expect.objectContaining({ propuesta_id: 'a', cuenta: 'Tarjeta', corte: '2026-12-06', estado: 'aplicada', renglones_nuevos: 16 }),
      expect.objectContaining({ propuesta_id: 'b', cuenta: '', estado: 'vencida', renglones_nuevos: null }),
    ])
  })
})

describe('movimientos sueltos (parcial)', () => {
  const sueltos = [
    { fecha: '2026-12-10', descripcion: 'TAQUERIA EL PASO', monto: 240, naturaleza: 'compra' as const },
    { fecha: '2026-12-12', descripcion: 'TIENDA EN LINEA', monto: 900, naturaleza: 'compra_msi' as const },
  ]
  const e = entrada({ parcial: true, resumen: { fecha_corte: '2026-12-14' } as never, movimientos: sueltos })
  const ctx = contexto({ cuenta: tarjeta({ balance: 5000 }) })

  it('no inventa un estado de cuenta, ni ciclo, y conserva tu saldo', () => {
    const p = armarPropuesta(e, ctx, 'p1', 'v')
    expect(p.estado).toBeNull()
    expect(p.ciclo_sugerido).toBeNull()
    expect(p.resumen!.conteo.nuevos).toBe(2)
    expect(p.resumen!.saldo).toMatchObject({ actual: 5000, ajuste: -1140, hoy_despues: 5000 })
    const ops = armarOperaciones(p, { propuesta_id: 'p1' }, { filasContraparte: [] })
    expect(ops.estado).toBeUndefined()
    expect(ops.cuenta).toBeUndefined()
    // Aunque se pida: sin un corte real no hay ciclo que corregir.
    expect(armarOperaciones(p, { propuesta_id: 'p1', corregir_ciclo: true }, { filasContraparte: [] }).cuenta).toBeUndefined()
  })

  it('si la captura trae el saldo del banco, ése manda', () => {
    const conSaldo = entrada({ parcial: true, resumen: { fecha_corte: '2026-12-14', saldo_total: 6500 }, movimientos: sueltos })
    expect(armarPropuesta(conSaldo, ctx, 'p1', 'v').resumen!.saldo).toMatchObject({ ajuste: 360, hoy_despues: 6500 })
  })

  it('el estado que llega después no duplica nada, aunque el banco lo escriba distinto', () => {
    const p = armarPropuesta(e, ctx, 'p1', 'v')
    const despues = aplicar(p, armarOperaciones(p, { propuesta_id: 'p1' }, { filasContraparte: [] }), ctx)
    const estado = entrada({
      resumen: { fecha_corte: '2027-01-06', fecha_limite: '2027-01-26', periodo_inicio: '2026-12-07', saldo_total: 5300 },
      movimientos: [
        { fecha: '2026-12-10', fecha_cargo: '2026-12-11', descripcion: 'MERPAGO*TAQUERIA PASO', monto: 240, naturaleza: 'compra' },
        { fecha: '2026-12-12', descripcion: 'TIENDA EN LINEA A 3 MSI', monto: 900, naturaleza: 'compra_msi' },
        { fecha: '2026-12-20', descripcion: 'CAFE CENTRAL', monto: 60, naturaleza: 'compra' },
      ],
      msi: [{ descripcion: 'TIENDA EN LINEA', fecha_compra: '2026-12-12', monto_original: 900, meses: 3, mensualidad: 300, mensualidad_actual: 1, saldo_tras_corte: 600, linea_compra: 1 }],
    })
    const r = armarPropuesta(estado, despues, 'p2', 'v')
    expect(r.resumen!.conteo).toMatchObject({ nuevos: 1, coinciden: 2, posibles_duplicados: 0 })
    // La compra que entró suelta se vuelve el cargo del plan: no se cobra dos veces.
    const ops = armarOperaciones(r, { propuesta_id: 'p2' }, { filasContraparte: [] })
    expect(ops.adoptar).toHaveLength(1)
    expect(ops.insertar).toHaveLength(1)
  })

  it('un estado completo sigue exigiendo el saldo, y lo parcial no acepta MSI', () => {
    const sinSaldo = entrada({ resumen: { fecha_corte: '2026-12-06' } as never, movimientos: [] })
    expect(() => validarEntrada(sinSaldo, 'credit', '2026-12-20')).toThrow(/saldo_total/)
    const conMsi = { ...e, msi: [{ descripcion: 'X', fecha_compra: '2026-12-01', monto_original: 300, meses: 3, mensualidad: 100, mensualidad_actual: 1, saldo_tras_corte: 200 }] }
    expect(() => validarEntrada(conMsi, 'credit', '2026-12-20')).toThrow(/parcial/)
    expect(() => validarEntrada(e, 'credit', '2026-12-20')).not.toThrow()
  })
})

describe('tus reglas de comercios al importar', () => {
  const categorias = [...CATS, { id: 'cat-social', nombre: 'Social', tipo: 'variable' as const }]
  const e = entrada({
    movimientos: [
      { fecha: '2026-11-08', descripcion: 'OXXO NORTE', monto: 50, naturaleza: 'compra', categoria: 'Comida' },
      { fecha: '2026-11-09', descripcion: 'FERRETERIA CENTRO', monto: 80, naturaleza: 'compra' },
    ],
  })
  it('lo que elegiste gana sobre lo que supuso la IA, y dice cuántos quedan por identificar', () => {
    const p = armarPropuesta(e, contexto({ categorias, reglas: new Map([['oxxo', 'cat-social']]) }), 'p', 'v')
    expect(p.renglones.map((r) => r.categoria_id)).toEqual(['cat-social', null])
    expect(p.resumen!.categorias).toEqual({ por_regla: 1, sin_categoria: 1 })
  })
  it('sin regla queda la de la IA; una regla de una categoría que ya no existe no cuenta', () => {
    const p = armarPropuesta(e, contexto({ categorias, reglas: new Map([['oxxo', 'borrada']]) }), 'p', 'v')
    expect(p.renglones[0].categoria_id).toBe('cat-comida')
  })
})

describe('la otra mitad ya está en otra cuenta', () => {
  const OTRA = '0c0c0c0c-0000-4000-8000-000000000003'
  const suelto = (id: string, account_id: string, date: string, amount: number) => ({ ...fila(id, date, amount, 'SU PAGO'), account_id, category_id: null })
  // Un estado de débito con pagos a DOS tarjetas distintas y una compra.
  const e = entrada({
    resumen: { fecha_corte: '2026-11-30', saldo_total: 1000 },
    movimientos: [
      { fecha: '2026-11-13', descripcion: 'PAGO TARJETA UNO', monto: 1500, naturaleza: 'pago' },
      { fecha: '2026-11-15', descripcion: 'PAGO TARJETA DOS', monto: 700, naturaleza: 'pago' },
      { fecha: '2026-11-16', descripcion: 'PAGO OTRA TARJETA', monto: 333, naturaleza: 'pago' },
      { fecha: '2026-11-18', descripcion: 'FERRETERIA', monto: 80, naturaleza: 'cargo' },
    ],
  })
  const ctx = contexto({
    cuenta: { id: DEBITO, name: 'Débito', type: 'debit', balance: 5000 },
    otrasCuentas: [{ id: TARJETA, name: 'Tarjeta uno', type: 'credit' }, { id: OTRA, name: 'Tarjeta dos', type: 'credit' }],
    sueltos: [suelto('u', TARJETA, '2026-11-14', -1500), suelto('d', OTRA, '2026-11-15', -700)],
  })
  const plan = armarPropuesta(e, ctx, 'p1', 'v')

  it('encuentra cada pago en su tarjeta', () => {
    expect(plan.resumen!.entre_cuentas).toEqual([
      expect.objectContaining({ i: 0, cuenta: 'Tarjeta uno', monto: 1500, dudoso: false }),
      expect.objectContaining({ i: 1, cuenta: 'Tarjeta dos', monto: 700, dudoso: false }),
    ])
  })

  it('al confirmar los une; un pago sin tarjeta conocida tampoco cuenta como gasto', () => {
    const ops = armarOperaciones(plan, { propuesta_id: 'p1' }, { filasContraparte: [] })
    expect(ops.transferir).toEqual([{ id: 'u', transfer: 't0' }, { id: 'd', transfer: 't1' }])
    expect(ops.insertar.map((r) => [r.tipo, r.transfer ?? null])).toEqual([['transfer', 't0'], ['transfer', 't1'], ['transfer', 't2'], ['transaction', null]])
    // Sólo se escribe en la cuenta del estado: la otra mitad ya estaba.
    expect(new Set(ops.insertar.map((r) => r.cuenta))).toEqual(new Set([DEBITO]))
  })

  it('se puede no unir, y lo dudoso nunca se une solo', () => {
    expect(armarOperaciones(plan, { propuesta_id: 'p1', unir_entre_cuentas: false }, { filasContraparte: [] }).transferir).toEqual([])
    const dos = armarPropuesta(e, { ...ctx, sueltos: [...ctx.sueltos!, suelto('u2', OTRA, '2026-11-14', -1500)] }, 'p2', 'v')
    expect(dos.resumen!.entre_cuentas[0].dudoso).toBe(true)
    expect(armarOperaciones(dos, { propuesta_id: 'p2' }, { filasContraparte: [] }).transferir.map((t) => t.id)).toEqual(['d'])
  })

  it('un traspaso a una cuenta que ya está al día se registra sin moverla', () => {
    const t = entrada({ movimientos: [{ fecha: '2026-11-20', descripcion: 'A mi ahorro', monto: 400, naturaleza: 'transferencia_propia' }] })
    const p = armarPropuesta(t, contexto({ cuenta: { id: DEBITO, name: 'Débito', type: 'debit', balance: 5000 } }), 'p', 'v')
    expect(() => armarOperaciones(p, { propuesta_id: 'p' }, { filasContraparte: [] })).toThrow(/transferencias_sin_destino/)
    const ops = armarOperaciones(p, { propuesta_id: 'p', transferencias_sin_destino: true }, { filasContraparte: [] })
    expect(ops.insertar).toEqual([expect.objectContaining({ cuenta: DEBITO, monto: -400, tipo: 'transfer' })])
  })
})
