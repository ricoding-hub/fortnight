import { fromKey } from './fechas.js'

/**
 * Conciliación de un estado de cuenta contra lo que ya hay en Fortnight.
 *
 * Funciones puras (sin red ni reloj) que usan el servidor MCP al importar y,
 * más adelante, la PWA. Reglas de la carpeta en src/dominio/fechas.ts.
 *
 * Cómo se evita duplicar:
 *   · Cada renglón del estado tiene una llave estable (`claveDeLinea`): la
 *     cuenta, la fecha, el monto con signo, un hash de la descripción y su
 *     repetición dentro del mismo estado (dos «Bonificación» de $400 el mismo
 *     día son dos renglones reales). Lo importado se guarda con esa llave en
 *     `external_id`, así que subir el mismo estado otra vez no crea nada.
 *   · Lo que el usuario ya tenía (capturas a mano, Syncfy, pagos de tarjeta)
 *     se busca en tres pasadas, uno a uno, para no crearlo dos veces.
 *   · Las mensualidades de MSI nunca se crean: el capital ya está en el cargo
 *     del plan (ver msiImport.ts).
 */

export type TipoCuenta = 'debit' | 'credit'

export const NATURALEZAS = [
  'compra',
  'compra_msi',
  'pago',
  'reembolso',
  'abono',
  'interes',
  'comision',
  'iva',
  'transferencia_propia',
  'msi_mensualidad',
  'cargo',
  'deposito',
] as const
export type Naturaleza = (typeof NATURALEZAS)[number]

/** Lo que sube el saldo de la cuenta (en tarjeta, la deuda). El resto lo baja. */
const SUBE: Record<TipoCuenta, ReadonlySet<Naturaleza>> = {
  credit: new Set<Naturaleza>(['compra', 'compra_msi', 'interes', 'comision', 'iva', 'transferencia_propia', 'cargo']),
  debit: new Set<Naturaleza>(['deposito', 'abono', 'reembolso', 'interes']),
}

/** Naturalezas que sólo existen en tarjeta de crédito. */
export const SOLO_CREDITO: ReadonlySet<Naturaleza> = new Set<Naturaleza>(['compra_msi', 'msi_mensualidad'])

export interface LineaEstado {
  /** Fecha de operación, YYYY-MM-DD. */
  fecha: string
  /** Fecha de cargo o aplicación, si el banco la da. */
  fecha_cargo?: string | null
  descripcion: string
  /** Siempre positivo: el signo sale de la naturaleza y del tipo de cuenta. */
  monto: number
  naturaleza: Naturaleza
}

export interface FilaExistente {
  id: string
  amount: number
  date: string
  description: string | null
  type: string
  external_id: string | null
  installment_id?: string | null
  transfer_id?: string | null
}

export type EstadoLinea = 'ya_importado' | 'coincide' | 'nuevo' | 'posible_duplicado' | 'mensualidad_msi'

export interface ResultadoLinea {
  /** Índice del renglón en la entrada. */
  i: number
  clave: string
  /** Con signo, como quedaría en `transactions.amount`; null en mensualidades MSI. */
  monto: number | null
  estado: EstadoLinea
  /** La fila de Fortnight con la que coincide (o que parece duplicada). */
  fila_id?: string
  /** La fila coincidente no tiene `external_id`: al confirmar se le pone esta llave. */
  reclamar?: boolean
  /** Días entre el renglón y la fila coincidente. */
  dias?: number
  /** Una mensualidad que ya estaba registrada como gasto (doble conteo legacy). */
  mensualidad_registrada?: string
}

export interface ResultadoConciliacion {
  lineas: ResultadoLinea[]
  /** Filas del periodo que el estado no trae. Nunca se borran: sólo se avisan. */
  solo_en_fortnight: FilaExistente[]
}

const centavos = (n: number) => Math.round(n * 100)
const r2 = (n: number) => Math.round(n * 100) / 100

/** El monto con signo para `transactions.amount`; null si el renglón no crea movimiento. */
export function montoConSigno(tipo: TipoCuenta, n: Naturaleza, monto: number): number | null {
  if (n === 'msi_mensualidad') return null
  const m = r2(Math.abs(monto))
  return SUBE[tipo].has(n) ? m : -m
}

