import { describe, expect, it } from 'vitest'
import {
  agruparPorComercio,
  claveComercio,
  emparejarPropios,
  faltaIdentificar,
  historialDeCategorias,
  nombreComercio,
  sugerirCategoria,
  type MovimientoDominio,
} from './comercios'

const CUENTAS = new Map([
  ['deb', { id: 'deb', name: 'Débito', type: 'debit' }],
  ['aho', { id: 'aho', name: 'Ahorro', type: 'debit' }],
  ['tar', { id: 'tar', name: 'Tarjeta', type: 'credit' }],
  ['tar2', { id: 'tar2', name: 'Otra tarjeta', type: 'credit' }],
])
let n = 0
const mov = (account_id: string, amount: number, date: string, description: string | null = null, extra: Partial<MovimientoDominio> = {}): MovimientoDominio => ({
  id: `m${++n}`, account_id, amount, date, description, type: 'transaction', category_id: null, transfer_id: null, ...extra,
})
const cat = (id: string, name: string, kind = 'variable') => ({ id, name, kind })
const BASE = [cat('com', 'Comida'), cat('tra', 'Transporte'), cat('sal', 'Salud'), cat('sus', 'Suscripciones', 'fixed'), cat('soc', 'Social'), cat('suel', 'Salario', 'income')]

describe('reconocer el comercio', () => {
  it('quita la pasarela, la tarjeta digital y los números de sucursal', () => {
    expect(claveComercio('MERPAGO*LA ESQUINA')).toBe('la esquina')
    expect(claveComercio('PAYPAL *TIENDA FELIZ ; Tarjeta Digital')).toBe('tienda feliz')
    expect(claveComercio('FERRETERIA CENTRO 12345')).toBe('ferreteria centro')
    expect(nombreComercio('MERPAGO*LA ESQUINA')).toBe('La esquina')
  })
  it('si sólo está la pasarela, ésa es el nombre', () => {
    expect(claveComercio('MERCADO PAGO')).toBe('mercado pago')
    expect(claveComercio('PAY PAL ; Tarjeta Digital')).toBe('pay pal')
  })
  it('junta las formas en que el banco escribe la misma marca', () => {
    for (const d of ['UBR* PENDING.UBER.COM', 'UBER', 'UBER TRIP HELP.UBER.COM']) expect(claveComercio(d)).toBe('uber')
    for (const d of ['UBER EATS PENDING', 'UBER * EATS PENDING']) expect(claveComercio(d)).toBe('uber eats')
    for (const d of ['OXXO SAN JUAN', 'OXXOCENTRO QRO']) expect(claveComercio(d)).toBe('oxxo')
  })
  it('sin descripción no hay comercio', () => {
    expect(claveComercio(null)).toBe('')
    expect(claveComercio('  ')).toBe('')
    expect(nombreComercio(null)).toBe('Sin descripción')
  })
})

describe('sugerir la categoría', () => {
  const de = (d: string, categorias = BASE) => sugerirCategoria(d, { categorias })
  it('lo específico gana: Uber Eats no es Transporte y Oxxo Gas no es Comida', () => {
    expect(de('UBER EATS PENDING')?.categoryId).toBe('com')
    expect(de('UBR* PENDING.UBER.COM')?.categoryId).toBe('tra')
    expect(de('OXXO GAS NORTE')?.categoryId).toBe('tra')
    expect(de('OXXO NORTE')?.categoryId).toBe('com')
    expect(de('F AHORRO CENTRO')?.categoryId).toBe('sal')
  })
  it('usa Restaurantes si existe; si no, Comida', () => {
    expect(de('TAQUERIA EL PASO')).toMatchObject({ categoryId: 'com', nombre: 'Comida' })
    expect(de('TAQUERIA EL PASO', [...BASE, cat('res', 'restaurantes')])).toMatchObject({ categoryId: 'res', por: 'diccionario' })
  })
  it('sin una categoría que le quede, dice cuál crear en vez de adivinar', () => {
    expect(de('HOTEL LAS FLORES')).toEqual({ categoryId: null, nombre: 'Viajes', por: 'diccionario' })
    expect(de('Intereses del periodo')).toEqual({ categoryId: null, nombre: 'Intereses y comisiones', por: 'diccionario' })
    expect(de('IVA de intereses')?.nombre).toBe('Intereses y comisiones')
  })
  it('no adivina por pedazos de palabra', () => {
    expect(de('BARBERIA NORTE')).toBeNull()
    expect(de('GASTON Y ASOCIADOS')).toBeNull()
    expect(de('SUPERIOR CREDITOS')).toBeNull()
    expect(de('Coca')).toBeNull()
  })
  it('lo que tú elegiste gana: primero la regla, luego la costumbre', () => {
    const historial = historialDeCategorias([
      { description: 'OXXO NORTE', category_id: 'soc' },
      { description: 'OXXO SUR', category_id: 'soc' },
      { description: 'OXXO SUR', category_id: 'com' },
    ])
    expect(sugerirCategoria('OXXO ESTE', { categorias: BASE, historial })).toMatchObject({ categoryId: 'soc', por: 'historial' })
    expect(sugerirCategoria('OXXO ESTE', { categorias: BASE, historial, reglas: new Map([['oxxo', 'sal']]) })).toMatchObject({ categoryId: 'sal', por: 'regla' })
  })
  it('una regla de una categoría borrada se ignora; un historial dividido, también', () => {
    expect(sugerirCategoria('OXXO', { categorias: BASE, reglas: new Map([['oxxo', 'ya-no']]) })).toMatchObject({ categoryId: 'com', por: 'diccionario' })
    expect(historialDeCategorias([{ description: 'X Y', category_id: 'a' }, { description: 'X Y', category_id: 'b' }]).size).toBe(0)
  })
})

