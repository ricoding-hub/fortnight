import { describe, expect, it } from 'vitest'
import { entradaGastos, resumenDeGastos, textoGastos } from './herramientas/gastos'
import { clasificarMovimientos, entradaClasificar, listarPorIdentificar } from './herramientas/identificar'

type Fila = Record<string, unknown>
const ID = (n: number) => `0d0d0d0d-0000-4000-8000-${String(n).padStart(12, '0')}`

/** PostgREST en miniatura: filtra, ordena por nada y escribe en memoria. */
function base(tablas: Record<string, Fila[]>, o: { sinTabla?: string[]; rpc?: (n: string, a: Fila) => { data: unknown; error: unknown } } = {}) {
  const escrituras: { tabla: string; op: string; valor: unknown; ids: unknown[] }[] = []
  const cliente = {
    rpc: async (n: string, a: Fila) => o.rpc?.(n, a) ?? { data: 'x', error: null },
    from(tabla: string) {
      const filtros: ((f: Fila) => boolean)[] = []
      let op: string | null = null
      let valor: unknown = null
      let uno = false
      let rango: [number, number] | null = null
      const resolver = () => {
        if (o.sinTabla?.includes(tabla)) return { data: null, error: { code: 'PGRST205', message: '' } }
        if (op === 'insert' || op === 'upsert') {
          const filas = (Array.isArray(valor) ? valor : [valor]).map((v, i) => ({ id: `nueva-${tablas[tabla].length + i + 1}`, ...(v as Fila) }))
          tablas[tabla].push(...filas)
          escrituras.push({ tabla, op, valor, ids: [] })
          return { data: uno ? filas[0] : filas, error: null }
        }
        let filas = (tablas[tabla] ?? []).filter((f) => filtros.every((x) => x(f)))
        if (op === 'update') {
          filas.forEach((f) => Object.assign(f, valor))
          escrituras.push({ tabla, op, valor, ids: filas.map((f) => f.id) })
        }
        if (rango) filas = filas.slice(rango[0], rango[1] + 1)
        return { data: filas, error: null }
      }
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        // Sólo la usa el reporte: los cargos a meses se piden sin límite de fecha.
        or: (c: string) => {
          const desde = /date\.gte\.(\d{4}-\d{2}-\d{2})/.exec(c)?.[1] ?? ''
          filtros.push((f) => String(f.date) >= desde || f.type === 'installment')
          return q
        },
        neq: (c: string, v: unknown) => (filtros.push((f) => f[c] !== v), q),
        gte: (c: string, v: string) => (filtros.push((f) => String(f[c]) >= v), q),
        lte: (c: string, v: string) => (filtros.push((f) => String(f[c]) <= v), q),
        in: (c: string, v: unknown[]) => (filtros.push((f) => v.includes(f[c])), q),
        range: (a: number, b: number) => ((rango = [a, b]), q),
        insert: (v: unknown) => ((op = 'insert'), (valor = v), q),
        upsert: (v: unknown) => ((op = 'upsert'), (valor = v), q),
        update: (v: unknown) => ((op = 'update'), (valor = v), q),
        single: () => ((uno = true), q),
        then: (ok: (v: unknown) => void) => Promise.resolve(resolver()).then(ok),
      }
      return q
    },
  }
  return { sb: cliente as never, tablas, escrituras }
}

const mov = (n: number, account_id: string, amount: number, description: string | null, extra: Fila = {}): Fila => ({
  id: ID(n), account_id, amount, description, date: '2026-12-01', type: 'transaction', category_id: null, transfer_id: null, ...extra,
})
const datos = () => ({
  accounts: [{ id: 'deb', name: 'Débito', type: 'debit' }, { id: 'tar', name: 'Tarjeta', type: 'credit' }],
  categories: [{ id: 'com', name: 'Comida', kind: 'variable' }, { id: 'suel', name: 'Salario', kind: 'income' }],
  comercio_reglas: [] as Fila[],
  transactions: [
    mov(1, 'tar', 30, 'OXXO SUR'), mov(2, 'tar', 45, 'OXXO NORTE'), mov(3, 'tar', 900, 'HOTEL LAS FLORES'),
    mov(4, 'deb', -1200, 'PAGO TDC'), mov(5, 'tar', -1200, 'SU PAGO'),
    mov(6, 'tar', 80, 'Ya', { category_id: 'com' }), mov(7, 'deb', -10, null, { type: 'transfer', transfer_id: 't' }),
  ],
})
const clas = (x: unknown) => entradaClasificar.parse(x)

