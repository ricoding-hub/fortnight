import type { CicloTarjeta } from './cicloTarjeta.js'
import { claveComercio, emparejarPropios, nombreComercio } from './comercios.js'
import { normalizarDescripcion } from './conciliacion.js'
import { fromKey, lastDayOfMonth } from './fechas.js'
import { clasificar } from './movimiento.js'
import { calendarioMsi, fechaDeCompra } from './msi.js'
import { parteReal, type Enlace } from './sugerencias.js'
import type { Installment } from './tipos.js'

/**
 * El reporte de gastos: en qué se fue el dinero, por periodo, categoría y
 * comercio. Lo comparten la pestaña «Gastos» y la herramienta MCP
 * resumen_de_gastos, para que las dos digan siempre la misma cifra.
 *
 * Qué cuenta como gasto:
 *   · compras con tarjeta y salidas de débito; los reembolsos restan;
 *   · una compra a meses, por SU PLAN: la mensualidad que entró a cada corte o la
 *     compra completa, según se elija. Nunca también por su cargo.
 * Qué no: pagos de tarjeta, dinero entre cuentas propias y ajustes de saldo. Un
 * pago importado desde débito que todavía no se une con su tarjeta tampoco, si el
 * par es seguro: contarlo sumaría las compras dos veces.
 *
 * Funciones puras. Reglas de la carpeta en fechas.ts.
 */

export type Cifra = 'toca' | 'pague'
export type ModoMsi = 'mensualidad' | 'completa'

export interface MovReporte {
  id: string
  account_id: string
  amount: number | string
  date: string
  description: string | null
  type: string
  category_id: string | null
  installment_id?: string | null
  external_id?: string | null
}

export type PlanReporte = Pick<
  Installment,
  'id' | 'name' | 'account_id' | 'total_amount' | 'monthly_amount' | 'months_total' | 'months_paid' | 'start_date' | 'created_at' | 'month_status' | 'billing_offset' | 'category_id'
> & { status?: Installment['status'] }

export interface CuentaReporte extends CicloTarjeta {
  id: string
  name: string
}

export interface CategoriaReporte {
  id: string
  name: string
  kind: string
  padre_id?: string | null
}

export interface DatosReporte {
  movs: readonly MovReporte[]
  planes: readonly PlanReporte[]
  cuentas: readonly CuentaReporte[]
  categorias: ReadonlyMap<string, CategoriaReporte>
  /** Lo que de cada movimiento es de otros (tabla movimiento_enlaces). */
  enlaces: readonly Enlace[]
  hoy: string
}

/** Un gasto del reporte. `pague` y `toca` son negativos en un reembolso. */
export interface Partida {
  id: string
  fecha: string
  /** Lo que salió de tus cuentas. */
  pague: number
  /** Lo que es tuyo: menos lo que otros te deben. */
  toca: number
  categoria_id: string | null
  /** Clave del comercio; vacía si no se sabe. */
  comercio: string
  nombre: string
  cuenta_id: string | null
  origen: 'movimiento' | 'mensualidad' | 'compra-msi'
  mov_id: string | null
  plan_id: string | null
  /** «3 de 12», en una mensualidad. */
  numero: string | null
  /** Con quién se dividió (id del grupo, o el nombre si es un préstamo). */
  personas: string[]
}