describe('lo que falta identificar', () => {
  it('compras, gastos, depósitos y compras a meses; no pagos, ajustes ni lo ya clasificado', () => {
    const f = (m: MovimientoDominio) => faltaIdentificar(m, CUENTAS.get(m.account_id))
    expect(f(mov('tar', 200, '2026-11-01'))).toBe(true)
    expect(f(mov('deb', -200, '2026-11-01'))).toBe(true)
    expect(f(mov('deb', 200, '2026-11-01'))).toBe(true)
    expect(f(mov('tar', 1200, '2026-11-01', 'TV', { type: 'installment' }))).toBe(true)
    expect(f(mov('tar', -200, '2026-11-01'))).toBe(false)
    expect(f(mov('deb', -200, '2026-11-01', null, { type: 'transfer', transfer_id: 't' }))).toBe(false)
    expect(f(mov('deb', -200, '2026-11-01', null, { type: 'adjustment' }))).toBe(false)
    expect(f(mov('tar', 200, '2026-11-01', null, { category_id: 'com' }))).toBe(false)
  })
  it('agrupa por comercio y sentido, y ordena por lo que más pesa', () => {
    const g = agruparPorComercio(
      [
        mov('tar', 30, '2026-11-01', 'OXXO SUR'), mov('deb', -45.5, '2026-11-03', 'OXXO NORTE'),
        mov('tar', 900, '2026-11-02', 'HOTEL LAS FLORES'), mov('deb', 500, '2026-11-02', 'SPEI RECIBIDO'),
        mov('deb', -10, '2026-11-02'), mov('deb', -10, '2026-11-02'),
      ],
      CUENTAS,
    )
    expect(g.map((x) => [x.nombre, x.movs.length, x.total])).toEqual([
      ['Hotel las flores', 1, 900], ['Spei recibido', 1, 500], ['Oxxo', 2, 75.5], ['Sin descripción', 1, 10], ['Sin descripción', 1, 10],
    ])
    expect(g[2].movs[0].date).toBe('2026-11-03')
    expect(new Set(g.map((x) => x.id)).size).toBe(5)
  })
})

describe('dinero que sólo cambió de cuenta', () => {
  it('une el pago que salió de débito con el que entró a la tarjeta', () => {
    const s = mov('deb', -1200, '2026-11-13', 'PAGO TDC')
    const e = mov('tar', -1200, '2026-11-14', 'PAGO POR TRANSFERENCIA')
    expect(emparejarPropios([s, e, mov('deb', -1200.01, '2026-11-13')], CUENTAS)).toEqual([{ salida: s, entrada: e, tipo: 'pago-tarjeta', dias: 1, dudoso: false }])
  })
  it('une traspasos y retiros de la tarjeta a una cuenta', () => {
    const tipos = emparejarPropios(
      [mov('deb', -500, '2026-11-01'), mov('aho', 500, '2026-11-02'), mov('tar', 700, '2026-11-05'), mov('aho', 700, '2026-11-05')],
      CUENTAS,
    ).map((p) => p.tipo)
    expect(tipos.sort()).toEqual(['disposicion', 'traspaso'])
  })
  it('uno a uno, gana el más cercano, y avisa si había otra opción', () => {
    const s1 = mov('deb', -800, '2026-11-10')
    const s2 = mov('deb', -800, '2026-11-12')
    const e = mov('tar', -800, '2026-11-12')
    const r = emparejarPropios([s1, s2, e], CUENTAS)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ salida: s2, dudoso: true })
  })
  it('no une lo lejano, lo ya clasificado, lo de la misma cuenta ni una compra con el pago de otra tarjeta', () => {
    expect(emparejarPropios([mov('deb', -800, '2026-11-01'), mov('tar', -800, '2026-11-08')], CUENTAS)).toEqual([])
    expect(emparejarPropios([mov('deb', -800, '2026-11-01', 'Renta', { category_id: 'x' }), mov('tar', -800, '2026-11-01')], CUENTAS)).toEqual([])
    expect(emparejarPropios([mov('deb', -800, '2026-11-01'), mov('deb', 800, '2026-11-01')], CUENTAS)).toEqual([])
    expect(emparejarPropios([mov('tar', 800, '2026-11-01'), mov('tar2', -800, '2026-11-01')], CUENTAS)).toEqual([])
    expect(emparejarPropios([mov('tar', 800, '2026-11-01'), mov('aho', 800, '2026-11-04')], CUENTAS)).toEqual([])
  })
})