describe('listar_por_identificar', () => {
  it('agrupa por comercio, sugiere y separa lo que sólo cambió de cuenta', async () => {
    const r = await listarPorIdentificar(base(datos()).sb, '2026-12-23', {})
    expect(r).toMatchObject({ faltan: 4, identificados: 1 })
    expect(r.grupos.map((g) => [g.comercio, g.movimientos, g.sugerencia])).toEqual([
      ['Hotel las flores', 1, { categoria: 'Viajes', existe: false, por: 'diccionario' }],
      ['Oxxo', 2, { categoria: 'Comida', existe: true, por: 'diccionario' }],
    ])
    expect(r.entre_cuentas).toEqual([expect.objectContaining({ salida: ID(4), entrada: ID(5), de: 'Débito', a: 'Tarjeta', monto: 1200, dudoso: false })])
  })
  it('lo que fue todo de otra persona no es un gasto por identificar', async () => {
    const enlace = (transaction_id: string, amount: number) => ({ id: 'e', transaction_id, expense_id: null, loan_id: 'l', loan_payment_id: null, settlement_id: null, loans: { name: 'Ana', amount } })
    const todo = await listarPorIdentificar(base({ ...datos(), movimiento_enlaces: [enlace(ID(3), 900)] } as never).sb, '2026-12-23', {})
    expect(todo.grupos.map((g) => g.comercio)).toEqual(['Oxxo'])
    const mitad = await listarPorIdentificar(base({ ...datos(), movimiento_enlaces: [enlace(ID(3), 450)] } as never).sb, '2026-12-23', {})
    expect(mitad.grupos.map((g) => g.comercio)).toContain('Hotel las flores')
  })
  it('funciona sin las migraciones 048 y 049', async () => {
    const r = await listarPorIdentificar(base(datos(), { sinTabla: ['comercio_reglas', 'movimiento_enlaces'] }).sb, '2026-12-23', {})
    expect(r.grupos).toHaveLength(2)
  })
})

describe('clasificar_movimientos', () => {
  it('pone la categoría, recuerda el comercio una vez y no toca nada más', async () => {
    const b = base(datos())
    const r = await clasificarMovimientos(b.sb, 'u-1', clas({ asignaciones: [{ movimiento_ids: [ID(1), ID(2)], categoria: 'comida', recordar: 'true' }] }))
    expect(r).toEqual({ clasificados: 2, unidos: 0, categorias_creadas: [], reglas_guardadas: 1, no_encontrados: [] })
    expect(b.escrituras.find((x) => x.tabla === 'transactions')?.valor).toEqual({ category_id: 'com' })
    expect(b.tablas.comercio_reglas).toEqual([expect.objectContaining({ user_id: 'u-1', comercio: 'oxxo', category_id: 'com' })])
  })
  it('una categoría que no existe no se crea sin permiso, y no escribe nada', async () => {
    const b = base(datos())
    const pedido = { asignaciones: [{ movimiento_ids: [ID(1)], categoria: 'Comida' }, { movimiento_ids: [ID(3)], categoria: 'Viajes' }] }
    await expect(clasificarMovimientos(b.sb, 'u-1', clas(pedido))).rejects.toThrow(/No existe: Viajes/)
    expect(b.escrituras).toEqual([])
    const r = await clasificarMovimientos(b.sb, 'u-1', clas({ ...pedido, crear_categorias: true }))
    expect(r).toMatchObject({ clasificados: 2, categorias_creadas: ['Viajes'] })
    // Una sugerida nace completa, como si se creara en la app.
    expect(b.escrituras.find((x) => x.tabla === 'categories')?.valor).toMatchObject({ name: 'Viajes', icon: 'viaje', kind: 'variable' })
  })
  it('no toca transferencias ni ids ajenos, y lo dice', async () => {
    const r = await clasificarMovimientos(base(datos()).sb, 'u-1', clas({ asignaciones: [{ movimiento_ids: [ID(7), ID(99)], categoria: 'Comida' }] }))
    expect(r).toMatchObject({ clasificados: 0, no_encontrados: [ID(7), ID(99)] })
  })
  it('rechaza un movimiento en dos asignaciones y un pedido vacío', async () => {
    const b = base(datos())
    await expect(clasificarMovimientos(b.sb, 'u-1', clas({ asignaciones: [{ movimiento_ids: [ID(1)], categoria: 'Comida' }, { movimiento_ids: [ID(1)], categoria: null }] }))).rejects.toThrow(/dos asignaciones/)
    await expect(clasificarMovimientos(b.sb, 'u-1', clas({}))).rejects.toThrow(/al menos/)
    expect(b.escrituras).toEqual([])
  })
  it('une pares y explica cuando uno no se puede', async () => {
    const vistos: unknown[] = []
    const b = base(datos(), { rpc: (n, a) => (vistos.push([n, a]), { data: 'id', error: null }) })
    expect(await clasificarMovimientos(b.sb, 'u-1', clas({ unir: [{ salida: ID(4), entrada: ID(5) }] }))).toMatchObject({ unidos: 1 })
    expect(vistos).toEqual([['unir_transferencia', { p_salida: ID(4), p_entrada: ID(5) }]])
    const mal = base(datos(), { rpc: () => ({ data: null, error: { code: '22023', message: 'transferencia_invalida' } }) })
    await expect(clasificarMovimientos(mal.sb, 'u-1', clas({ unir: [{ salida: ID(4), entrada: ID(3) }] }))).rejects.toThrow(/mismo monto/)
  })
})

