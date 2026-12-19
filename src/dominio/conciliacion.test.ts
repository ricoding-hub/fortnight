import { describe, expect, it } from 'vitest'
import {
  claveDeLinea,
  conciliar,
  montoConSigno,
  naturalezaValida,
  normalizarDescripcion,
  similitud,
  type FilaExistente,
  type LineaEstado,
} from './conciliacion'

// Datos sintéticos con la forma de los bancos reales (sin montos ni comercios reales).
const CUENTA = '11111111-1111-1111-1111-111111111111'
const linea = (fecha: string, descripcion: string, monto: number, naturaleza: LineaEstado['naturaleza'], fecha_cargo?: string): LineaEstado => ({
  fecha,
  fecha_cargo: fecha_cargo ?? null,
  descripcion,
  monto,
  naturaleza,
})
const fila = (id: string, date: string, amount: number, description: string | null = null, extra: Partial<FilaExistente> = {}): FilaExistente => ({
  id,
  date,
  amount,
  description,
  type: 'transaction',
  external_id: null,
  ...extra,
})

describe('signos por naturaleza', () => {
  it('en tarjeta las compras, intereses y disposiciones suben la deuda; pagos y abonos la bajan', () => {
    expect(montoConSigno('credit', 'compra', 120.5)).toBe(120.5)
    expect(montoConSigno('credit', 'interes', 10)).toBe(10)
    expect(montoConSigno('credit', 'transferencia_propia', 300)).toBe(300)
    expect(montoConSigno('credit', 'pago', 500)).toBe(-500)
    expect(montoConSigno('credit', 'reembolso', 80)).toBe(-80)
    expect(montoConSigno('credit', 'abono', 80)).toBe(-80)
  })

  it('en débito los depósitos y rendimientos suben; cargos, pagos y comisiones bajan', () => {
    expect(montoConSigno('debit', 'deposito', 1000)).toBe(1000)
    expect(montoConSigno('debit', 'interes', 3.2)).toBe(3.2)
    expect(montoConSigno('debit', 'cargo', 99)).toBe(-99)
    expect(montoConSigno('debit', 'pago', 4000)).toBe(-4000)
    expect(montoConSigno('debit', 'comision', 15)).toBe(-15)
  })

  it('una mensualidad de MSI nunca es movimiento y sólo existe en tarjeta', () => {
    expect(montoConSigno('credit', 'msi_mensualidad', 678)).toBeNull()
    expect(naturalezaValida('debit', 'msi_mensualidad')).toBe(false)
    expect(naturalezaValida('debit', 'compra_msi')).toBe(false)
    expect(naturalezaValida('credit', 'compra_msi')).toBe(true)
  })
})

describe('descripciones comparables', () => {
  it('quita RFC, tarjeta digital, contadores de MSI y referencias largas', () => {
    expect(normalizarDescripcion('LA TAQUERIA ABC010203XY1')).toBe('la taqueria')
    expect(normalizarDescripcion('AMAZON ; Tarjeta Digital ***9999')).toBe('amazon')
    expect(normalizarDescripcion('01 DE 12 PAYPAL *TIENDA ECOM ; TD ***9999')).toBe('paypal tienda ecom')
    expect(normalizarDescripcion('MERCADO PAGO 12M S/INT')).toBe('mercado pago')
    expect(normalizarDescripcion('PAY PAL*1234567890')).toBe('pay pal')
    expect(normalizarDescripcion('Bonificación')).toBe('bonificacion')
  })

  it('el parecido se mide contra la descripción más corta', () => {
    expect(similitud('merpago tamales', 'tamales')).toBe(1)
    expect(similitud('uber eats pending', 'uber eats')).toBe(1)
    expect(similitud('oxxo centro', 'farmacia')).toBe(0)
    expect(similitud('', 'algo')).toBe(0)
  })
})

describe('llaves por renglón', () => {
  it('dos renglones idénticos del mismo estado tienen llaves distintas y estables', () => {
    const lineas = [linea('2026-11-24', 'Bonificación', 250, 'abono'), linea('2026-11-24', 'Bonificación', 250, 'abono')]
    const r = conciliar(CUENTA, 'credit', lineas, [])
    expect(r.lineas.map((l) => l.estado)).toEqual(['nuevo', 'nuevo'])
    expect(r.lineas[0].clave).not.toBe(r.lineas[1].clave)
    expect(r.lineas[0].clave).toBe(claveDeLinea(CUENTA, '2026-11-24', -250, 'Bonificación', 0))
    expect(r.lineas[1].clave).toBe(claveDeLinea(CUENTA, '2026-11-24', -250, 'Bonificación', 1))
    // La misma extracción da las mismas llaves.
    expect(conciliar(CUENTA, 'credit', lineas, []).lineas.map((l) => l.clave)).toEqual(r.lineas.map((l) => l.clave))
  })

  it('reimportar el mismo estado: todo «ya importado», nada nuevo', () => {
    const lineas = [linea('2026-11-08', 'CAFE CENTRAL', 165, 'compra'), linea('2026-11-16', 'PAGO POR TRANSFERENCIA', 5000, 'pago')]
    const primera = conciliar(CUENTA, 'credit', lineas, [])
    const guardadas = primera.lineas.map((l, k) => fila(`f${k}`, lineas[k].fecha, l.monto!, lineas[k].descripcion, { external_id: l.clave, source: 'mcp' } as Partial<FilaExistente>))
    const segunda = conciliar(CUENTA, 'credit', lineas, guardadas)
    expect(segunda.lineas.map((l) => l.estado)).toEqual(['ya_importado', 'ya_importado'])
    expect(segunda.solo_en_fortnight).toHaveLength(0)
  })
})

