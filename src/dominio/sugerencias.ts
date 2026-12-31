import { claveComercio, tipoDeComercio } from './comercios.js'
import { diasEntre, normalizarDescripcion, similitud } from './conciliacion.js'

/**
 * De quién es un movimiento: cuánto de él te deben, cuáles parecen divididos y
 * cuáles ya tenías capturados en Préstamos.
 *
 * Todo son sugerencias y cuentas: nada de aquí escribe. Reglas de la carpeta en
 * fechas.ts.
 */

const r2 = (n: number) => Math.round(n * 100) / 100

/* ── Enlaces ──────────────────────────────────────────────────────────────── */

export type TipoEnlace = 'gasto' | 'prestamo' | 'abono' | 'liquidacion'

export interface Enlace {
  id: string
  transaction_id: string
  tipo: TipoEnlace
  /** El id del gasto, préstamo, abono o liquidación. */
  ref: string
  /** Lo que de este movimiento NO es tuyo. */
  monto: number
  /** El nombre del gasto o de la persona, si se sabe. */
  nombre: string | null
  grupo_id: string | null
  /** Con quién: la otra persona de una conexión, o el nombre del grupo. */
  con?: string | null
}

type Fila = Record<string, unknown>
/** PostgREST da un objeto o un arreglo de uno según cómo vea la relación. */
const uno = (x: unknown): Fila | null => ((Array.isArray(x) ? x[0] : x) as Fila | undefined) ?? null
const num = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

/** Lo que hay que pedirle a PostgREST para leer un enlace con su monto de hoy. */
export const COLUMNAS_ENLACE =
  'id, transaction_id, expense_id, loan_id, loan_payment_id, settlement_id, ' +
  'split_expenses(description, group_id, paid_by_member_id, split_expense_shares(member_id, amount), split_groups(name, split_members!group_id(id, name, left_at))), ' +
  'loans(name, amount), loan_payments(amount, loans(name)), split_settlements(amount, group_id)'

/**
 * En una conexión de dos, el grupo se llama como quien la creó quiso: lo que dice
 * algo es el nombre de la otra persona, salvo que sea su propio «Yo».
 */
function conQuien(e: Fila): string | null {
  const g = uno(e.split_groups)
  if (!g) return null
  const otros = ((g.split_members ?? []) as { id: string; name: string; left_at: string | null }[]).filter((m) => m.left_at == null && m.id !== e.paid_by_member_id)
  if (otros.length !== 1) return (g.name as string) ?? null
  return /^(yo|t[uú])$/i.test(otros[0].name.trim()) ? 'Tu contacto' : otros[0].name
}

/**
 * Una fila de movimiento_enlaces con sus datos. El monto se calcula cada vez: si
 * alguien edita el reparto del gasto, tu parte cambia sola.
 */
export function leerEnlace(f: Record<string, unknown>): Enlace | null {
  const base = { id: String(f.id), transaction_id: String(f.transaction_id) }
  if (f.expense_id) {
    const e = uno(f.split_expenses)
    if (!e) return null
    const partes = (e.split_expense_shares ?? []) as { member_id: string; amount: unknown }[]
    const deOtros = partes.filter((p) => p.member_id !== e.paid_by_member_id).reduce((s, p) => s + num(p.amount), 0)
    return { ...base, tipo: 'gasto', ref: String(f.expense_id), monto: r2(deOtros), nombre: (e.description as string) ?? null, grupo_id: (e.group_id as string) ?? null, con: conQuien(e) }
  }
  if (f.loan_id) {
    const l = uno(f.loans)
    return l ? { ...base, tipo: 'prestamo', ref: String(f.loan_id), monto: r2(num(l.amount)), nombre: (l.name as string) ?? null, grupo_id: null } : null
  }
  if (f.loan_payment_id) {
    const p = uno(f.loan_payments)
    if (!p) return null
    const l = uno(p.loans)
    return { ...base, tipo: 'abono', ref: String(f.loan_payment_id), monto: r2(num(p.amount)), nombre: (l?.name as string) ?? null, grupo_id: null }
  }
  if (f.settlement_id) {
    const s = uno(f.split_settlements)
    return s ? { ...base, tipo: 'liquidacion', ref: String(f.settlement_id), monto: r2(num(s.amount)), nombre: null, grupo_id: (s.group_id as string) ?? null } : null
  }
  return null
}

export interface ParteReal {
  /** Lo que es de otros, sin pasar del monto. */
  deOtros: number
  /** Lo que de verdad gastaste (o recibiste). */
  mia: number
  /** Nada es tuyo: no es un gasto ni un ingreso, y no necesita categoría. */
  cubierto: boolean
}

/**
 * Tu parte de un movimiento: el monto menos lo que otros te deben de él, menos lo
 * que fue pagar o cobrar una deuda. Un cargo repartido en dos grupos resta los
 * dos, una vez cada uno.
 */