const r2 = (n: number) => Math.round(n * 100) / 100
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Todos los gastos hasta hoy, cada peso una sola vez. */
export function partidasDeGasto(d: DatosReporte, msi: ModoMsi): Partida[] {
  const { categorias } = d
  const cuentas = new Map(d.cuentas.map((c) => [c.id, c]))
  const planes = new Set(d.planes.map((p) => p.id))
  const enlacesDe = new Map<string, Enlace[]>()
  for (const e of d.enlaces) enlacesDe.set(e.transaction_id, [...(enlacesDe.get(e.transaction_id) ?? []), e])
  const personasDe = (es: readonly Enlace[]) => [...new Set(es.map((e) => e.grupo_id ?? e.nombre ?? '').filter(Boolean))]

  const porUnir = new Set(
    emparejarPropios(d.movs, cuentas)
      // Una compra y un depósito del mismo monto suelen ser casualidad: eso sí se cuenta.
      .filter((p) => !p.dudoso && p.tipo !== 'disposicion')
      .map((p) => p.salida.id),
  )

  const out: Partida[] = []
  const cargoDePlan = new Map<string, MovReporte>()
  for (const m of d.movs) {
    const fecha = m.date.slice(0, 10)
    const esCargo = m.type === 'installment'
    if (esCargo && m.installment_id && planes.has(m.installment_id)) {
      cargoDePlan.set(m.installment_id, m)
      continue
    }
    if (fecha > d.hoy || porUnir.has(m.id)) continue
    // La categoría distingue un reembolso (de gasto) de un pago viejo de tarjeta,
    // que se guardaba como ingreso («Salario») y no resta nada.
    const clase = clasificar(m, cuentas.get(m.account_id), m.category_id ? categorias.get(m.category_id) : null)
    if (clase !== 'gasto' && clase !== 'reembolso' && !(clase === 'cargo-msi' && num(m.amount) > 0)) continue
    const monto = Math.abs(num(m.amount))
    if (!monto) continue
    const es = enlacesDe.get(m.id) ?? []
    const signo = clase === 'reembolso' ? -1 : 1
    out.push({
      id: m.id,
      fecha,
      pague: r2(signo * monto),
      toca: r2(signo * (signo > 0 ? parteReal(monto, es).mia : monto)),
      categoria_id: m.category_id,
      comercio: claveComercio(m.description),
      nombre: nombreComercio(m.description),
      cuenta_id: m.account_id,
      origen: 'movimiento',
      mov_id: m.id,
      plan_id: null,
      numero: null,
      personas: personasDe(es),
    })
  }

  for (const p of d.planes) {
    const cargo = cargoDePlan.get(p.id)
    const es = cargo ? (enlacesDe.get(cargo.id) ?? []) : []
    const totalCargo = cargo ? Math.abs(num(cargo.amount)) : 0
    // Si dividiste la compra, cada mensualidad se divide en la misma proporción.
    const proporcion = totalCargo > 0 ? parteReal(totalCargo, es).mia / totalCargo : 1
    const comun = {
      categoria_id: p.category_id ?? cargo?.category_id ?? null,
      comercio: claveComercio(p.name),
      // Inicio dibuja esto: un plan sin nombre no puede tumbar la pantalla.
      nombre: (p.name ?? '').trim() || 'Compra a meses',
      cuenta_id: p.account_id,
      mov_id: cargo?.id ?? null,
      plan_id: p.id,
      personas: personasDe(es),
    }
    if (msi === 'completa') {
      const fecha = fechaDeCompra(p, d.hoy)
      const total = r2(num(p.total_amount))
      if (fecha <= d.hoy && total > 0) {
        out.push({ ...comun, id: `plan:${p.id}`, fecha, pague: total, toca: r2(total * proporcion), origen: 'compra-msi', numero: null })
      }
      continue
    }
    const cal = calendarioMsi(p, (p.account_id && cuentas.get(p.account_id)) || null, d.hoy)
    for (const m of cal.meses) {
      const fecha = m.corte ?? m.vence
      if (fecha > d.hoy || !(m.monto > 0)) continue
      out.push({ ...comun, id: `plan:${p.id}:${m.n}`, fecha, pague: r2(m.monto), toca: r2(m.monto * proporcion), origen: 'mensualidad', numero: `${m.n} de ${cal.meses.length}` })
    }
  }
  return out.sort((a, b) => b.fecha.localeCompare(a.fecha) || Math.abs(b.pague) - Math.abs(a.pague) || a.id.localeCompare(b.id))
}

