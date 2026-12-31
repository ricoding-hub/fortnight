import { describe, expect, it } from 'vitest'
import { leerEnlace, mencionaA, ordenarPersonas, parteReal, posibleDividido, yaCapturados, type YaCapturado } from './sugerencias'

describe('tu parte de un movimiento', () => {
  it('es el monto menos lo que otros te deben', () => {
    expect(parteReal(1000, [{ ref: 'g1', monto: 500 }])).toEqual({ deOtros: 500, mia: 500, cubierto: false })
    expect(parteReal(-1000, [])).toEqual({ deOtros: 0, mia: 1000, cubierto: false })
  })
  it('un cargo en dos grupos resta los dos, y el mismo gasto una sola vez', () => {
    expect(parteReal(900, [{ ref: 'g1', monto: 300 }, { ref: 'g2', monto: 200.1 }]).mia).toBe(399.9)
    expect(parteReal(900, [{ ref: 'g1', monto: 300 }, { ref: 'g1', monto: 300 }]).mia).toBe(600)
  })
  it('si todo es de otros está cubierto, y nunca baja de cero', () => {
    expect(parteReal(-500, [{ ref: 'l', monto: 500 }])).toEqual({ deOtros: 500, mia: 0, cubierto: true })
    expect(parteReal(500, [{ ref: 'l', monto: 800 }])).toEqual({ deOtros: 500, mia: 0, cubierto: true })
  })
})

describe('leer un enlace', () => {
  const nada = { expense_id: null, loan_id: null, loan_payment_id: null, settlement_id: null }
  it('de un gasto cuenta sólo las partes de los demás, con los montos de hoy', () => {
    const f = {
      ...nada, id: 'e', transaction_id: 't', expense_id: 'g',
      split_expenses: { description: 'Cena', group_id: 'gr', paid_by_member_id: 'yo', split_expense_shares: [{ member_id: 'yo', amount: '400' }, { member_id: 'a', amount: '300' }, { member_id: 'b', amount: 300.5 }] },
    }
    expect(leerEnlace(f)).toEqual({ id: 'e', transaction_id: 't', tipo: 'gasto', ref: 'g', monto: 600.5, nombre: 'Cena', grupo_id: 'gr', con: null })
  })
  it('con quién: la otra persona en una conexión, el grupo si son más', () => {
    const f = (miembros: { id: string; name: string; left_at?: string }[]) =>
      leerEnlace({
        ...nada, id: 'e', transaction_id: 't', expense_id: 'g',
        split_expenses: { description: 'Cena', group_id: 'gr', paid_by_member_id: 'yo', split_expense_shares: [], split_groups: { name: 'Viaje', split_members: miembros.map((m) => ({ left_at: null, ...m })) } },
      })?.con
    expect(f([{ id: 'yo', name: 'Yo' }, { id: 'a', name: 'Ana' }])).toBe('Ana')
    expect(f([{ id: 'yo', name: 'Yo' }, { id: 'a', name: 'Ana' }, { id: 'b', name: 'Beto' }])).toBe('Viaje')
    expect(f([{ id: 'yo', name: 'Yo' }, { id: 'a', name: 'Ana' }, { id: 'b', name: 'Beto', left_at: '2026-01-01' }])).toBe('Ana')
    expect(f([{ id: 'yo', name: 'Beto' }, { id: 'a', name: 'Yo' }])).toBe('Tu contacto')
  })
  it('préstamo, abono y liquidación', () => {
    expect(leerEnlace({ ...nada, id: 'e', transaction_id: 't', loan_id: 'l', loans: { name: 'Ana', amount: '750' } })).toMatchObject({ tipo: 'prestamo', monto: 750, nombre: 'Ana' })
    expect(leerEnlace({ ...nada, id: 'e', transaction_id: 't', loan_payment_id: 'p', loan_payments: { amount: 50, loans: { name: 'Ana' } } })).toMatchObject({ tipo: 'abono', monto: 50, nombre: 'Ana' })
    expect(leerEnlace({ ...nada, id: 'e', transaction_id: 't', settlement_id: 's', split_settlements: { amount: 80, group_id: 'gr' } })).toMatchObject({ tipo: 'liquidacion', monto: 80, grupo_id: 'gr' })
  })
  it('si ya no se ve el destino, no inventa un monto', () => {
    expect(leerEnlace({ ...nada, id: 'e', transaction_id: 't', expense_id: 'g', split_expenses: null })).toBeNull()
  })
})

