import { corteMas, primerCorteDesde, venceDelCorte, type CicloTarjeta } from './cicloTarjeta.js'
import { diasEntre, normalizarDescripcion, similitud, type ResultadoLinea } from './conciliacion.js'
import { fromKey, toKey } from './fechas.js'
import { cargoObjetivo, calendarioMsi } from './msi.js'

/**
 * MSI de un estado de cuenta → planes de Fortnight, sin contar nada dos veces.
 *
 * Cada banco dibuja el MSI distinto (Santander no lista la compra; BBVA la
 * lista con otro monto; Plata no lista las mensualidades; «Núm. de pago» a veces
 * es la mensualidad actual y a veces las pagadas). Quien extrae el estado lo
 * normaliza a dos datos que significan lo mismo en todos:
 *
 *   · `mensualidad_actual`: el número de la mensualidad que se cobra EN ESTE
 *     corte (0 si este corte no cobra ninguna).
 *   · `saldo_tras_corte`: el capital que sigue debiéndose DESPUÉS de este corte.
 *
 * En la app el capital de un plan entra a la tarjeta una sola vez, como el
 * cargo del plan (`type = 'installment'`). Las mensualidades nunca son
 * movimientos.
 */

export interface PlanEstado {
  descripcion: string
  fecha_compra: string
  monto_original: number
  meses: number
  /** Monto de la mensualidad (la del corte, o la regular). */
  mensualidad: number
  mensualidad_actual: number
  saldo_tras_corte: number
  tasa_cero?: boolean
  /** Índice del renglón con la compra, si el estado la lista. */
  linea_compra?: number | null
}

export interface PlanExistente {
  id: string
  name: string
  total_amount: number | string
  monthly_amount: number | string
  months_total: number
  months_paid?: number | null
  start_date: string
  created_at?: string | null
  status?: 'active' | 'paid'
  month_status?: Record<string, unknown> | null
  billing_offset?: number | null
  clave?: string | null
}

export type AccionMsi = 'ligar' | 'crear' | 'terminado'

export interface CargoPlan {
  monto: number
  fecha: string
  /** `linea`: el renglón de la compra se inserta como cargo. `fila`: se adopta una fila existente. `calculado`: no está en la lista. */
  origen: 'linea' | 'fila' | 'calculado'
  linea?: number
  fila_id?: string
}

export interface ResultadoMsi {
  i: number
  clave: string
  accion: AccionMsi
  installment_id?: string
  nombre: string
  total: number
  mensual: number
  meses: number
  inicio: string
  cero: boolean
  billing_offset: number
  cargo?: CargoPlan
  /** Capital que el banco dice que se debe al corte, con la mensualidad de este corte. */
  banco_debe: number
  avisos: string[]
}

const r2 = (n: number) => Math.round(n * 100) / 100
const centavos = (n: number) => Math.round(n * 100)

/** `msi:<cuenta>:<fecha compra>:<centavos del original>:<meses>`. */
export function claveMsi(cuentaId: string, p: Pick<PlanEstado, 'fecha_compra' | 'monto_original' | 'meses'>): string {
  return `msi:${cuentaId}:${p.fecha_compra}:${centavos(p.monto_original)}:${Math.round(p.meses)}`
}