/* ── Filtros ──────────────────────────────────────────────────────────────── */

/** «Sin categoría» como filtro: no es un id. */
export const SIN_CATEGORIA = 'sin'

export interface FiltrosReporte {
  desde?: string
  hasta?: string
  cuenta?: string | null
  /** Id, o SIN_CATEGORIA. Incluye a las que son parte de ella. */
  categoria?: string | null
  comercio?: string | null
  persona?: string | null
  texto?: string | null
}

/** La categoría con la que se agrupa: la suya, o la de arriba si se agrupan. */
export function categoriaVisible(id: string | null, categorias: ReadonlyMap<string, CategoriaReporte>, agrupar: boolean): string {
  if (!id || !categorias.has(id)) return SIN_CATEGORIA
  const padre = categorias.get(id)?.padre_id
  return agrupar && padre && categorias.has(padre) ? padre : id
}

/** El comercio con el que se agrupa; lo que no tiene, por su nombre. */
export const claveDe = (p: Pick<Partida, 'comercio' | 'nombre'>) => p.comercio || p.nombre

export function filtrarPartidas(
  partidas: readonly Partida[],
  f: FiltrosReporte,
  categorias: ReadonlyMap<string, CategoriaReporte>,
  nombreCuenta: (id: string | null) => string = () => '',
): Partida[] {
  const palabras = normalizarDescripcion(f.texto).split(' ').filter(Boolean)
  return partidas.filter((p) => {
    if (f.desde && p.fecha < f.desde) return false
    if (f.hasta && p.fecha > f.hasta) return false
    if (f.cuenta && p.cuenta_id !== f.cuenta) return false
    if (f.persona && !p.personas.includes(f.persona)) return false
    if (f.comercio && claveDe(p) !== f.comercio) return false
    if (f.categoria) {
      const suya = categoriaVisible(p.categoria_id, categorias, false)
      if (suya !== f.categoria && categoriaVisible(p.categoria_id, categorias, true) !== f.categoria) return false
    }
    if (palabras.length) {
      const cat = p.categoria_id ? (categorias.get(p.categoria_id)?.name ?? '') : 'sin categoria'
      const donde = normalizarDescripcion(`${p.nombre} ${p.comercio} ${cat} ${nombreCuenta(p.cuenta_id)}`).split(' ')
      if (!palabras.every((w) => donde.some((d) => d.startsWith(w)))) return false
    }
    return true
  })
}

/* ── Sumas ────────────────────────────────────────────────────────────────── */

export interface Renglon {
  clave: string
  nombre: string
  total: number
  /** Parte del total, 0 a 1. */
  parte: number
  partidas: number
}

export const totalDe = (partidas: readonly Partida[], cifra: Cifra): number => r2(partidas.reduce((s, p) => s + p[cifra], 0))

function agrupar(partidas: readonly Partida[], cifra: Cifra, clave: (p: Partida) => string, nombre: (clave: string, p: Partida) => string): Renglon[] {
  const m = new Map<string, Renglon>()
  for (const p of partidas) {
    const k = clave(p)
    const r = m.get(k) ?? { clave: k, nombre: nombre(k, p), total: 0, parte: 0, partidas: 0 }
    r.total += p[cifra]
    r.partidas++
    m.set(k, r)
  }
  const total = partidas.reduce((s, p) => s + p[cifra], 0)
  return [...m.values()]
    .map((r) => ({ ...r, total: r2(r.total), parte: total > 0 ? Math.max(0, r.total / total) : 0 }))
    // Lo que fue todo de otras personas no es un gasto tuyo: no ocupa renglón.
    .filter((r) => r.total !== 0)
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre))
}

export function porCategoria(partidas: readonly Partida[], cifra: Cifra, categorias: ReadonlyMap<string, CategoriaReporte>, agrupadas = false): Renglon[] {
  return agrupar(
    partidas,
    cifra,
    (p) => categoriaVisible(p.categoria_id, categorias, agrupadas),
    (k) => categorias.get(k)?.name ?? 'Sin categoría',
  )
}