describe('posible dividido', () => {
  const p = (description: string, amount: number, o = {}) => posibleDividido({ description, amount }, o)
  it('restaurantes, viajes y Uber desde el umbral', () => {
    expect(p('TAQUERIA EL PASO', 400)).toBe('tipo')
    expect(p('HOTEL LAS FLORES', 2000)).toBe('tipo')
    expect(p('UBR* PENDING.UBER.COM', 260)).toBe('tipo')
    expect(p('TAQUERIA EL PASO', 249.99)).toBeNull()
    expect(p('TAQUERIA EL PASO', 200, { umbral: 150 })).toBe('tipo')
  })
  it('una gasolinera o la farmacia no, aunque sean caras', () => {
    expect(p('GASOLINERA NORTE', 900)).toBeNull()
    expect(p('FARMACIA CENTRO', 900)).toBeNull()
  })
  it('lo que ya dividiste antes, siempre; y la categoría que tú pusiste cuenta', () => {
    expect(p('NEGOCIO RARO', 60, { antes: new Set(['negocio raro']) })).toBe('antes')
    expect(p('NEGOCIO RARO', 600)).toBeNull()
    expect(p('NEGOCIO RARO', 600, { categoria: 'Restaurantes' })).toBe('tipo')
  })
})

describe('ya estaba en Préstamos', () => {
  const c = (o: Partial<YaCapturado>): YaCapturado => ({ tipo: 'gasto', id: 'g', descripcion: 'Hotel Flores', con: 'Ana', total: 500, deOtros: 500, fecha: '2026-11-01', ...o })
  const m = { amount: 3000, date: '2026-11-02', description: 'HOTEL LAS FLORES' }
  it('lo encuentra aunque sólo hayas capturado lo que te deben', () => {
    expect(yaCapturados(m, [c({})])).toMatchObject([{ id: 'g', exacto: false }])
  })
  it('sin nombre parecido sólo vale el mismo monto', () => {
    expect(yaCapturados(m, [c({ descripcion: 'Finde' })])).toEqual([])
    expect(yaCapturados(m, [c({ descripcion: 'Finde', total: 3000, deOtros: 1500 })])).toMatchObject([{ exacto: true }])
  })
  it('no si no cabe en el cargo o es de otros días', () => {
    expect(yaCapturados(m, [c({ total: 3500, deOtros: 1750 })])).toEqual([])
    expect(yaCapturados(m, [c({ fecha: '2026-11-08' })])).toEqual([])
  })
  it('primero el que más se parece', () => {
    const r = yaCapturados(m, [c({ id: 'monto', descripcion: 'Otra cosa', total: 3000 }), c({ id: 'nombre' })])
    expect(r.map((x) => x.id)).toEqual(['nombre', 'monto'])
  })
})

describe('con quién', () => {
  it('primero con quien dividiste ese comercio, luego con quien más', () => {
    const h = [
      { persona: 'ana', descripcion: 'Taqueria el paso', fecha: '2026-10-01' },
      { persona: 'beto', descripcion: 'Cine', fecha: '2026-11-01' },
      { persona: 'beto', descripcion: 'Cena', fecha: '2026-11-02' },
    ]
    expect(ordenarPersonas('taqueria el paso', ['caro', 'beto', 'ana'], h)).toEqual(['ana', 'beto', 'caro'])
    expect(ordenarPersonas('otro', ['caro', 'ana', 'beto'], h)).toEqual(['beto', 'ana', 'caro'])
  })
  it('reconoce a la persona en la descripción por palabra completa', () => {
    expect(mencionaA('SPEI RECIBIDO ANA LOPEZ', 'Ana')).toBe(true)
    expect(mencionaA('SPEI RECIBIDO BANANAS SA', 'Ana')).toBe(false)
    expect(mencionaA(null, 'Ana')).toBe(false)
  })
})