export function parteReal(monto: number | string, enlaces: readonly Pick<Enlace, 'monto' | 'ref'>[]): ParteReal {
  const total = r2(Math.abs(num(monto)))
  const vistos = new Set<string>()
  let suma = 0
  for (const e of enlaces) {
    if (vistos.has(e.ref)) continue
    vistos.add(e.ref)
    suma += Math.max(0, e.monto)
  }
  const deOtros = r2(Math.min(total, suma))
  const mia = r2(total - deOtros)
  return { deOtros, mia, cubierto: total > 0 && mia <= 0.005 }
}

/* ── Posibles divididos ───────────────────────────────────────────────────── */

export const UMBRAL_DIVIDIR = 250
const TIPOS_COMPARTIDOS = new Set(['Restaurantes', 'Viajes', 'Social'])
const CLAVES_COMPARTIDAS = new Set(['uber', 'didi', 'cabify'])

/**
 * ¿Parece una cuenta que se reparte? 'antes' si ya dividiste ese comercio (sin
 * importar el monto); 'tipo' si es de los que suelen ser entre varios y pasa del
 * umbral. null si no.
 */
export function posibleDividido(
  m: { amount: number | string; description: string | null },
  o: { umbral?: number; antes?: ReadonlySet<string>; categoria?: string | null } = {},
): 'antes' | 'tipo' | null {
  const clave = claveComercio(m.description)
  if (clave && o.antes?.has(clave)) return 'antes'
  if (Math.abs(num(m.amount)) < (o.umbral ?? UMBRAL_DIVIDIR)) return null
  const tipo = tipoDeComercio(m.description)
  const porTipo = (tipo != null && TIPOS_COMPARTIDOS.has(tipo)) || CLAVES_COMPARTIDAS.has(clave)
  return porTipo || (o.categoria != null && TIPOS_COMPARTIDOS.has(o.categoria)) ? 'tipo' : null
}

/* ── Lo que ya estaba en Préstamos ────────────────────────────────────────── */

export interface YaCapturado {
  tipo: 'gasto' | 'prestamo'
  id: string
  /** Lo que escribiste al capturarlo. */
  descripcion: string
  /** Con quién. */
  con: string
  /** El total del gasto, o el monto del préstamo. */
  total: number
  /** Lo que te deben de él. */
  deOtros: number
  fecha: string
}

export interface Coincidencia extends YaCapturado {
  /** El monto es el mismo que el del movimiento. */
  exacto: boolean
}

/**
 * Los gastos divididos y préstamos que ya capturaste y que parecen ser este
 * movimiento. Tienen que caber en él (mucha gente captura sólo lo que le deben),
 * ser de los mismos días, y parecerse en el nombre o tener el mismo monto.
 */
export function yaCapturados(
  m: { amount: number | string; date: string; description: string | null },
  capturados: readonly YaCapturado[],
): Coincidencia[] {
  const monto = Math.abs(num(m.amount))
  const desc = normalizarDescripcion(m.description)
  const hallados: { c: Coincidencia; sim: number; dias: number }[] = []
  for (const c of capturados) {
    const dias = diasEntre(m.date.slice(0, 10), c.fecha.slice(0, 10))
    if (dias > 3 || c.deOtros > monto + 1 || c.total > monto + 1) continue
    const exacto = Math.abs(c.total - monto) <= 1
    const sim = similitud(desc, normalizarDescripcion(c.descripcion))
    if (!exacto && sim < 0.5) continue
    hallados.push({ c: { ...c, exacto }, sim, dias })
  }
  return hallados
    .sort((a, b) => b.sim - a.sim || Number(b.c.exacto) - Number(a.c.exacto) || a.dias - b.dias)
    .slice(0, 3)
    .map((h) => h.c)
}

/* ── Con quién ────────────────────────────────────────────────────────────── */

/**
 * Con quién sueles dividir: primero con quien dividiste ESE comercio, luego con
 * quien más has dividido. Devuelve las claves en orden.
 */
export function ordenarPersonas(
  clave: string,
  personas: readonly string[],
  historial: readonly { persona: string; descripcion: string; fecha: string }[],
): string[] {
  const puntos = new Map<string, { comercio: number; veces: number; ultima: string }>()
  for (const h of historial) {
    const p = puntos.get(h.persona) ?? { comercio: 0, veces: 0, ultima: '' }
    p.veces++
    if (clave && claveComercio(h.descripcion) === clave) p.comercio++
    if (h.fecha > p.ultima) p.ultima = h.fecha
    puntos.set(h.persona, p)
  }
  const cero = { comercio: 0, veces: 0, ultima: '' }
  return [...personas].sort((a, b) => {
    const x = puntos.get(a) ?? cero
    const y = puntos.get(b) ?? cero
    return y.comercio - x.comercio || y.veces - x.veces || y.ultima.localeCompare(x.ultima)
  })
}

/** ¿La descripción del banco menciona a esta persona? Por palabras completas. */
export function mencionaA(descripcion: string | null | undefined, nombre: string): boolean {
  const palabras = new Set(normalizarDescripcion(descripcion).split(' '))
  const primera = normalizarDescripcion(nombre).split(' ')[0]
  return !!primera && primera.length >= 3 && palabras.has(primera)
}