describe('resumen_de_gastos', () => {
  const tablas = () => ({
    ...datos(),
    accounts: [{ id: 'deb', name: 'Débito', type: 'debit' }, { id: 'tar', name: 'Tarjeta', type: 'credit', cut_day: 5, payment_due_day: 25, payment_grace_days: null }],
    installments: [{ id: 'p1', name: 'Tele', account_id: 'tar', total_amount: 3000, monthly_amount: 1000, months_total: 3, months_paid: 0, start_date: '2026-10-10', created_at: '2026-10-10T18:00:00Z', month_status: { _v: 2 }, billing_offset: 0, category_id: null }],
    movimiento_enlaces: [{ id: 'e', transaction_id: ID(3), expense_id: null, loan_id: 'l', loan_payment_id: null, settlement_id: null, loans: { name: 'Ana', amount: 400 } }],
    transactions: [...datos().transactions, mov(8, 'deb', -650, null, { type: 'adjustment' }), mov(9, 'tar', 70, 'OXXO', { date: '2026-11-02', category_id: 'com' })],
  })
  const pedir = (x: unknown, t = tablas()) => resumenDeGastos(base(t as never).sb, '2026-12-23', entradaGastos.parse(x))

  it('el mes en curso: lo que toca, sin pagos ni ajustes, y la mensualidad del corte', async () => {
    const r = await pedir({})
    // 30 + 45 + (900 − 400) + 80 + 1,000 de la tele.
    expect(r).toMatchObject({ desde: '2026-12-01', hasta: '2026-12-31', cifra: 'me_toca', total: 1655 })
    expect(r.por_categoria.reduce((s, c) => s + c.total, 0)).toBe(r.total)
    expect(r.por_mes.at(-1)).toEqual({ mes: '2026-12', total: 1655 })
    expect(r.por_mes.at(-2)).toEqual({ mes: '2026-11', total: 1070 })
    expect(r.promedio_mensual).toBe(1070)
    expect(r.sin_detalle).toEqual([{ cuenta: 'Débito', monto: 650, movimientos_con_detalle: 2 }])
    expect(textoGastos(r)).toMatch(/Te toca \$1,655\.00.*[\s\S]*Sin detalle, fuera del total: Débito/)
  })
  it('otro mes, lo pagado, una categoría y las compras a meses completas', async () => {
    expect((await pedir({ cifra: 'pague' })).total).toBe(2055)
    expect((await pedir({ mes: '2026-11', categoria: 'comida' })).total).toBe(70)
    expect((await pedir({ categoria: 'Sin categoría' })).por_categoria.map((c) => c.nombre)).toEqual(['Sin categoría'])
    expect((await pedir({ compras_a_meses: 'completa' })).total).toBe(655)
    expect((await pedir({ desde: '2026-10-01', hasta: '2026-10-31', compras_a_meses: 'completa' })).total).toBe(3000)
  })
  it('explica un pedido que no se puede', async () => {
    await expect(pedir({ mes: '2026-11', desde: '2026-10-01', hasta: '2026-10-31' })).rejects.toThrow(/no los dos/)
    await expect(pedir({ desde: '2026-10-01' })).rejects.toThrow(/juntos/)
    await expect(pedir({ mes: '2027-03' })).rejects.toThrow(/todavía no empieza/)
    await expect(pedir({ categoria: 'Nada' })).rejects.toThrow(/No existe la categoría/)
  })
})