describe('conciliación con lo que ya había (legacy)', () => {
  it('mismo monto y fecha: coincide, y si la fila no tenía llave se reclama', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-11-09', 'MERPAGO*TAMALES', 52, 'compra')], [fila('a', '2026-11-09', 52, 'Tamales')])
    expect(r.lineas[0]).toMatchObject({ estado: 'coincide', fila_id: 'a', reclamar: true, dias: 0 })
  })

  it('compara también con la fecha de cargo', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-10-29', 'GASOLINERA', 870, 'compra', '2026-11-02')], [fila('a', '2026-11-02', 870)])
    expect(r.lineas[0]).toMatchObject({ estado: 'coincide', fila_id: 'a', dias: 0 })
  })

  it('a pocos días sin descripción, o a más días con descripción parecida', () => {
    const r = conciliar(
      CUENTA,
      'credit',
      [linea('2026-11-10', 'FARMACIA DEL AHORRO', 132, 'compra'), linea('2026-11-12', 'CINE PLAZA', 488, 'compra')],
      [fila('a', '2026-11-12', 132, null), fila('b', '2026-11-16', 488, 'Cine con amigos')],
    )
    expect(r.lineas[0]).toMatchObject({ estado: 'coincide', fila_id: 'a', dias: 2 })
    expect(r.lineas[1]).toMatchObject({ estado: 'coincide', fila_id: 'b', dias: 4 })
  })

  it('a 4-5 días con otra descripción no se une solo: queda como posible duplicado', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-11-10', 'OXXO CENTRO', 132, 'compra')], [fila('a', '2026-11-15', 132, 'Farmacia')])
    expect(r.lineas[0]).toMatchObject({ estado: 'posible_duplicado', fila_id: 'a' })
  })

  it('a más de 5 días es otro movimiento', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-11-10', 'OXXO CENTRO', 132, 'compra')], [fila('a', '2026-11-17', 132, 'Oxxo centro')])
    expect(r.lineas[0].estado).toBe('nuevo')
  })

  it('el pago a la tarjeta coincide con el pago que ya se registró como transferencia', () => {
    const r = conciliar(
      CUENTA,
      'credit',
      [linea('2026-11-11', 'PAGO POR TRANSFERENCIA', 3500, 'pago')],
      [fila('t', '2026-11-11', -3500, 'Pago desde Débito', { type: 'transfer', transfer_id: 'x' })],
    )
    expect(r.lineas[0]).toMatchObject({ estado: 'coincide', fila_id: 't' })
  })

  it('una captura sin centavos queda como posible duplicado, no se une sola', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-11-08', 'RESTAURANTE', 318.4, 'compra')], [fila('a', '2026-11-09', 318, null)])
    expect(r.lineas[0]).toMatchObject({ estado: 'posible_duplicado', fila_id: 'a' })
  })

  it('uno a uno: dos renglones iguales contra una sola captura dejan uno nuevo', () => {
    const lineas = [linea('2026-11-07', 'TIENDA', 36, 'compra'), linea('2026-11-07', 'TIENDA', 36, 'compra')]
    const r = conciliar(CUENTA, 'credit', lineas, [fila('a', '2026-11-07', 36, 'Tienda')])
    expect(r.lineas.map((l) => l.estado).sort()).toEqual(['coincide', 'nuevo'])
  })

  it('los ajustes de saldo nunca cuentan como el mismo movimiento', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-11-07', 'TIENDA', 36, 'compra')], [fila('a', '2026-11-07', 36, null, { type: 'adjustment' })])
    expect(r.lineas[0].estado).toBe('nuevo')
    expect(r.solo_en_fortnight).toHaveLength(0)
  })

  it('lo que sólo está en Fortnight se avisa', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-11-07', 'TIENDA', 36, 'compra')], [fila('a', '2026-11-20', 999, 'Otra cosa')])
    expect(r.solo_en_fortnight.map((f) => f.id)).toEqual(['a'])
  })
})

describe('mensualidades de MSI', () => {
  it('no crean movimiento ni consumen filas', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-12-06', 'TIENDA EN LINEA', 1250, 'msi_mensualidad')], [fila('a', '2026-12-06', 1250, 'Otra cosa')])
    expect(r.lineas[0]).toMatchObject({ estado: 'mensualidad_msi', monto: null })
    expect(r.solo_en_fortnight.map((f) => f.id)).toEqual(['a'])
  })

  it('avisan si la mensualidad ya estaba registrada como gasto (doble conteo legacy)', () => {
    const r = conciliar(CUENTA, 'credit', [linea('2026-12-06', 'TIENDA EN LINEA', 1250, 'msi_mensualidad')], [fila('a', '2026-12-07', 1250, 'Tienda en línea mensualidad')])
    expect(r.lineas[0].mensualidad_registrada).toBe('a')
  })
})