export function porComercio(partidas: readonly Partida[], cifra: Cifra): Renglon[] {
  return agrupar(partidas, cifra, claveDe, (_k, p) => (p.origen === 'movimiento' ? p.nombre : nombreComercio(p.nombre)))
}

/* ── Periodos ─────────────────────────────────────────────────────────────── */

export interface Periodo {
  clave: string
  desde: string
  hasta: string
}

const dos = (n: number) => String(n).padStart(2, '0')

/** Los últimos `n` meses, el actual al final. */
export function ultimosMeses(hoy: string, n: number): Periodo[] {
  const d = fromKey(hoy)
  return Array.from({ length: n }, (_, i) => {
    const m = new Date(d.getFullYear(), d.getMonth() - (n - 1 - i), 1, 12)
    const mes = `${m.getFullYear()}-${dos(m.getMonth() + 1)}`
    return { clave: mes, desde: `${mes}-01`, hasta: `${mes}-${dos(lastDayOfMonth(m.getFullYear(), m.getMonth()))}` }
  })
}

export const enPeriodo = (partidas: readonly Partida[], p: Periodo): Partida[] => partidas.filter((x) => x.fecha >= p.desde && x.fecha <= p.hasta)

/**
 * Tu promedio por periodo, sin contar el elegido ni el que está en curso: medio
 * mes contra un mes completo siempre se ve bien. Tampoco los de antes de tu
 * primer gasto, que lo bajarían sin querer decir nada. null si no hay con qué.
 */
export function promedio(partidas: readonly Partida[], periodos: readonly Periodo[], elegido: string, cifra: Cifra, hoy: string): number | null {
  const primera = partidas.reduce<string | null>((a, p) => (a == null || p.fecha < a ? p.fecha : a), null)
  if (primera == null) return null
  const otros = periodos.filter((p) => p.clave !== elegido && p.hasta < hoy && p.hasta >= primera)
  if (!otros.length) return null
  return r2(otros.reduce((s, p) => s + totalDe(enPeriodo(partidas, p), cifra), 0) / otros.length)
}

/* ── Lo que no se puede explicar ──────────────────────────────────────────── */

export interface CuentaSinDetalle {
  cuenta_id: string
  nombre: string
  tipo: string
  /** Cuánto bajó (débito) o subió la deuda (tarjeta) sólo con ajustes. */
  monto: number
  /** Movimientos con detalle que sí tiene en el periodo. */
  conDetalle: number
}

/**
 * Cuentas cuyo saldo cambió con ajustes que no dicen en qué. Se dice por cuenta y
 * NO se suma al gasto: un ajuste a la baja en débito puede ser el pago de una
 * tarjeta, y uno a la alza esconder un depósito.
 *
 * Los ajustes que hace una importación («edc:…») son contabilidad, no cuentan.
 */
export function cuentasSinDetalle(movs: readonly MovReporte[], cuentas: readonly CuentaReporte[], p: Pick<Periodo, 'desde' | 'hasta'>): CuentaSinDetalle[] {
  const out: CuentaSinDetalle[] = []
  for (const c of cuentas) {
    let neto = 0
    let conDetalle = 0
    for (const m of movs) {
      if (m.account_id !== c.id || m.date < p.desde || m.date.slice(0, 10) > p.hasta) continue
      if (m.type === 'adjustment') {
        if (!String(m.external_id ?? '').startsWith('edc:') && !m.installment_id) neto += num(m.amount)
      } else conDetalle++
    }
    const monto = r2(c.type === 'credit' ? neto : -neto)
    if (monto >= 1) out.push({ cuenta_id: c.id, nombre: c.name, tipo: c.type, monto, conDetalle })
  }
  return out.sort((a, b) => b.monto - a.monto)
}