/** El nombre del plan sin el ruido del banco («12M S/INT», «A 12 MSI», «; TD ***9999»). */
export function nombrePlan(descripcion: string): string {
  const limpio = descripcion
    .replace(/;?\s*(tarjeta digital|td)\s*\*+\s*\d+/gi, '')
    .replace(/\b\d{1,2}\s*M\s*S\s*\/\s*INT\b/gi, '')
    .replace(/\bA\s+\d{1,2}\s+MSI\b/gi, '')
    .replace(/\b\d{1,2}\s+DE\s+\d{1,2}\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return (limpio || descripcion.trim()).slice(0, 120)
}

/**
 * El número de mensualidad que la app le asigna al corte `corte` (±3 días: el
 * banco mueve los cortes por fines de semana). null si la tarjeta no tiene ciclo.
 */
export function mensualidadEnCorte(ciclo: CicloTarjeta | null, compra: string, corte: string, offset = 0): number | null {
  if (!ciclo || ciclo.type !== 'credit') return null
  const primero = primerCorteDesde(ciclo, fromKey(compra))
  if (!primero) return null
  for (let k = 0; k < 130; k++) {
    const c = corteMas(ciclo, primero, k)
    if (!c) return null
    const key = toKey(c)
    if (diasEntre(key, corte) <= 3) return k + 1 - offset
    if (key > corte) return k - offset
  }
  return null
}

interface Entrada {
  cuentaId: string
  /** El ciclo de la tarjeta según el estado (corte real del banco). */
  ciclo: CicloTarjeta | null
  corte: string
  planes: PlanEstado[]
  existentes: PlanExistente[]
  /** Resultado de conciliar los renglones (para saber si la compra ya existía). */
  lineas: ResultadoLinea[]
  /** Fecha de cada renglón (índice → fecha), para fechar el cargo. */
  fechaDeLinea: (i: number) => string | null
  /** Tipo de cada fila coincidente (id → type, installment_id). */
  filas: Map<string, { type: string; installment_id?: string | null }>
}

/** Planea qué hacer con cada MSI del estado. */
export function planearMsi(e: Entrada): ResultadoMsi[] {
  const usados = new Set<string>()
  return e.planes.map((p, i) => {
    const clave = claveMsi(e.cuentaId, p)
    const avisos: string[] = []
    const actual = Math.max(0, Math.round(p.mensualidad_actual))
    const banco_debe = r2(p.saldo_tras_corte + (actual > 0 ? p.mensualidad : 0))
    const base = {
      i,
      clave,
      nombre: nombrePlan(p.descripcion),
      total: r2(p.monto_original),
      mensual: r2(p.mensualidad),
      meses: Math.round(p.meses),
      inicio: p.fecha_compra,
      cero: p.tasa_cero ?? true,
      banco_debe,
    }

    // ¿Ya existe en Fortnight? Primero por llave; luego por la compra adoptada; luego por parecido.
    const lineaCompra = p.linea_compra != null ? e.lineas.find((l) => l.i === p.linea_compra) : undefined
    const filaCompra = lineaCompra?.fila_id ? e.filas.get(lineaCompra.fila_id) : undefined
    const existente =
      e.existentes.find((x) => !usados.has(x.id) && x.clave === clave) ??
      (filaCompra?.installment_id ? e.existentes.find((x) => !usados.has(x.id) && x.id === filaCompra.installment_id) : undefined) ??
      e.existentes.find(
        (x) =>
          !usados.has(x.id) &&
          Math.round(Number(x.months_total)) === base.meses &&
          Math.abs(Number(x.total_amount) - base.total) <= 1 &&
          diasEntre(String(x.start_date).slice(0, 10), p.fecha_compra) <= 10,
      ) ??
      e.existentes.find(
        (x) =>
          !usados.has(x.id) &&
          Math.round(Number(x.months_total)) === base.meses &&
          Math.abs(Number(x.monthly_amount) - base.mensual) <= 1 &&
          similitud(normalizarDescripcion(x.name), normalizarDescripcion(p.descripcion)) >= 0.5,
      )

    if (existente) {
      usados.add(existente.id)
      const offset = Math.max(0, Math.round(Number(existente.billing_offset) || 0))
      const n = mensualidadEnCorte(e.ciclo, String(existente.start_date).slice(0, 10), e.corte, offset)
      if (actual > 0 && n != null && n !== actual) {
        avisos.push(`El banco cobra la mensualidad ${actual} de ${base.meses}; en Fortnight esta sería la ${n}. Revisa la fecha de compra del plan.`)
      }
      return { ...base, accion: 'ligar' as const, installment_id: existente.id, billing_offset: offset, avisos }
    }

    if (banco_debe <= 0.005) {
      return { ...base, accion: 'terminado' as const, billing_offset: 0, avisos }
    }

    // Mensualidades que se recorren: lo que la app diría en este corte menos lo que cobra el banco.
    let offset = 0
    const nApp = mensualidadEnCorte(e.ciclo, p.fecha_compra, e.corte, 0)
    if (nApp != null) {
      offset = nApp - actual
      if (offset < 0) {
        avisos.push(`El banco va adelantado (mensualidad ${actual}; por fecha sería la ${nApp}). Revisa la fecha de compra.`)
        offset = 0
      } else if (offset > 12) {
        avisos.push(`El plan empieza a cobrarse ${offset} cortes después de la compra; se dejó en 12.`)
        offset = 12
      }
    }

    let cargo: CargoPlan
    if (lineaCompra && (lineaCompra.estado === 'nuevo' || lineaCompra.estado === 'posible_duplicado')) {
      cargo = { monto: Math.abs(lineaCompra.monto ?? 0), fecha: e.fechaDeLinea(lineaCompra.i) ?? p.fecha_compra, origen: 'linea', linea: lineaCompra.i }
    } else if (lineaCompra?.fila_id && filaCompra && !filaCompra.installment_id && (filaCompra.type === 'transaction' || filaCompra.type === 'sync')) {
      cargo = { monto: Math.abs(lineaCompra.monto ?? 0), fecha: e.fechaDeLinea(lineaCompra.i) ?? p.fecha_compra, origen: 'fila', fila_id: lineaCompra.fila_id, linea: lineaCompra.i }
    } else {
      // La compra no está en la lista: se carga lo que el banco dice que se debe.
      const plan = {
        total_amount: base.total,
        monthly_amount: base.mensual,
        months_total: base.meses,
        months_paid: 0,
        start_date: p.fecha_compra,
        created_at: null as unknown as string,
        month_status: { _v: 2 },
        billing_offset: offset,
      }
      const calculado = cargoObjetivo(plan, e.ciclo, e.corte)
      if (Math.abs(calculado - banco_debe) > 1) {
        avisos.push(`Por fechas, Fortnight esperaría ${calculado.toFixed(2)} pendientes; el banco dice ${banco_debe.toFixed(2)}. Se usa la cifra del banco.`)
      }
      cargo = { monto: banco_debe, fecha: p.fecha_compra, origen: 'calculado' }
    }
    if (cargo.origen !== 'calculado' && Math.abs(cargo.monto - base.total) > 1) {
      avisos.push(`La compra en la lista (${cargo.monto.toFixed(2)}) no es el monto del plan (${base.total.toFixed(2)}); el banco lo ajustó con abonos.`)
    }
    return { ...base, accion: 'crear' as const, billing_offset: offset, cargo, avisos }
  })
}

/** Lo que la app calcula hoy como pendiente de un plan ya existente (para comparar con el banco). */
export function restanteEnApp(plan: PlanExistente, ciclo: CicloTarjeta | null, hoy: string): number {
  return calendarioMsi(
    {
      total_amount: Number(plan.total_amount),
      monthly_amount: Number(plan.monthly_amount),
      months_total: plan.months_total,
      months_paid: Number(plan.months_paid) || 0,
      start_date: plan.start_date,
      created_at: plan.created_at ?? (null as unknown as string),
      month_status: plan.month_status ?? null,
      billing_offset: plan.billing_offset ?? 0,
      status: plan.status,
    },
    ciclo,
    hoy,
  ).restante
}

export interface CicloSugerido {
  cut_day: number
  payment_due_day: number | null
  payment_grace_days: number | null
}

/**
 * La configuración de la tarjeta que reproduce el corte y la fecha límite del
 * estado. Primero con día de pago; si no da la fecha real (Plata: corte el 1 y
 * pago 34 días después, en el mes siguiente al siguiente), con días de gracia.
 */
export function cicloSugerido(corte: string, limite: string): CicloSugerido {
  const c = fromKey(corte)
  const dia = fromKey(limite).getDate()
  const conDia: CicloTarjeta = { type: 'credit', cut_day: c.getDate(), payment_due_day: dia, payment_grace_days: null }
  if (toKey(venceDelCorte(conDia, c).vence) === limite) {
    return { cut_day: c.getDate(), payment_due_day: dia, payment_grace_days: null }
  }
  return { cut_day: c.getDate(), payment_due_day: null, payment_grace_days: Math.max(1, Math.min(365, diasEntre(corte, limite))) }
}