/** ¿El renglón tiene sentido en este tipo de cuenta? */
export function naturalezaValida(tipo: TipoCuenta, n: Naturaleza): boolean {
  return tipo === 'credit' || !SOLO_CREDITO.has(n)
}

const RFC = /\b[a-zñ&]{3,4}\d{6}[a-z0-9]{3}\b/g

/**
 * Descripción comparable: sin acentos, RFC, tarjeta digital, contadores de
 * MSI («01 DE 12», «12M S/INT») ni referencias numéricas largas.
 */
export function normalizarDescripcion(s: string | null | undefined): string {
  if (!s) return ''
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/;?\s*(tarjeta digital|td)\s*\*+\s*\d+/g, ' ')
    .replace(/\*{2,}\s*\d+/g, ' ')
    .replace(RFC, ' ')
    .replace(/\b\d{1,2}\s*de\s*\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}\s*m\s*s\s*\/\s*int\b/g, ' ')
    .replace(/\bs\s*\/\s*int\b/g, ' ')
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokens(s: string): Set<string> {
  return new Set(s.split(' ').filter((t) => t.length > 1))
}

/** Parecido entre dos descripciones ya normalizadas: palabras en común / la más corta. */
export function similitud(a: string, b: string): number {
  const A = tokens(a)
  const B = tokens(b)
  if (A.size === 0 || B.size === 0) return 0
  let comunes = 0
  for (const t of A) if (B.has(t)) comunes++
  return comunes / Math.min(A.size, B.size)
}

/** FNV-1a de 32 bits: corto, estable y sin dependencias (no es criptográfico). */
export function hashCorto(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** La llave de un renglón: `edc:<cuenta>:<fecha>:<centavos con signo>:<hash>:<repetición>`. */
export function claveDeLinea(cuentaId: string, fecha: string, montoFirmado: number, descripcion: string, repeticion: number): string {
  return `edc:${cuentaId}:${fecha}:${centavos(montoFirmado)}:${hashCorto(normalizarDescripcion(descripcion))}:${repeticion}`
}

/** Días absolutos entre dos fechas YYYY-MM-DD. */
export function diasEntre(a: string, b: string): number {
  return Math.round(Math.abs(fromKey(a).getTime() - fromKey(b).getTime()) / 86_400_000)
}

function diasA(l: LineaEstado, fecha: string): number {
  const d = diasEntre(l.fecha, fecha)
  return l.fecha_cargo ? Math.min(d, diasEntre(l.fecha_cargo, fecha)) : d
}

/** Las filas que pueden ser el mismo movimiento que un renglón (no ajustes). */
const COMPARABLES = new Set(['transaction', 'sync', 'transfer', 'installment'])

/**
 * Concilia los renglones del estado contra las filas existentes de la cuenta.
 *
 *   0. La misma llave: ya se importó.
 *   1. Mismo monto y misma fecha (de operación o de cargo).
 *   2. Mismo monto a ≤5 días con descripción parecida; a ≤3 días basta si la
 *      fila no tiene descripción (lo capturado a mano rara vez la trae).
 *   3. Monto a ±$1 (la gente captura sin centavos) y ≤5 días: posible
 *      duplicado. No se une solo; el usuario decide.
 *
 * Cada fila se usa una sola vez y gana la más cercana.
 */
export function conciliar(cuentaId: string, tipo: TipoCuenta, lineas: LineaEstado[], existentes: FilaExistente[]): ResultadoConciliacion {
  const repeticiones = new Map<string, number>()
  const base = lineas.map((l, i) => {
    const monto = montoConSigno(tipo, l.naturaleza, l.monto)
    let clave = ''
    if (monto != null) {
      const id = `${l.fecha}|${centavos(monto)}|${hashCorto(normalizarDescripcion(l.descripcion))}`
      const n = repeticiones.get(id) ?? 0
      repeticiones.set(id, n + 1)
      clave = claveDeLinea(cuentaId, l.fecha, monto, l.descripcion, n)
    }
    return { i, l, monto, clave, desc: normalizarDescripcion(l.descripcion) }
  })

  const candidatas = existentes.filter((f) => COMPARABLES.has(f.type))
  const usadas = new Set<string>()
  const resultado = new Map<number, ResultadoLinea>()
  const porFecha = [...base].sort((a, b) => a.l.fecha.localeCompare(b.l.fecha) || a.i - b.i)

  // Mensualidades: nunca se crean ni consumen filas. Sólo se avisa si alguna ya
  // estaba registrada como gasto (contaría el MSI dos veces).
  for (const b of porFecha) {
    if (b.monto != null) continue
    const signo = tipo === 'credit' ? 1 : -1
    const igual = candidatas.find(
      (f) =>
        f.type !== 'installment' &&
        centavos(Number(f.amount)) === centavos(signo * b.l.monto) &&
        diasA(b.l, f.date) <= 5 &&
        similitud(b.desc, normalizarDescripcion(f.description)) >= 0.5,
    )
    resultado.set(b.i, { i: b.i, clave: '', monto: null, estado: 'mensualidad_msi', ...(igual ? { mensualidad_registrada: igual.id } : {}) })
  }
  const activas = porFecha.filter((b) => b.monto != null)

  const marcar = (b: (typeof base)[number], f: FilaExistente, estado: EstadoLinea, dias: number) => {
    usadas.add(f.id)
    resultado.set(b.i, {
      i: b.i,
      clave: b.clave,
      monto: b.monto,
      estado,
      fila_id: f.id,
      dias,
      ...(estado === 'coincide' && !f.external_id ? { reclamar: true } : {}),
    })
  }

  // 0. La misma llave.
  for (const b of activas) {
    const f = candidatas.find((x) => !usadas.has(x.id) && x.external_id === b.clave)
    if (f) marcar(b, f, 'ya_importado', 0)
  }

  // 1. Mismo monto, misma fecha.
  for (const b of activas) {
    if (resultado.has(b.i)) continue
    const f = candidatas.find(
      (x) => !usadas.has(x.id) && centavos(Number(x.amount)) === centavos(b.monto!) && (x.date === b.l.fecha || x.date === b.l.fecha_cargo),
    )
    if (f) marcar(b, f, 'coincide', 0)
  }

  // 2. Mismo monto, cerca, con descripción parecida.
  for (const b of activas) {
    if (resultado.has(b.i)) continue
    let mejor: { f: FilaExistente; dias: number; sim: number } | null = null
    for (const x of candidatas) {
      if (usadas.has(x.id) || centavos(Number(x.amount)) !== centavos(b.monto!)) continue
      const dias = diasA(b.l, x.date)
      if (dias > 5) continue
      const desc = normalizarDescripcion(x.description)
      const sim = similitud(b.desc, desc)
      const vale = sim >= 0.5 || (dias <= 3 && desc.length < 3)
      if (!vale) continue
      if (!mejor || dias < mejor.dias || (dias === mejor.dias && sim > mejor.sim)) mejor = { f: x, dias, sim }
    }
    if (mejor) marcar(b, mejor.f, 'coincide', mejor.dias)
  }

  // 3. Parecido de monto: posible duplicado.
  for (const b of activas) {
    if (resultado.has(b.i)) continue
    let mejor: { f: FilaExistente; dias: number } | null = null
    for (const x of candidatas) {
      if (usadas.has(x.id)) continue
      if (Math.abs(centavos(Number(x.amount)) - centavos(b.monto!)) > 100) continue
      if (Math.sign(Number(x.amount)) !== Math.sign(b.monto!)) continue
      const dias = diasA(b.l, x.date)
      if (dias > 5) continue
      if (!mejor || dias < mejor.dias) mejor = { f: x, dias }
    }
    if (mejor) marcar(b, mejor.f, 'posible_duplicado', mejor.dias)
    else resultado.set(b.i, { i: b.i, clave: b.clave, monto: b.monto, estado: 'nuevo' })
  }

  const lineasOrdenadas = base.map((b) => resultado.get(b.i)!)
  return { lineas: lineasOrdenadas, solo_en_fortnight: candidatas.filter((f) => !usadas.has(f.id)) }
}

/** Filas sin pareja dentro de un periodo (para avisar, nunca para borrar). */
export function soloEnPeriodo(filas: FilaExistente[], desde: string, hasta: string): FilaExistente[] {
  return filas.filter((f) => f.date >= desde && f.date <= hasta)
}
